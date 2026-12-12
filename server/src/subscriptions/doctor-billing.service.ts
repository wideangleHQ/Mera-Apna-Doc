import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DoctorPayment, DoctorPaymentPurpose, PaymentStatus, SubscriptionFeeType, SubscriptionPlan, UserRole } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import type { Env } from '../config/env';
import { GatewayPayment, GatewayRejectedError, GatewayUnavailableError, PAYMENT_GATEWAY, PaymentGateway } from '../payments/gateway/payment-gateway';
import { GatewayOrderHandler, PaymentOrderRouter } from '../payments/payment-order-router';
import type { SettlementSource } from '../payments/payment-settlement.service';
import { OPEN_STATES, decisiveGatewayPayment } from '../payments/payment-state';
import { PrismaService } from '../prisma/prisma.service';
import { DoctorPaymentSettlementService, DoctorSettlementResult } from './doctor-payment-settlement.service';
import { SERVICE_STATUS_MESSAGES, acceptsNewConsultations } from './subscription-policy';
import { SubscriptionStateService } from './subscription-state.service';

/** A checkout order with no payment at all after this long is closed as EXPIRED (late payments still settle). */
const ABANDONED_ORDER_MS = 24 * 60 * 60 * 1000;
/** An attempt whose order was never created (crash mid-checkout) is closed after this long. */
const ORPHAN_ATTEMPT_MS = 2 * 60 * 1000;

export type CheckoutKind = 'ONBOARDING' | 'PLAN';

/** Doctor-facing wording per payment state (pending client review). */
export const DOCTOR_PAYMENT_MESSAGES: Record<PaymentStatus, string> = {
  CREATED: 'Waiting for payment.',
  AUTHORIZED: 'Payment received by the bank — confirming.',
  CAPTURED: 'Payment successful.',
  FAILED: 'Payment was not completed. You can try again. If money was debited it will be checked — please do not pay twice.',
  UNDER_VERIFICATION: 'We are confirming your payment with the bank. This can take a few minutes — please do not pay again.',
  EXPIRED: 'This payment attempt has expired. Start a new payment to continue.',
};

export interface DoctorCheckoutView {
  paymentReference: string;
  gateway: string;
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  purpose: DoctorPaymentPurpose;
  feeType: SubscriptionFeeType;
  plan: { code: string; durationMonths: number } | null;
  description: string;
  prefill: { contact: string; email: string };
  reused: boolean;
}

export interface DoctorPaymentView {
  paymentReference: string;
  status: PaymentStatus;
  message: string;
  purpose: DoctorPaymentPurpose;
  feeType: SubscriptionFeeType;
  plan: { code: string; durationMonths: number } | null;
  amountPaise: number;
  currency: string;
  failureReason: string | null;
  underReview: boolean;
  grant: { periodStart: string | null; periodEnd: string | null } | null;
  createdAt: string;
  paidAt: string | null;
}

const notFound = () => new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' });
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Unguessable public reference for doctor payments (also the gateway receipt, ≤ 40 chars). ~120 bits. */
export function newDoctorPaymentReference(): string {
  return `dp_${randomBytes(15).toString('base64url')}`;
}

/**
 * Doctor subscription billing (OP-28, OP-29). Prices come from the plan catalogue / configuration only; outcomes come
 * from the gateway only; every state change goes through DoctorPaymentSettlementService. Reuses the Phase 6 Razorpay
 * client and webhook — orders are told apart by which table recorded them, never by client input.
 */
