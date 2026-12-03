import { Injectable, Logger } from '@nestjs/common';
import { ConsultationStatus, Notification, Payment, PaymentStatus, Prisma, UserRole } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AuditAction, AuditService } from '../audit/audit.service';
import { ConsultationLifecycleService } from '../consultations/consultation-lifecycle.service';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { GatewayPayment } from './gateway/payment-gateway';
import { STATUS_MESSAGES, canTransition } from './payment-state';

export type SettlementSource = 'INITIATE' | 'CHECKOUT_VERIFY' | 'WEBHOOK' | 'STATUS_CHECK' | 'RECONCILIATION';

/** What a source of truth says about one payment attempt. */
export type Evidence =
  | { kind: 'gateway'; payment: GatewayPayment }
  | { kind: 'uncertain'; note: string } // e.g. gateway unreachable after a valid checkout signature
  | { kind: 'expired'; note: string }; // abandoned before any gateway payment existed

export interface SettlementResult {
  payment: Payment;
  changed: boolean;
  activated: boolean;
}

const PUBLIC_ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Patient-facing consultation ID, assigned only at activation (PAY-03). ~50 bits of randomness. */
export function newConsultationPublicId(): string {
  const part = () => Array.from({ length: 5 }, () => PUBLIC_ID_ALPHABET[randomInt(PUBLIC_ID_ALPHABET.length)]).join('');
  return `MAD-${part()}-${part()}`;
}

/**
 * The ONLY code path that changes a payment's status or activates a consultation. Checkout verification,
 * webhooks, status checks and reconciliation all call settle().
 *
 * Guarantees:
 * - Lock order is always consultation row → payment row (no deadlocks with payment initiation).
 * - Transitions follow payment-state.ts; CAPTURED is terminal.
 * - Evidence must match the stored order, amount and currency, else UNDER_VERIFICATION + review (never activate).
 * - Activation is a conditional NOT_ACTIVATED → ACTIVE update in the same transaction as the ledger insert, so a
 *   consultation is activated and booked exactly once, however many callbacks race.
 * - A second captured payment for an already-paid consultation is kept, flagged for staff review and never refunded
 *   automatically (refund rules are not approved yet).
 */
@Injectable()
export class PaymentSettlementService {
  private readonly logger = new Logger(PaymentSettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly lifecycle: ConsultationLifecycleService,
  ) {}

