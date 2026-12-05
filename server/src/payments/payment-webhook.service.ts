import { BadRequestException, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, WebhookEventStatus } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { GatewayPayment, GatewayRejectedError, GatewayWebhookEvent, PAYMENT_GATEWAY, PaymentGateway } from './gateway/payment-gateway';
import { PaymentOrderRouter } from './payment-order-router';
import { PaymentSettlementService } from './payment-settlement.service';

/** Webhook events this integration acts on. Everything else is stored and marked IGNORED. */
const HANDLED_EVENTS = new Set(['payment.authorized', 'payment.captured', 'payment.failed', 'order.paid']);
/** A delivery stuck in PROCESSING longer than this (crashed worker) may be picked up again. */
const STUCK_PROCESSING_MS = 5 * 60 * 1000;

export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored' | 'in_progress';

/**
 * Razorpay webhooks: authenticated by HMAC over the RAW body, recorded durably (one row per provider event id)
 * BEFORE acknowledgement, processed idempotently through settlement. Retries and duplicate deliveries are expected
 * and harmless. A processing failure returns 5xx so the gateway retries; staff/reconciliation can also recover it.
 */
@Injectable()
export class PaymentWebhookService {
  private readonly logger = new Logger(PaymentWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settlement: PaymentSettlementService,
    private readonly audit: AuditService,
    private readonly orderRouter: PaymentOrderRouter,
    @Optional() @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway | null,
  ) {}

  async handle(rawBody: Buffer | undefined, signature: string | undefined, eventIdHeader: string | undefined, ip?: string | null): Promise<WebhookOutcome> {
    const gateway = this.gateway;
    if (!gateway) throw new ServiceUnavailableException({ code: 'PAYMENTS_NOT_CONFIGURED', message: 'Payments are not enabled.' });

    // 1. Authenticate the exact bytes received. Unverified bodies are never stored or parsed further.
    if (!rawBody || !signature || !gateway.verifyWebhookSignature(rawBody, signature)) {
      await this.audit.recordSafely({ action: AuditAction.WEBHOOK_SIGNATURE_INVALID, targetType: 'Webhook', metadata: { provider: gateway.name }, ipAddress: ip });
      throw new BadRequestException({ code: 'WEBHOOK_SIGNATURE_INVALID', message: 'Invalid signature' });
    }
    const event = gateway.parseWebhook(rawBody, eventIdHeader);
    if (!event) throw new BadRequestException({ code: 'WEBHOOK_MALFORMED', message: 'Malformed webhook body' });

    // 2. Record durably, once per provider event id (minimised payload — no card, contact or email data).
    const row = await this.record(gateway.name, event);
    if (row.status === WebhookEventStatus.PROCESSED || row.status === WebhookEventStatus.IGNORED) return 'duplicate';

    // 3. Claim it (a concurrent delivery of the same event cannot process twice).
    const claimed = await this.prisma.webhookEvent.updateMany({
      where: {
        id: row.id,
        OR: [
          { status: { in: [WebhookEventStatus.RECEIVED, WebhookEventStatus.FAILED] } },
          { status: WebhookEventStatus.PROCESSING, receivedAt: { lt: new Date(Date.now() - STUCK_PROCESSING_MS) } },
        ],
      },
      data: { status: WebhookEventStatus.PROCESSING, attempts: { increment: 1 } },
    });
    if (claimed.count !== 1) return 'in_progress';

    // 4. Process.
    try {
      const outcome = await this.process(gateway, event);
      await this.prisma.webhookEvent.update({
        where: { id: row.id },
        data: { status: outcome === 'ignored' ? WebhookEventStatus.IGNORED : WebhookEventStatus.PROCESSED, processedAt: new Date(), lastError: null },
      });
      return outcome;
    } catch (err) {
      const message = (err as Error).message?.slice(0, 500) ?? 'unknown error';
      this.logger.error(`Webhook ${event.eventType} ${event.eventId} failed: ${message}`);
      await this.prisma.webhookEvent.update({ where: { id: row.id }, data: { status: WebhookEventStatus.FAILED, lastError: message } });
      throw err; // → 5xx, the gateway retries
    }
  }

