import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConsultationStatus, Payment, PaymentStatus, UserRole } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import type { Env } from '../config/env';
import { doctorDisplayName } from '../doctors/doctor.presenter';
import { PrismaService } from '../prisma/prisma.service';
import { CURRENTLY_UNAVAILABLE, isAcceptingNewConsultations } from '../referrals/doctor-availability';
import {
  GatewayPayment,
  GatewayRejectedError,
  GatewayUnavailableError,
  PAYMENT_GATEWAY,
  PaymentGateway,
} from './gateway/payment-gateway';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { OPEN_STATES, STATUS_MESSAGES } from './payment-state';

export interface CheckoutView {
  paymentReference: string;
  gateway: string;
  /** Public key for the checkout widget. The secret never leaves the server. */
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  consultationId: string;
  description: string;
  prefill: { contact: string };
  reused: boolean;
}

export interface PaymentStatusView {
  paymentReference: string;
  status: PaymentStatus;
  message: string;
  amountPaise: number;
  currency: string;
  consultation: { id: string; status: ConsultationStatus; consultationId: string | null };
  failureReason: string | null;
  createdAt: string;
  paidAt: string | null;
}

const PAYMENT_NOT_FOUND = () =>
  new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' });

/**
 * Patient-facing payment orchestration (PAY-01…PAY-09). The browser never decides anything: amounts come from
 * configuration, outcomes come from the gateway, and all state changes go through PaymentSettlementService.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly feePaise: number;
  private readonly reuseMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settlement: PaymentSettlementService,
    private readonly reconciliation: PaymentReconciliationService,
    @Optional() @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway | null,
    config: ConfigService<Env, true>,
  ) {
    this.feePaise = config.get('CONSULTATION_FEE_PAISE', { infer: true });
    this.reuseMs = config.get('PAYMENT_ORDER_REUSE_MINUTES', { infer: true }) * 60_000;
  }

  // ---------------------------------------------------------------------------------------------------- initiate

  /** Start (or resume) paying for one of the patient's own unpaid consultations. */
  async initiate(patientId: string, consultationId: string, ctx: RequestContext): Promise<CheckoutView> {
    const gateway = this.requireGateway();

    // Before deciding anything, bring older open attempts up to date with the gateway, so a payment that already
    // went through (but whose webhook is late) is recognised instead of charging the patient twice.
    const stale = await this.prisma.payment.findMany({
      where: { consultationId, patientId, status: { in: [...OPEN_STATES] } },
    });
    for (const p of stale) {
      const reusable = p.status === 'CREATED' && p.gatewayOrderId && Date.now() - p.createdAt.getTime() < this.reuseMs;
      if (!reusable && p.gatewayOrderId) await this.reconciliation.reconcileOne(p.id, 'STATUS_CHECK').catch(() => undefined);
    }

    // Serialise per consultation: concurrent "Pay" taps cannot create two orders.
    const prepared = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM consultations WHERE id = ${consultationId}::uuid AND patient_id = ${patientId}::uuid FOR UPDATE`;
      if (rows.length === 0) throw new NotFoundException({ code: 'CONSULTATION_NOT_FOUND', message: 'Consultation not found.' });

      const consultation = await tx.consultation.findUniqueOrThrow({
        where: { id: consultationId },
        include: { doctor: true, patient: true },
      });
      if (consultation.status !== ConsultationStatus.NOT_ACTIVATED) {
        throw new ConflictException({ code: 'CONSULTATION_ALREADY_PAID', message: 'This consultation is already paid.' });
      }
      // Payment is the last step: details, medical information and terms come first.
      if (!consultation.termsAcceptedAt) {
        throw new ConflictException({ code: 'ONBOARDING_INCOMPLETE', message: 'Complete your details and accept the terms before paying.' });
      }
      // Do not take money for a doctor who cannot receive new consultations (BR-15).
      if (!isAcceptingNewConsultations(consultation.doctor)) {
        throw new ConflictException({ code: 'DOCTOR_UNAVAILABLE', message: CURRENTLY_UNAVAILABLE });
      }

      const attempts = await tx.payment.findMany({ where: { consultationId }, orderBy: { createdAt: 'desc' } });
      if (attempts.some((a) => a.status === 'CAPTURED')) {
        throw new ConflictException({ code: 'CONSULTATION_ALREADY_PAID', message: 'This consultation is already paid.' });
      }
      if (attempts.some((a) => a.status === 'AUTHORIZED' || a.status === 'UNDER_VERIFICATION')) {
        throw new ConflictException({ code: 'PAYMENT_IN_PROGRESS', message: STATUS_MESSAGES.UNDER_VERIFICATION });
      }
      const fresh = attempts.find(
        (a) => a.status === 'CREATED' && a.amountPaise === this.feePaise && Date.now() - a.createdAt.getTime() < this.reuseMs,
      );
      if (fresh?.gatewayOrderId) return { reuse: fresh, consultation };
      if (fresh && Date.now() - fresh.createdAt.getTime() < 60_000) {
        throw new ConflictException({ code: 'PAYMENT_IN_PROGRESS', message: 'Your payment is being prepared. Please try again in a moment.' });
      }

      // Retire older unpaid attempts. If one of them is paid later after all, settlement flags it for review.
      for (const old of attempts.filter((a) => a.status === 'CREATED')) {
        await tx.payment.update({ where: { id: old.id }, data: { status: 'EXPIRED' } });
        await tx.paymentEvent.create({
          data: { paymentId: old.id, fromStatus: 'CREATED', toStatus: 'EXPIRED', source: 'INITIATE', note: 'superseded by a new attempt' },
        });
      }

      const created = await tx.payment.create({
        data: {
          reference: newPaymentReference(),
          consultationId,
          patientId,
          amountPaise: this.feePaise, // server-controlled (₹101 = 10100 paise)
          currency: 'INR',
          gateway: gateway.name,
        },
      });
      await tx.paymentEvent.create({ data: { paymentId: created.id, toStatus: 'CREATED', source: 'INITIATE' } });
      await this.audit.record(
        {
          action: AuditAction.PAYMENT_INITIATED,
          actorRole: UserRole.PATIENT,
          actorId: patientId,
          targetType: 'Payment',
          targetId: created.id,
          metadata: { reference: created.reference, consultationId, amountPaise: created.amountPaise },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return { reuse: null, created, consultation };
    });

    if (prepared.reuse) return this.toCheckout(prepared.reuse, prepared.consultation, true);

    // External call happens OUTSIDE any database transaction.
    const payment = prepared.created!;
    let order;
    try {
      order = await gateway.createOrder({
        amountPaise: payment.amountPaise,
        currency: payment.currency,
        receipt: payment.reference, // Razorpay treats receipts as idempotency keys
        notes: { payment_reference: payment.reference, consultation_id: consultationId },
      });
    } catch (err) {
      // No order means nothing can be paid on this attempt: close it so the patient can retry cleanly.
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'FAILED', failureCode: 'ORDER_CREATION_FAILED', failureReason: 'Payment gateway unavailable' },
        });
        await tx.paymentEvent.create({
          data: { paymentId: payment.id, fromStatus: 'CREATED', toStatus: 'FAILED', source: 'INITIATE', note: 'order creation failed' },
        });
      });
      this.logger.warn(`Order creation failed for ${payment.reference}: ${(err as Error).message}`);
      throw new ServiceUnavailableException({
        code: 'PAYMENT_GATEWAY_UNAVAILABLE',
        message: 'Payments are temporarily unavailable. Please try again in a few minutes.',
      });
    }

    const withOrder = await this.prisma.payment.update({
      where: { id: payment.id },
      data: { gatewayOrderId: order.id, gatewayStatus: 'created' },
    });
    await this.audit.recordSafely({
      action: AuditAction.PAYMENT_ORDER_CREATED,
      actorRole: UserRole.PATIENT,
      actorId: patientId,
      targetType: 'Payment',
      targetId: payment.id,
      metadata: { reference: payment.reference, gatewayOrderId: order.id },
      ipAddress: ctx.ipAddress,
    });
    return this.toCheckout(withOrder, prepared.consultation, false);
  }

  // ------------------------------------------------------------------------------------------------------ verify

  /**
   * The checkout widget's success callback, relayed by the patient app. Treated as a hint only:
   * 1. the signature must be valid for the order stored on OUR server;
   * 2. the payment is then fetched from the gateway and only its answer counts;
   * 3. an authorised payment is captured server-side; settlement activates the consultation exactly once.
   */
  async verifyCheckout(
    patientId: string,
    reference: string,
    input: { gatewayOrderId: string; gatewayPaymentId: string; signature: string },
    ctx: RequestContext,
  ): Promise<PaymentStatusView> {
    const gateway = this.requireGateway();
    const payment = await this.prisma.payment.findFirst({ where: { reference, patientId } });
    if (!payment) throw PAYMENT_NOT_FOUND();

    const valid =
      !!payment.gatewayOrderId &&
      input.gatewayOrderId === payment.gatewayOrderId &&
      gateway.verifyCheckoutSignature({ orderId: payment.gatewayOrderId, paymentId: input.gatewayPaymentId, signature: input.signature });
    if (!valid) {
      await this.audit.recordSafely({
        action: AuditAction.PAYMENT_SIGNATURE_INVALID,
        actorRole: UserRole.PATIENT,
        actorId: patientId,
        targetType: 'Payment',
        targetId: payment.id,
        metadata: { reference, orderMatches: input.gatewayOrderId === payment.gatewayOrderId },
        ipAddress: ctx.ipAddress,
      });
      throw new BadRequestException({ code: 'PAYMENT_SIGNATURE_INVALID', message: 'Payment could not be verified.' });
    }

    if (payment.status !== 'CAPTURED') {
      let gp: GatewayPayment | null = null;
      try {
        gp = await gateway.fetchPayment(input.gatewayPaymentId);
        if (gp.status === 'AUTHORIZED' && gp.orderId === payment.gatewayOrderId && gp.amountPaise === payment.amountPaise) {
          gp = await this.capture(gateway, gp);
        }
      } catch (err) {
        if (!(err instanceof GatewayUnavailableError || err instanceof GatewayRejectedError)) throw err;
        gp = null;
      }
      if (gp) {
        await this.settlement.settle(payment.id, { kind: 'gateway', payment: gp }, 'CHECKOUT_VERIFY');
      } else {
        // Signature proves the checkout happened, but the gateway cannot confirm right now (BR-08).
        await this.settlement.settle(
          payment.id,
          { kind: 'uncertain', note: 'valid checkout signature; gateway confirmation unavailable' },
          'CHECKOUT_VERIFY',
        );
      }
    }
    return this.status(patientId, reference, { refresh: false });
  }

  // ------------------------------------------------------------------------------------------------------ status

  /** Current status of one of the patient's payments. Open attempts are re-checked with the gateway (throttled). */
  async status(patientId: string, reference: string, opts: { refresh: boolean } = { refresh: true }): Promise<PaymentStatusView> {
    let payment = await this.prisma.payment.findFirst({ where: { reference, patientId } });
    if (!payment) throw PAYMENT_NOT_FOUND();
    const stale = !payment.lastCheckedAt || Date.now() - payment.lastCheckedAt.getTime() > 5_000;
    if (opts.refresh && this.gateway && OPEN_STATES.includes(payment.status) && payment.gatewayOrderId && stale) {
      await this.reconciliation.reconcileOne(payment.id, 'STATUS_CHECK').catch(() => undefined);
      payment = await this.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    }
    return this.toStatusView(payment);
  }

  /** All payment attempts for one of the patient's consultations, newest first. */
  async listForConsultation(patientId: string, consultationId: string): Promise<PaymentStatusView[]> {
    const owned = await this.prisma.consultation.findFirst({ where: { id: consultationId, patientId }, select: { id: true } });
    if (!owned) throw new NotFoundException({ code: 'CONSULTATION_NOT_FOUND', message: 'Consultation not found.' });
    const rows = await this.prisma.payment.findMany({ where: { consultationId }, orderBy: { createdAt: 'desc' } });
    return Promise.all(rows.map((p) => this.toStatusView(p)));
  }

  // ----------------------------------------------------------------------------------------------------- helpers

  private requireGateway(): PaymentGateway {
    if (!this.gateway) {
      throw new ServiceUnavailableException({ code: 'PAYMENTS_NOT_CONFIGURED', message: 'Payments are not enabled yet.' });
    }
    return this.gateway;
  }

  private async capture(gateway: PaymentGateway, gp: GatewayPayment): Promise<GatewayPayment> {
    try {
      return await gateway.capturePayment(gp.id, gp.amountPaise, gp.currency);
    } catch (err) {
      // Already captured by auto-capture or a concurrent request: the gateway's current answer is what counts.
      if (err instanceof GatewayRejectedError) return gateway.fetchPayment(gp.id);
      throw err;
    }
  }

  private toCheckout(
    payment: Payment,
    consultation: { id: string; doctor: { name: string }; patient: { mobile: string } },
    reused: boolean,
  ): CheckoutView {
    return {
      paymentReference: payment.reference,
      gateway: payment.gateway,
      keyId: this.gateway!.publicKeyId,
      orderId: payment.gatewayOrderId!,
      amountPaise: payment.amountPaise,
      currency: payment.currency,
      consultationId: consultation.id,
      description: `Consultation with ${doctorDisplayName(consultation.doctor.name)}`,
      prefill: { contact: consultation.patient.mobile },
      reused,
    };
  }

  private async toStatusView(payment: Payment): Promise<PaymentStatusView> {
    const c = await this.prisma.consultation.findUniqueOrThrow({
      where: { id: payment.consultationId },
      select: { id: true, status: true, publicId: true },
    });
    return {
      paymentReference: payment.reference,
      status: payment.status,
      message: payment.requiresReview && payment.status === 'CAPTURED' && c.status !== 'NOT_ACTIVATED'
        ? 'This payment is being reviewed by our team.'
        : STATUS_MESSAGES[payment.status],
      amountPaise: payment.amountPaise,
      currency: payment.currency,
      consultation: { id: c.id, status: c.status, consultationId: c.publicId },
      failureReason: payment.status === 'FAILED' ? payment.failureReason : null,
      createdAt: payment.createdAt.toISOString(),
      paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
    };
  }
}

/** Unguessable public payment reference (also the gateway receipt, ≤ 40 chars). ~120 bits. */
export function newPaymentReference(): string {
  return `mp_${randomBytes(15).toString('base64url')}`;
}
