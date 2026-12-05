import { Injectable, Logger } from '@nestjs/common';
import { DoctorPayment, Notification, Prisma, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { Evidence, canTransition, decideSettlement } from '../payments/payment-state';
import type { SettlementSource } from '../payments/payment-settlement.service';
import { PrismaService } from '../prisma/prisma.service';
import { addCalendarMonths, nextPlanPeriodStart } from './subscription-policy';
import { SubscriptionStateService } from './subscription-state.service';

export interface DoctorSettlementResult {
  payment: DoctorPayment;
  changed: boolean;
  granted: boolean;
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * The ONLY code path that changes a doctor payment's status or grants what it paid for (onboarding fee recorded,
 * plan period added). Checkout verification, the shared Razorpay webhook, status checks and reconciliation all
 * call settle().
 *
 * Guarantees (mirroring consultation settlement):
 * - Lock order is always doctor row → doctor_payment row, in one short transaction with no gateway calls.
 * - Transitions follow payment-state.ts; CAPTURED is terminal, so an outdated "failed" can never undo a payment.
 * - Evidence must match the stored order, amount and currency, else UNDER_VERIFICATION + review (never granted).
 * - A grant happens at most once per payment (unique doctor_subscriptions.doctor_payment_id, and only on the single
 *   transition to CAPTURED), so duplicate webhooks / verifications can never extend a subscription twice.
 * - The onboarding fee is granted once per doctor ever; a second captured onboarding payment is kept, flagged for
 *   staff review and never refunded automatically (refund rules are not approved).
 * - The doctor's service state is re-evaluated in the same transaction (a payment restores service at once).
 * - Never touches NMC status or account deletion; a deleted doctor's payment is flagged, not granted.
 */
@Injectable()
export class DoctorPaymentSettlementService {
  private readonly logger = new Logger(DoctorPaymentSettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly state: SubscriptionStateService,
  ) {}

  async settle(doctorPaymentId: string, evidence: Evidence, source: SettlementSource): Promise<DoctorSettlementResult> {
    const { doctorId } = await this.prisma.doctorPayment.findUniqueOrThrow({ where: { id: doctorPaymentId }, select: { doctorId: true } });

    const outbox: Notification[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM doctors WHERE id = ${doctorId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM doctor_payments WHERE id = ${doctorPaymentId}::uuid FOR UPDATE`;
      const payment = await tx.doctorPayment.findUniqueOrThrow({ where: { id: doctorPaymentId } });

      const decision = decideSettlement(payment, evidence);
      const now = new Date();
      const observed: Prisma.DoctorPaymentUpdateInput = { lastCheckedAt: now };
      if (evidence.kind === 'gateway') observed.gatewayStatus = evidence.payment.rawStatus;

      if (!decision.to || decision.to === payment.status || !canTransition(payment.status, decision.to)) {
        if (decision.to && decision.to !== payment.status) {
          this.logger.log(`Ignored ${payment.status} → ${decision.to} for ${payment.reference} (${source})`);
        }
        const updated = await tx.doctorPayment.update({ where: { id: doctorPaymentId }, data: observed });
        return { payment: updated, changed: false, granted: false };
      }

      const gp = evidence.kind === 'gateway' ? evidence.payment : null;
      let updated = await tx.doctorPayment.update({
        where: { id: doctorPaymentId },
        data: {
          ...observed,
          status: decision.to,
          ...(gp ? { gatewayPaymentId: gp.id } : {}),
          ...(decision.to === 'FAILED' ? { failureCode: gp?.errorCode ?? null, failureReason: gp?.errorReason ?? null } : {}),
          ...(decision.to === 'CAPTURED' ? { paidAt: now, failureCode: null, failureReason: null } : {}),
          ...(decision.review ? { requiresReview: true, reviewReason: decision.review } : {}),
        },
      });
      await tx.doctorPaymentEvent.create({
        data: {
          doctorPaymentId,
          fromStatus: payment.status,
          toStatus: decision.to,
          source,
          gatewayPaymentId: gp?.id ?? null,
          gatewayStatus: gp?.rawStatus ?? null,
          note: decision.note ?? null,
        },
      });
      await this.audit.record(
        {
          action: decision.to === 'CAPTURED' ? AuditAction.DOCTOR_PAYMENT_CAPTURED : AuditAction.DOCTOR_PAYMENT_STATUS_CHANGED,
          targetType: 'DoctorPayment',
          targetId: doctorPaymentId,
          metadata: {
            reference: payment.reference,
            purpose: payment.purpose,
            from: payment.status,
            to: decision.to,
            source,
            gatewayPaymentId: gp?.id ?? null,
            review: decision.review ?? null,
          },
        },
        tx,
      );

      let granted = false;
      if (decision.to === 'CAPTURED') {
        const r = await this.grant(tx, updated, now, outbox);
        granted = r.granted;
        updated = r.payment;
      } else if (decision.to === 'FAILED') {
        outbox.push(
          ...(await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: doctorId }], {
            type: NotificationType.SUBSCRIPTION_PAYMENT_FAILED,
            dedupeKey: `doctor-payment-failed:${payment.id}`,
            title: 'Payment not completed',
            body:
              `Your ${payment.feeType === 'ONBOARDING' ? 'onboarding fee' : 'subscription'} payment of ${rupees(payment.amountPaise)} ` +
              'was not completed. You can try again. If money was debited it will be checked — please do not pay twice.',
            data: { paymentReference: payment.reference, purpose: payment.purpose },
          })),
        );
      }
      if (decision.review && decision.to !== 'CAPTURED') await this.flagForReview(tx, updated, decision.review, outbox);

      // A grant (or nothing) may change the doctor's service state: apply it in the same transaction.
      await this.state.applyLocked(tx, doctorId, 'PAYMENT', now, outbox);
      return { payment: updated, changed: true, granted };
    });

    this.notifications.publish(outbox);
    return result;
  }

  private async grant(
    tx: Prisma.TransactionClient,
    payment: DoctorPayment,
    now: Date,
    outbox: Notification[],
  ): Promise<{ payment: DoctorPayment; granted: boolean }> {
    const doctor = await tx.doctor.findUniqueOrThrow({ where: { id: payment.doctorId } });
    const paidAt = payment.paidAt ?? now;

    let reason: string | null = null;
    if (doctor.deletedAt) reason = 'DOCTOR_ACCOUNT_DELETED';
    else if (payment.feeType === 'ONBOARDING' && doctor.onboardingPaidAt) reason = 'ONBOARDING_ALREADY_PAID';
    else if (await tx.doctorSubscription.findUnique({ where: { doctorPaymentId: payment.id }, select: { id: true } })) {
      return { payment, granted: false }; // already granted (defensive; CAPTURED is terminal so this is unreachable)
    }
    if (reason) {
      const flagged = await tx.doctorPayment.update({ where: { id: payment.id }, data: { requiresReview: true, reviewReason: reason } });
      await this.flagForReview(tx, flagged, reason, outbox);
      return { payment: flagged, granted: false };
    }

    let body: string;
    if (payment.feeType === 'ONBOARDING') {
      await tx.doctorSubscription.create({
        data: {
          doctorId: doctor.id,
          feeType: 'ONBOARDING',
          doctorPaymentId: payment.id,
          amountPaise: payment.amountPaise,
          currency: payment.currency,
          paidAt,
        },
      });
      await tx.doctor.update({ where: { id: doctor.id }, data: { onboardingPaidAt: paidAt } });
      await tx.subscriptionEvent.create({
        data: { doctorId: doctor.id, type: 'ONBOARDING_PAID', reason: 'onboarding fee paid', data: { paymentReference: payment.reference, amountPaise: payment.amountPaise } },
      });
      await this.audit.record(
        {
          action: AuditAction.SUBSCRIPTION_ONBOARDING_PAID,
          targetType: 'Doctor',
          targetId: doctor.id,
          metadata: { paymentReference: payment.reference, amountPaise: payment.amountPaise },
        },
        tx,
      );
      body = `Your one-time onboarding fee of ${rupees(payment.amountPaise)} is paid. Thank you.`;
    } else {
      const plan = payment.planId ? await tx.subscriptionPlan.findUnique({ where: { id: payment.planId } }) : null;
      // "Extend from end": starts now, or after the trial / paid period still running.
      const periodStart = nextPlanPeriodStart(doctor, paidAt);
      const periodEnd = addCalendarMonths(periodStart, payment.durationMonths!);
      await tx.doctorSubscription.create({
        data: {
          doctorId: doctor.id,
          feeType: 'PLAN',
          doctorPaymentId: payment.id,
          planId: payment.planId,
          planCode: payment.planCode,
          planName: plan?.name ?? payment.planCode,
          durationMonths: payment.durationMonths,
          amountPaise: payment.amountPaise,
          currency: payment.currency,
          periodStart,
          periodEnd,
          paidAt,
        },
      });
      await tx.doctor.update({ where: { id: doctor.id }, data: { planPaidThrough: periodEnd } });
      const data = {
        paymentReference: payment.reference,
        planCode: payment.planCode,
        durationMonths: payment.durationMonths,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        previousPaidThrough: doctor.planPaidThrough?.toISOString() ?? null,
      };
      await tx.subscriptionEvent.create({ data: { doctorId: doctor.id, type: 'PLAN_PERIOD_ADDED', reason: `${payment.purpose} ${payment.planCode}`, data } });
      await this.audit.record({ action: AuditAction.SUBSCRIPTION_PLAN_PERIOD_ADDED, targetType: 'Doctor', targetId: doctor.id, metadata: data }, tx);
      const until = periodEnd.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
      body = `Your ${plan?.name ?? payment.planCode} plan payment of ${rupees(payment.amountPaise)} is confirmed. Your subscription now runs until ${until}.`;
    }

    outbox.push(
      ...(await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: doctor.id }], {
        type: NotificationType.SUBSCRIPTION_PAYMENT_SUCCEEDED,
        dedupeKey: `doctor-payment-succeeded:${payment.id}`,
        title: 'Payment successful',
        body,
        data: { paymentReference: payment.reference, purpose: payment.purpose },
      })),
    );
    return { payment, granted: true };
  }

  private async flagForReview(tx: Prisma.TransactionClient, payment: DoctorPayment, reason: string, outbox: Notification[]) {
    await this.audit.record(
      {
        action: AuditAction.DOCTOR_PAYMENT_NEEDS_REVIEW,
        targetType: 'DoctorPayment',
        targetId: payment.id,
        metadata: { reference: payment.reference, reason, status: payment.status, purpose: payment.purpose },
      },
      tx,
    );
    outbox.push(
      ...(await this.notifications.create(tx, await this.notifications.owners(tx), {
        type: NotificationType.PAYMENT_NEEDS_REVIEW,
        dedupeKey: `doctor-payment-review:${payment.id}:${reason}`,
        title: 'Doctor payment needs review',
        body: `Doctor payment ${payment.reference} (${payment.status}) needs a manual check: ${reason}.`,
        data: { doctorPaymentReference: payment.reference, reason },
      })),
    );
  }
}