  /** Re-run deliveries that failed or got stuck (for staff and the future scheduler). */
  async reprocessFailed(limit = 100): Promise<number> {
    const gateway = this.gateway;
    if (!gateway) return 0;
    const rows = await this.prisma.webhookEvent.findMany({
      where: {
        provider: gateway.name,
        OR: [
          { status: WebhookEventStatus.FAILED },
          { status: WebhookEventStatus.RECEIVED, receivedAt: { lt: new Date(Date.now() - 60_000) } },
          { status: WebhookEventStatus.PROCESSING, receivedAt: { lt: new Date(Date.now() - STUCK_PROCESSING_MS) } },
        ],
      },
      take: limit,
    });
    let done = 0;
    for (const row of rows) {
      const claimed = await this.prisma.webhookEvent.updateMany({
        where: { id: row.id, status: row.status },
        data: { status: WebhookEventStatus.PROCESSING, attempts: { increment: 1 } },
      });
      if (claimed.count !== 1) continue;
      try {
        const outcome = await this.process(gateway, this.fromStored(row.eventId, row.eventType, row.payload));
        await this.prisma.webhookEvent.update({
          where: { id: row.id },
          data: { status: outcome === 'ignored' ? WebhookEventStatus.IGNORED : WebhookEventStatus.PROCESSED, processedAt: new Date(), lastError: null },
        });
        done++;
      } catch (err) {
        await this.prisma.webhookEvent.update({
          where: { id: row.id },
          data: { status: WebhookEventStatus.FAILED, lastError: (err as Error).message?.slice(0, 500) },
        });
      }
    }
    return done;
  }

  private async process(gateway: PaymentGateway, event: GatewayWebhookEvent): Promise<'processed' | 'ignored'> {
    if (!HANDLED_EVENTS.has(event.eventType) || !event.payment?.orderId) return 'ignored';
    const payment = await this.prisma.payment.findUnique({ where: { gatewayOrderId: event.payment.orderId }, select: { id: true, amountPaise: true, currency: true } });
    if (!payment) {
      // Not a consultation payment: another domain (doctor subscription billing) may own the order. Never mixed:
      // each domain settles only orders recorded in its own table.
      return (await this.orderRouter.route(event.payment.orderId, event.payment, gateway)) ? 'processed' : 'ignored';
    }

    let gp: GatewayPayment = event.payment;
    // Authorised only: capture server-side (expected amount only), then settle on the gateway's answer.
    if (gp.status === 'AUTHORIZED' && gp.amountPaise === payment.amountPaise && gp.currency === payment.currency) {
      try {
        gp = await gateway.capturePayment(gp.id, gp.amountPaise, gp.currency);
      } catch (err) {
        if (!(err instanceof GatewayRejectedError)) throw err;
        gp = await gateway.fetchPayment(gp.id);
      }
    }
    await this.settlement.settle(payment.id, { kind: 'gateway', payment: gp }, 'WEBHOOK');
    return 'processed';
  }

  private async record(provider: string, event: GatewayWebhookEvent) {
    const payload: Prisma.InputJsonValue = event.payment
      ? {
          payment: {
            id: event.payment.id,
            orderId: event.payment.orderId,
            status: event.payment.status,
            rawStatus: event.payment.rawStatus,
            amountPaise: event.payment.amountPaise,
            currency: event.payment.currency,
            method: event.payment.method,
            errorCode: event.payment.errorCode,
            errorReason: event.payment.errorReason,
          },
        }
      : {};
    // INSERT … ON CONFLICT DO NOTHING: concurrent duplicate deliveries collapse into one row.
    // received_at in UTC (as Prisma writes timestamps), so stuck-event recovery compares like with like.
    await this.prisma.$executeRaw`
      INSERT INTO webhook_events (id, provider, event_id, event_type, payload, status, attempts, received_at)
      VALUES (gen_random_uuid(), ${provider}, ${event.eventId}, ${event.eventType}, ${JSON.stringify(payload)}::jsonb, 'RECEIVED', 0, now() AT TIME ZONE 'UTC')
      ON CONFLICT (provider, event_id) DO NOTHING`;
    return this.prisma.webhookEvent.findUniqueOrThrow({ where: { provider_eventId: { provider, eventId: event.eventId } } });
  }

  private fromStored(eventId: string, eventType: string, payload: Prisma.JsonValue): GatewayWebhookEvent {
    const p = (payload as { payment?: GatewayPayment } | null)?.payment ?? null;
    return { eventId, eventType, payment: p };
  }
}
