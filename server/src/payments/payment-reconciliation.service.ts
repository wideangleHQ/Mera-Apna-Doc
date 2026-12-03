import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PaymentStatus } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { GatewayPayment, GatewayRejectedError, PAYMENT_GATEWAY, PaymentGateway } from './gateway/payment-gateway';
import { PaymentSettlementService, SettlementSource } from './payment-settlement.service';
import { decisiveGatewayPayment } from './payment-state';

/** A checkout order with no payment at all after this long is closed as EXPIRED (late payments still settle). */
const ABANDONED_ORDER_MS = 24 * 60 * 60 * 1000;
/** An attempt whose order was never created (crash mid-initiation) is closed after this long. */
const ORPHAN_ATTEMPT_MS = 2 * 60 * 1000;

export interface ReconciliationReport {
  checked: number;
  changed: number;
  activated: number;
  errors: number;
  webhooksReprocessed: number;
}

/**
 * Compares our payment records with the gateway and repairs them through settlement: missed or late webhooks,
 * payments stuck in UNDER_VERIFICATION, authorised payments never captured, abandoned orders.
 * Never refunds or reverses money. Safe to run repeatedly and concurrently (settlement is idempotent and locked),
 * so it can later run as a scheduled job (Phase 9) — today it is triggered by staff or status checks.
 */
@Injectable()
export class PaymentReconciliationService {
  private readonly logger = new Logger(PaymentReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settlement: PaymentSettlementService,
    private readonly audit: AuditService,
    @Optional() @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway | null,
  ) {}

  /** Bring one attempt up to date with the gateway. */
  async reconcileOne(paymentId: string, source: SettlementSource = 'RECONCILIATION') {
    const payment = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (!this.gateway) return { payment, changed: false, activated: false };

    if (!payment.gatewayOrderId) {
      if (payment.status === 'CREATED' && Date.now() - payment.createdAt.getTime() > ORPHAN_ATTEMPT_MS) {
        return this.settlement.settle(payment.id, { kind: 'expired', note: 'gateway order was never created' }, source);
      }
      return { payment, changed: false, activated: false };
    }

    const items = await this.gateway.fetchOrderPayments(payment.gatewayOrderId);
    let decisive: GatewayPayment | null = decisiveGatewayPayment(items);

    if (!decisive) {
      if (payment.status === 'CREATED' && Date.now() - payment.createdAt.getTime() > ABANDONED_ORDER_MS) {
        return this.settlement.settle(payment.id, { kind: 'expired', note: 'no payment made on the order' }, source);
      }
      await this.prisma.payment.update({ where: { id: payment.id }, data: { lastCheckedAt: new Date() } });
      return { payment, changed: false, activated: false };
    }

    // Authorised but not captured (e.g. manual-capture account setting): capture it, for the expected amount only.
    if (decisive.status === 'AUTHORIZED' && decisive.amountPaise === payment.amountPaise && decisive.currency === payment.currency) {
      try {
        decisive = await this.gateway.capturePayment(decisive.id, decisive.amountPaise, decisive.currency);
      } catch (err) {
        if (!(err instanceof GatewayRejectedError)) throw err;
        decisive = await this.gateway.fetchPayment(decisive.id);
      }
    }
    return this.settlement.settle(payment.id, { kind: 'gateway', payment: decisive }, source);
  }

  /** Sweep everything that may be out of date. */
  async reconcileOpenPayments(limit = 200): Promise<ReconciliationReport> {
    const report: ReconciliationReport = { checked: 0, changed: 0, activated: 0, errors: 0, webhooksReprocessed: 0 };
    if (!this.gateway) return report;

    const settleAfter = new Date(Date.now() - 2 * 60 * 1000);
    const candidates = await this.prisma.payment.findMany({
      where: {
        status: { in: ['CREATED', 'AUTHORIZED', 'UNDER_VERIFICATION'] as PaymentStatus[] },
        OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: settleAfter } }],
        createdAt: { lt: settleAfter },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    for (const { id } of candidates) {
      report.checked++;
      try {
        const r = await this.reconcileOne(id, 'RECONCILIATION');
        if (r.changed) report.changed++;
        if (r.activated) report.activated++;
      } catch (err) {
        report.errors++;
        this.logger.warn(`Reconciliation of payment ${id} failed: ${(err as Error).message}`);
      }
    }

    await this.audit.recordSafely({
      action: AuditAction.PAYMENT_RECONCILIATION_RUN,
      targetType: 'Payment',
      metadata: { ...report },
    });
    return report;
  }
}