  async settle(paymentId: string, evidence: Evidence, source: SettlementSource): Promise<SettlementResult> {
    const { consultationId } = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: { consultationId: true },
    });

    const outbox: Notification[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM consultations WHERE id = ${consultationId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });

      const decision = this.decide(payment, evidence);
      const now = new Date();

      // Always remember what the gateway last said, even when the state does not change.
      const observed: Prisma.PaymentUpdateInput = { lastCheckedAt: now };
      if (evidence.kind === 'gateway') observed.gatewayStatus = evidence.payment.rawStatus;

      if (!decision.to || decision.to === payment.status || !canTransition(payment.status, decision.to)) {
        if (decision.to && decision.to !== payment.status) {
          this.logger.log(`Ignored ${payment.status} → ${decision.to} for ${payment.reference} (${source})`);
        }
        const updated = await tx.payment.update({ where: { id: paymentId }, data: observed });
        return { payment: updated, changed: false, activated: false };
      }

      const gp = evidence.kind === 'gateway' ? evidence.payment : null;
      let updated = await tx.payment.update({
        where: { id: paymentId },
        data: {
          ...observed,
          status: decision.to,
          ...(gp ? { gatewayPaymentId: gp.id } : {}),
          ...(decision.to === 'FAILED' ? { failureCode: gp?.errorCode ?? null, failureReason: gp?.errorReason ?? null } : {}),
          ...(decision.to === 'CAPTURED' ? { paidAt: now, failureCode: null, failureReason: null } : {}),
          ...(decision.review ? { requiresReview: true, reviewReason: decision.review } : {}),
        },
      });
      await tx.paymentEvent.create({
        data: {
          paymentId,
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
          action: decision.to === 'CAPTURED' ? AuditAction.PAYMENT_CAPTURED : AuditAction.PAYMENT_STATUS_CHANGED,
          targetType: 'Payment',
          targetId: paymentId,
          metadata: { reference: payment.reference, from: payment.status, to: decision.to, source, gatewayPaymentId: gp?.id ?? null, review: decision.review ?? null },
        },
        tx,
      );

      let activated = false;
      if (decision.to === 'CAPTURED') {
        const r = await this.activate(tx, updated, now, outbox);
        activated = r.activated;
        updated = r.payment;
      } else if (decision.to === 'FAILED') {
        outbox.push(
          ...(await this.notifications.create(tx, [{ role: UserRole.PATIENT, id: payment.patientId }], {
            type: NotificationType.PAYMENT_FAILED,
            title: 'Payment not completed',
            body: STATUS_MESSAGES.FAILED,
            data: { paymentReference: payment.reference, consultationId: payment.consultationId },
          })),
        );
      }
      if (decision.review && decision.to !== 'CAPTURED') {
        await this.flagForReview(tx, updated, decision.review, outbox);
      }
      return { payment: updated, changed: true, activated };
    });

    this.notifications.publish(outbox);
    return result;
  }

  /** Map evidence to a target status, validating it against what we expect for this attempt. */
  private decide(
    payment: Payment,
    evidence: Evidence,
  ): { to: PaymentStatus | null; review?: string; note?: string } {
    if (evidence.kind === 'uncertain') return { to: 'UNDER_VERIFICATION', note: evidence.note };
    if (evidence.kind === 'expired') return { to: 'EXPIRED', note: evidence.note };

    const gp = evidence.payment;
    // Evidence for another order is never applied to this attempt.
    if (!payment.gatewayOrderId || gp.orderId !== payment.gatewayOrderId) {
      return { to: 'UNDER_VERIFICATION', review: 'ORDER_MISMATCH', note: `gateway order ${gp.orderId ?? 'none'}` };
    }
    // Money that does not match what we charged must never activate anything.
    if (gp.amountPaise !== payment.amountPaise || gp.currency !== payment.currency) {
      return {
        to: 'UNDER_VERIFICATION',
        review: 'AMOUNT_MISMATCH',
        note: `gateway ${gp.amountPaise} ${gp.currency} vs expected ${payment.amountPaise} ${payment.currency}`,
      };
    }
    switch (gp.status) {
      case 'CAPTURED':
        return { to: 'CAPTURED' };
      case 'AUTHORIZED':
        return { to: 'AUTHORIZED' };
      case 'FAILED':
        return { to: 'FAILED' };
      case 'REFUNDED':
        // Refunds are not issued by this system; one appearing at the gateway needs a human.
        return payment.status === 'CAPTURED'
          ? { to: null }
          : { to: 'UNDER_VERIFICATION', review: 'REFUNDED_AT_GATEWAY' };
      default:
        return { to: null }; // created / unknown: nothing decisive yet
    }
  }

  private async activate(
    tx: Prisma.TransactionClient,
    payment: Payment,
    now: Date,
    outbox: Notification[],
  ): Promise<{ payment: Payment; activated: boolean }> {
    const consultation = await tx.consultation.findUniqueOrThrow({
      where: { id: payment.consultationId },
      include: { doctor: true, ledgerEntry: true, familyMember: true },
    });

    let reason: string | null = null;
    if (consultation.status !== ConsultationStatus.NOT_ACTIVATED || consultation.ledgerEntry) reason = 'CONSULTATION_ALREADY_PAID';
    else if (consultation.doctor.deletedAt) reason = 'DOCTOR_ACCOUNT_DELETED';
    // A doctor paused between checkout and capture still gets the consultation: the patient has paid (BR-02).

    if (reason) {
      const flagged = await tx.payment.update({
        where: { id: payment.id },
        data: { requiresReview: true, reviewReason: reason },
      });
      await this.flagForReview(tx, flagged, reason, outbox);
      return { payment: flagged, activated: false };
    }

    // Activation goes through the central consultation state machine (same transaction, row already locked).
    const publicId = newConsultationPublicId();
    await this.lifecycle.transition(tx, consultation, ConsultationStatus.ACTIVE, { role: 'SYSTEM', id: null }, {
      reason: 'verified payment captured',
      data: { paymentReference: payment.reference },
      fields: { publicId, activatedAt: now },
    });

    await tx.ledgerEntry.create({
      data: {
        consultationId: consultation.id,
        paymentId: payment.id,
        consultationPublicId: publicId,
        doctorId: consultation.doctorId,
        patientId: consultation.patientId,
        amountPaise: payment.amountPaise,
        currency: payment.currency,
        gateway: payment.gateway,
        gatewayOrderId: payment.gatewayOrderId!,
        gatewayPaymentId: payment.gatewayPaymentId!,
        paidAt: payment.paidAt ?? now,
      },
    });
    await this.audit.record(
      {
        action: AuditAction.CONSULTATION_ACTIVATED,
        targetType: 'Consultation',
        targetId: consultation.id,
        metadata: { consultationId: publicId, paymentReference: payment.reference },
      },
      tx,
    );
    // NOT-03: the doctor is told in-app; the consultation appears directly as active (CON-03).
    outbox.push(
      ...(await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: consultation.doctorId }], {
        type: NotificationType.CONSULTATION_ACTIVATED,
        title: 'New paid consultation',
        body: `Consultation ${publicId} is active${consultation.familyMember ? ` (for ${consultation.familyMember.name})` : ''}.`,
        data: { consultationId: consultation.id, publicId },
      })),
    );
    return { payment, activated: true };
  }

  private async flagForReview(tx: Prisma.TransactionClient, payment: Payment, reason: string, outbox: Notification[]) {
    await this.audit.record(
      {
        action: AuditAction.PAYMENT_NEEDS_REVIEW,
        targetType: 'Payment',
        targetId: payment.id,
        metadata: { reference: payment.reference, reason, status: payment.status },
      },
      tx,
    );
    outbox.push(
      ...(await this.notifications.create(tx, await this.notifications.owners(tx), {
        type: NotificationType.PAYMENT_NEEDS_REVIEW,
        title: 'Payment needs review',
        body: `Payment ${payment.reference} (${payment.status}) needs a manual check: ${reason}.`,
        data: { paymentReference: payment.reference, reason },
      })),
    );
  }
}