@Injectable()
export class DoctorBillingService implements OnModuleInit, GatewayOrderHandler {
  readonly domain = 'doctor-subscription';
  private readonly logger = new Logger(DoctorBillingService.name);
  private readonly onboardingFeePaise: number;
  private readonly reuseMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settlement: DoctorPaymentSettlementService,
    private readonly state: SubscriptionStateService,
    private readonly router: PaymentOrderRouter,
    @Optional() @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway | null,
    config: ConfigService<Env, true>,
  ) {
    this.onboardingFeePaise = config.get('ONBOARDING_FEE_PAISE', { infer: true });
    this.reuseMs = config.get('PAYMENT_ORDER_REUSE_MINUTES', { infer: true }) * 60_000;
  }

  onModuleInit(): void {
    this.router.register(this);
  }

  // --------------------------------------------------------------------------------------------------- catalogue

  async plans() {
    const rows = await this.prisma.subscriptionPlan.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { durationMonths: 'asc' }] });
    return {
      onboardingFee: { amountPaise: this.onboardingFeePaise, currency: 'INR', oneTime: true },
      plans: rows.map((p) => ({ code: p.code, name: p.name, durationMonths: p.durationMonths, amountPaise: p.amountPaise, currency: p.currency })),
    };
  }

  // ---------------------------------------------------------------------------------------------------- overview

  /** The doctor's own subscription status, dues and deadlines. Brings the stored state up to date first. */
  async overview(doctorId: string, now = new Date()) {
    await this.state.evaluateDoctor(doctorId, 'DOCTOR_VIEW', now);
    const doctor = await this.prisma.doctor.findUniqueOrThrow({ where: { id: doctorId } });
    const ev = this.state.evaluate(doctor, now);
    const [current, open] = await Promise.all([
      this.prisma.doctorSubscription.findFirst({
        where: { doctorId, feeType: 'PLAN', periodStart: { lte: now }, periodEnd: { gt: now } },
        orderBy: { periodEnd: 'desc' },
      }),
      this.prisma.doctorPayment.findMany({ where: { doctorId, status: { in: [...OPEN_STATES] } }, orderBy: { createdAt: 'desc' } }),
    ]);
    const deadline = (o: 'PLAN' | 'ONBOARDING') => [...ev.overdue, ...ev.upcoming].find((d) => d.obligation === o) ?? null;
    const plan = deadline('PLAN')!;
    const onboarding = deadline('ONBOARDING');
    return {
      status: ev.status,
      message: SERVICE_STATUS_MESSAGES[ev.status],
      acceptingNewConsultations: !doctor.deletedAt && acceptsNewConsultations(ev.status),
      statusChangedAt: iso(doctor.serviceStatusChangedAt),
      bufferHours: this.state.bufferMs / 3_600_000,
      trial: { startedAt: doctor.trialStartedAt.toISOString(), endsAt: doctor.trialEndsAt.toISOString(), active: now < doctor.trialEndsAt },
      onboarding: {
        amountPaise: this.onboardingFeePaise,
        currency: 'INR',
        dueAt: doctor.onboardingDueAt.toISOString(),
        paid: !!doctor.onboardingPaidAt,
        paidAt: iso(doctor.onboardingPaidAt),
        overdue: !!onboarding && now >= onboarding.dueAt,
        bufferEndsAt: onboarding ? onboarding.bufferEndsAt.toISOString() : null,
      },
      plan: {
        paidThrough: iso(doctor.planPaidThrough),
        currentPeriod: current
          ? { planCode: current.planCode, planName: current.planName, start: iso(current.periodStart), end: iso(current.periodEnd) }
          : null,
        nextDueAt: plan.dueAt.toISOString(),
        overdue: now >= plan.dueAt,
        bufferEndsAt: plan.bufferEndsAt.toISOString(),
      },
      dues: ev.overdue.map((d) => ({ obligation: d.obligation, dueAt: d.dueAt.toISOString(), bufferEndsAt: d.bufferEndsAt.toISOString() })),
      openPayments: open.map((p) => ({ paymentReference: p.reference, status: p.status, purpose: p.purpose, amountPaise: p.amountPaise })),
    };
  }

  // ---------------------------------------------------------------------------------------------------- checkout

  /** Start (or resume) paying the onboarding fee or a plan. Amount and purpose are decided here, never by the client. */
  async checkout(doctorId: string, input: { kind: CheckoutKind; planCode?: string }, ctx: RequestContext): Promise<DoctorCheckoutView> {
    const gateway = this.requireGateway();
    const feeType: SubscriptionFeeType = input.kind;
    let plan: SubscriptionPlan | null = null;
    if (feeType === 'PLAN') {
      plan = input.planCode ? await this.prisma.subscriptionPlan.findFirst({ where: { code: input.planCode, active: true } }) : null;
      if (!plan) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'This plan is not available.' });
    } else if (input.planCode) {
      throw new BadRequestException({ message: 'Validation failed', details: [{ field: 'planCode', errors: ['planCode is only allowed with kind PLAN'] }] });
    }
    const amountPaise = plan ? plan.amountPaise : this.onboardingFeePaise;

    // Bring older open attempts up to date with the gateway first, so a payment that already went through (late
    // webhook) is recognised instead of charging twice.
    const stale = await this.prisma.doctorPayment.findMany({ where: { doctorId, feeType, status: { in: [...OPEN_STATES] } } });
    for (const p of stale) {
      const reusable = p.status === 'CREATED' && p.gatewayOrderId && Date.now() - p.createdAt.getTime() < this.reuseMs;
      if (!reusable && p.gatewayOrderId) await this.reconcileOne(p.id, 'STATUS_CHECK').catch(() => undefined);
    }

    // Serialise per doctor: concurrent "Pay" taps cannot create two orders.
    const prepared = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM doctors WHERE id = ${doctorId}::uuid FOR UPDATE`;
      const doctor = await tx.doctor.findUniqueOrThrow({ where: { id: doctorId } });
      if (doctor.deletedAt) throw new NotFoundException({ code: 'DOCTOR_NOT_FOUND', message: 'Account not found.' });
      if (feeType === 'ONBOARDING' && doctor.onboardingPaidAt) {
        throw new ConflictException({ code: 'ONBOARDING_ALREADY_PAID', message: 'The one-time onboarding fee is already paid.' });
      }

      const attempts = await tx.doctorPayment.findMany({ where: { doctorId, feeType }, orderBy: { createdAt: 'desc' } });
      if (feeType === 'ONBOARDING' && attempts.some((a) => a.status === 'CAPTURED')) {
        throw new ConflictException({ code: 'ONBOARDING_ALREADY_PAID', message: 'The one-time onboarding fee is already paid.' });
      }
      if (attempts.some((a) => a.status === 'AUTHORIZED' || a.status === 'UNDER_VERIFICATION')) {
        throw new ConflictException({ code: 'PAYMENT_IN_PROGRESS', message: DOCTOR_PAYMENT_MESSAGES.UNDER_VERIFICATION });
      }
      const fresh = attempts.find(
        (a) =>
          a.status === 'CREATED' &&
          a.amountPaise === amountPaise &&
          a.planId === (plan?.id ?? null) &&
          Date.now() - a.createdAt.getTime() < this.reuseMs,
      );
      if (fresh?.gatewayOrderId) return { reuse: fresh, doctor };
      if (fresh && Date.now() - fresh.createdAt.getTime() < 60_000) {
        throw new ConflictException({ code: 'PAYMENT_IN_PROGRESS', message: 'Your payment is being prepared. Please try again in a moment.' });
      }

      // Retire older unpaid attempts of this charge type. If one is paid later after all, it still settles.
      for (const old of attempts.filter((a) => a.status === 'CREATED')) {
        await tx.doctorPayment.update({ where: { id: old.id }, data: { status: 'EXPIRED' } });
        await tx.doctorPaymentEvent.create({
          data: { doctorPaymentId: old.id, fromStatus: 'CREATED', toStatus: 'EXPIRED', source: 'INITIATE', note: 'superseded by a new attempt' },
        });
      }

      const hasPlanBefore = feeType === 'PLAN' && (await tx.doctorSubscription.count({ where: { doctorId, feeType: 'PLAN' } })) > 0;
      const purpose: DoctorPaymentPurpose =
        feeType === 'ONBOARDING' ? 'ONBOARDING' : hasPlanBefore ? 'SUBSCRIPTION_RENEWAL' : 'SUBSCRIPTION_PURCHASE';
      const created = await tx.doctorPayment.create({
        data: {
          reference: newDoctorPaymentReference(),
          doctorId,
          purpose,
          feeType,
          planId: plan?.id ?? null,
          planCode: plan?.code ?? null,
          durationMonths: plan?.durationMonths ?? null,
          amountPaise,
          currency: 'INR',
          gateway: gateway.name,
        },
      });
      await tx.doctorPaymentEvent.create({ data: { doctorPaymentId: created.id, toStatus: 'CREATED', source: 'INITIATE' } });
      await this.audit.record(
        {
          action: AuditAction.DOCTOR_PAYMENT_INITIATED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'DoctorPayment',
          targetId: created.id,
          metadata: { reference: created.reference, purpose, planCode: plan?.code ?? null, amountPaise },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return { reuse: null, created, doctor };
    });

    if (prepared.reuse) return this.toCheckout(prepared.reuse, prepared.doctor, true);

    // The gateway call happens OUTSIDE any database transaction.
    const payment = prepared.created!;
    let order;
    try {
      order = await gateway.createOrder({
        amountPaise: payment.amountPaise,
        currency: payment.currency,
        receipt: payment.reference,
        notes: { doctor_payment_reference: payment.reference, purpose: payment.purpose, domain: this.domain },
      });
    } catch (err) {
      await this.prisma.$transaction(async (tx) => {
        await tx.doctorPayment.update({
          where: { id: payment.id },
          data: { status: 'FAILED', failureCode: 'ORDER_CREATION_FAILED', failureReason: 'Payment gateway unavailable' },
        });
        await tx.doctorPaymentEvent.create({
          data: { doctorPaymentId: payment.id, fromStatus: 'CREATED', toStatus: 'FAILED', source: 'INITIATE', note: 'order creation failed' },
        });
      });
      this.logger.warn(`Order creation failed for ${payment.reference}: ${(err as Error).message}`);
      throw new ServiceUnavailableException({
        code: 'PAYMENT_GATEWAY_UNAVAILABLE',
        message: 'Payments are temporarily unavailable. Please try again in a few minutes.',
      });
    }

    const withOrder = await this.prisma.doctorPayment.update({ where: { id: payment.id }, data: { gatewayOrderId: order.id, gatewayStatus: 'created' } });
    await this.audit.recordSafely({
      action: AuditAction.DOCTOR_PAYMENT_ORDER_CREATED,
      actorRole: UserRole.DOCTOR,
      actorId: doctorId,
      targetType: 'DoctorPayment',
      targetId: payment.id,
      metadata: { reference: payment.reference, gatewayOrderId: order.id },
      ipAddress: ctx.ipAddress,
    });
    return this.toCheckout(withOrder, prepared.doctor, false);
  }

  // ------------------------------------------------------------------------------------------------------ verify

  /**
   * The checkout widget's success callback, relayed by the doctor app. A hint only: the signature must match the
   * order stored on OUR server for THIS doctor, then the gateway is asked directly and only its answer counts.
   */
  async verify(
    doctorId: string,
    reference: string,
    input: { gatewayOrderId: string; gatewayPaymentId: string; signature: string },
    ctx: RequestContext,
  ): Promise<DoctorPaymentView> {
    const gateway = this.requireGateway();
    const payment = await this.prisma.doctorPayment.findFirst({ where: { reference, doctorId } });
    if (!payment) throw notFound();

    const valid =
      !!payment.gatewayOrderId &&
      input.gatewayOrderId === payment.gatewayOrderId &&
      gateway.verifyCheckoutSignature({ orderId: payment.gatewayOrderId, paymentId: input.gatewayPaymentId, signature: input.signature });
    if (!valid) {
      await this.audit.recordSafely({
        action: AuditAction.DOCTOR_PAYMENT_SIGNATURE_INVALID,
        actorRole: UserRole.DOCTOR,
        actorId: doctorId,
        targetType: 'DoctorPayment',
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
      if (gp) await this.settlement.settle(payment.id, { kind: 'gateway', payment: gp }, 'CHECKOUT_VERIFY');
      else {
        await this.settlement.settle(
          payment.id,
          { kind: 'uncertain', note: 'valid checkout signature; gateway confirmation unavailable' },
          'CHECKOUT_VERIFY',
        );
      }
    }
    return this.status(doctorId, reference, { refresh: false });
  }

  // ---------------------------------------------------------------------------------------------- status / lists

  async status(doctorId: string, reference: string, opts: { refresh: boolean } = { refresh: true }): Promise<DoctorPaymentView> {
    let payment = await this.prisma.doctorPayment.findFirst({ where: { reference, doctorId } });
    if (!payment) throw notFound();
    const stale = !payment.lastCheckedAt || Date.now() - payment.lastCheckedAt.getTime() > 5_000;
    if (opts.refresh && this.gateway && OPEN_STATES.includes(payment.status) && payment.gatewayOrderId && stale) {
      await this.reconcileOne(payment.id, 'STATUS_CHECK').catch(() => undefined);
      payment = await this.prisma.doctorPayment.findUniqueOrThrow({ where: { id: payment.id } });
    }
    return (await this.toViews([payment]))[0];
  }

  async listPayments(doctorId: string, page: number, pageSize: number) {
    const where = { doctorId };
    const [rows, total] = await Promise.all([
      this.prisma.doctorPayment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.doctorPayment.count({ where }),
    ]);
    return { items: await this.toViews(rows), page, pageSize, total };
  }

  /** Paid charges (onboarding + plan periods) and the service-state history, newest first. */
  async history(doctorId: string, page: number, pageSize: number) {
    const now = new Date();
    const [charges, events, totalEvents, open] = await Promise.all([
      this.prisma.doctorSubscription.findMany({ where: { doctorId }, orderBy: { paidAt: 'desc' }, include: { doctorPayment: { select: { reference: true, purpose: true } } } }),
      this.prisma.subscriptionEvent.findMany({ where: { doctorId }, orderBy: { id: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.subscriptionEvent.count({ where: { doctorId } }),
      // Checkouts still waiting for Razorpay's answer (an abandoned attempt drops out after 30 minutes).
      this.prisma.doctorPayment.findMany({
        where: {
          doctorId,
          OR: [{ status: { in: ['AUTHORIZED', 'UNDER_VERIFICATION'] } }, { status: 'CREATED', createdAt: { gte: new Date(Date.now() - 30 * 60_000) } }],
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: { plan: { select: { name: true } } },
      }),
    ]);
    return {
      pending: open.map((p) => ({
        paymentReference: p.reference,
        feeType: p.feeType,
        purpose: p.purpose,
        planName: p.plan?.name ?? null,
        durationMonths: p.durationMonths,
        amountPaise: p.amountPaise,
        currency: p.currency,
        status: p.status,
        createdAt: p.createdAt.toISOString(),
      })),
      charges: charges.map((c) => ({
        // Decided here, from the stored period, never by the client's clock.
        status: c.feeType === 'ONBOARDING' || !c.periodStart || !c.periodEnd ? 'PAID' : now < c.periodStart ? 'UPCOMING' : now >= c.periodEnd ? 'EXPIRED' : 'ACTIVE',
        feeType: c.feeType,
        purpose: c.doctorPayment.purpose,
        paymentReference: c.doctorPayment.reference,
        planCode: c.planCode,
        planName: c.planName,
        durationMonths: c.durationMonths,
        amountPaise: c.amountPaise,
        currency: c.currency,
        periodStart: iso(c.periodStart),
        periodEnd: iso(c.periodEnd),
        paidAt: c.paidAt.toISOString(),
      })),
      events: {
        items: events.map((e) => ({ type: e.type, from: e.fromStatus, to: e.toStatus, reason: e.reason, at: e.createdAt.toISOString() })),
        page,
        pageSize,
        total: totalEvents,
      },
    };
  }

  // ------------------------------------------------------------------------------------------ reconciliation

  /** Bring one doctor payment up to date with the gateway (status checks, Phase 12 reconciliation). */
  async reconcileOne(doctorPaymentId: string, source: SettlementSource = 'RECONCILIATION'): Promise<DoctorSettlementResult> {
    const payment = await this.prisma.doctorPayment.findUniqueOrThrow({ where: { id: doctorPaymentId } });
    if (!this.gateway) return { payment, changed: false, granted: false };
    if (!payment.gatewayOrderId) {
      if (payment.status === 'CREATED' && Date.now() - payment.createdAt.getTime() > ORPHAN_ATTEMPT_MS) {
        return this.settlement.settle(payment.id, { kind: 'expired', note: 'gateway order was never created' }, source);
      }
      return { payment, changed: false, granted: false };
    }
    let decisive = decisiveGatewayPayment(await this.gateway.fetchOrderPayments(payment.gatewayOrderId));
    if (!decisive) {
      if (payment.status === 'CREATED' && Date.now() - payment.createdAt.getTime() > ABANDONED_ORDER_MS) {
        return this.settlement.settle(payment.id, { kind: 'expired', note: 'no payment made on the order' }, source);
      }
      await this.prisma.doctorPayment.update({ where: { id: payment.id }, data: { lastCheckedAt: new Date() } });
      return { payment, changed: false, granted: false };
    }
    if (decisive.status === 'AUTHORIZED' && decisive.amountPaise === payment.amountPaise && decisive.currency === payment.currency) {
      decisive = await this.capture(this.gateway, decisive);
    }
    return this.settlement.settle(payment.id, { kind: 'gateway', payment: decisive }, source);
  }

  /** Sweep open doctor payments (for the Phase 12 scheduler; safe to run repeatedly and concurrently). */
  async reconcileOpen(limit = 200) {
    const report = { checked: 0, changed: 0, granted: 0, errors: 0 };
    if (!this.gateway) return report;
    const settleAfter = new Date(Date.now() - 2 * 60 * 1000);
    const rows = await this.prisma.doctorPayment.findMany({
      where: { status: { in: [...OPEN_STATES] }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: settleAfter } }], createdAt: { lt: settleAfter } },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    for (const { id } of rows) {
      report.checked++;
      try {
        const r = await this.reconcileOne(id);
        if (r.changed) report.changed++;
        if (r.granted) report.granted++;
      } catch (err) {
        report.errors++;
        this.logger.warn(`Reconciliation of doctor payment ${id} failed: ${(err as Error).message}`);
      }
    }
    return report;
  }

  /** Webhook routing (GatewayOrderHandler): settle only orders recorded in doctor_payments. */
  async settleGatewayOrder(orderId: string, gp: GatewayPayment, gateway: PaymentGateway): Promise<boolean> {
    const payment = await this.prisma.doctorPayment.findUnique({ where: { gatewayOrderId: orderId }, select: { id: true, amountPaise: true, currency: true } });
    if (!payment) return false;
    let evidence = gp;
    if (gp.status === 'AUTHORIZED' && gp.amountPaise === payment.amountPaise && gp.currency === payment.currency) {
      evidence = await this.capture(gateway, gp);
    }
    await this.settlement.settle(payment.id, { kind: 'gateway', payment: evidence }, 'WEBHOOK');
    return true;
  }

  // ---------------------------------------------------------------------------------------------------- helpers

  private requireGateway(): PaymentGateway {
    if (!this.gateway) throw new ServiceUnavailableException({ code: 'PAYMENTS_NOT_CONFIGURED', message: 'Payments are not enabled yet.' });
    return this.gateway;
  }

  private async capture(gateway: PaymentGateway, gp: GatewayPayment): Promise<GatewayPayment> {
    try {
      return await gateway.capturePayment(gp.id, gp.amountPaise, gp.currency);
    } catch (err) {
      if (err instanceof GatewayRejectedError) return gateway.fetchPayment(gp.id);
      throw err;
    }
  }

  private toCheckout(p: DoctorPayment, doctor: { mobile: string | null; email: string }, reused: boolean): DoctorCheckoutView {
    return {
      paymentReference: p.reference,
      gateway: p.gateway,
      keyId: this.gateway!.publicKeyId,
      orderId: p.gatewayOrderId!,
      amountPaise: p.amountPaise,
      currency: p.currency,
      purpose: p.purpose,
      feeType: p.feeType,
      plan: p.planCode ? { code: p.planCode, durationMonths: p.durationMonths! } : null,
      description: p.feeType === 'ONBOARDING' ? 'MeraApnaDoc one-time onboarding fee' : `MeraApnaDoc subscription — ${p.planCode}`,
      prefill: { contact: doctor.mobile ?? '', email: doctor.email },
      reused,
    };
  }

  private async toViews(rows: DoctorPayment[]): Promise<DoctorPaymentView[]> {
    const grants = await this.prisma.doctorSubscription.findMany({
      where: { doctorPaymentId: { in: rows.map((r) => r.id) } },
      select: { doctorPaymentId: true, periodStart: true, periodEnd: true },
    });
    const byPayment = new Map(grants.map((g) => [g.doctorPaymentId, g]));
    return rows.map((p) => {
      const g = byPayment.get(p.id);
      return {
        paymentReference: p.reference,
        status: p.status,
        message: p.requiresReview && p.status === 'CAPTURED' && !g ? 'This payment is being reviewed by our team.' : DOCTOR_PAYMENT_MESSAGES[p.status],
        purpose: p.purpose,
        feeType: p.feeType,
        plan: p.planCode ? { code: p.planCode, durationMonths: p.durationMonths! } : null,
        amountPaise: p.amountPaise,
        currency: p.currency,
        failureReason: p.status === 'FAILED' ? p.failureReason : null,
        underReview: p.requiresReview,
        grant: g ? { periodStart: iso(g.periodStart), periodEnd: iso(g.periodEnd) } : null,
        createdAt: p.createdAt.toISOString(),
        paidAt: iso(p.paidAt),
      };
    });
  }
}
