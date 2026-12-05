import { PaymentStatus } from '@prisma/client';
import type { GatewayPayment } from './gateway/payment-gateway';

/**
 * Allowed payment status transitions. Anything not listed is refused — in particular CAPTURED is terminal, so an
 * outdated "failed" webhook can never downgrade a captured payment, and nothing can "un-pay" a consultation.
 *
 * FAILED → CAPTURED and EXPIRED → CAPTURED are allowed because the gateway can legitimately settle the same order
 * later (Razorpay documents payment.failed followed by payment.captured, e.g. UPI retries; or a late payment on an
 * abandoned checkout). They only ever happen on gateway evidence, never on client input.
 */
const TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  CREATED: ['AUTHORIZED', 'CAPTURED', 'FAILED', 'UNDER_VERIFICATION', 'EXPIRED'],
  AUTHORIZED: ['CAPTURED', 'FAILED', 'UNDER_VERIFICATION'],
  UNDER_VERIFICATION: ['AUTHORIZED', 'CAPTURED', 'FAILED'],
  FAILED: ['AUTHORIZED', 'CAPTURED'],
  EXPIRED: ['AUTHORIZED', 'CAPTURED'],
  CAPTURED: [],
};

export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** States in which money may still arrive and the attempt must not be duplicated. */
export const OPEN_STATES: readonly PaymentStatus[] = ['CREATED', 'AUTHORIZED', 'UNDER_VERIFICATION'];

/**
 * Pick the most decisive gateway payment for an order (an order can have several payment attempts):
 * captured > authorized > still pending > failed. Returns null when the order has no payments yet.
 */
export function decisiveGatewayPayment(items: GatewayPayment[]): GatewayPayment | null {
  const rank: Record<GatewayPayment['status'], number> = {
    CAPTURED: 5,
    REFUNDED: 4,
    AUTHORIZED: 3,
    CREATED: 2,
    UNKNOWN: 2,
    FAILED: 1,
  };
  return items.reduce<GatewayPayment | null>((best, p) => (!best || rank[p.status] > rank[best.status] ? p : best), null);
}

/** Patient-facing explanation for each state (wording pending client review). */
export const STATUS_MESSAGES: Record<PaymentStatus, string> = {
  CREATED: 'Waiting for payment.',
  AUTHORIZED: 'Payment received by the bank — confirming.',
  CAPTURED: 'Payment successful. Your consultation is active.',
  FAILED:
    'Payment was not completed, so the consultation has not started. You can try again. ' +
    'If money was debited, it will be checked — please do not pay twice.',
  UNDER_VERIFICATION:
    'We are confirming your payment with the bank. This can take a few minutes — please do not pay again.',
  EXPIRED: 'This payment attempt has expired. Start a new payment to continue.',
};

/** What a source of truth says about one payment attempt (patient consultation payment or doctor billing payment). */
export type Evidence =
  | { kind: 'gateway'; payment: GatewayPayment }
  | { kind: 'uncertain'; note: string } // e.g. gateway unreachable after a valid checkout signature
  | { kind: 'expired'; note: string }; // abandoned before any gateway payment existed

export interface SettlementDecision {
  to: PaymentStatus | null;
  review?: string;
  note?: string;
}

/**
 * Map evidence to a target status, validating it against what we expect for this attempt. Shared by consultation
 * and doctor-billing settlement so both apply exactly the same order / amount / currency checks.
 */
export function decideSettlement(
  expected: { status: PaymentStatus; gatewayOrderId: string | null; amountPaise: number; currency: string },
  evidence: Evidence,
): SettlementDecision {
  if (evidence.kind === 'uncertain') return { to: 'UNDER_VERIFICATION', note: evidence.note };
  if (evidence.kind === 'expired') return { to: 'EXPIRED', note: evidence.note };

  const gp = evidence.payment;
  // Evidence for another order is never applied to this attempt.
  if (!expected.gatewayOrderId || gp.orderId !== expected.gatewayOrderId) {
    return { to: 'UNDER_VERIFICATION', review: 'ORDER_MISMATCH', note: `gateway order ${gp.orderId ?? 'none'}` };
  }
  // Money that does not match what we charged must never activate anything.
  if (gp.amountPaise !== expected.amountPaise || gp.currency !== expected.currency) {
    return {
      to: 'UNDER_VERIFICATION',
      review: 'AMOUNT_MISMATCH',
      note: `gateway ${gp.amountPaise} ${gp.currency} vs expected ${expected.amountPaise} ${expected.currency}`,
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
      return expected.status === 'CAPTURED' ? { to: null } : { to: 'UNDER_VERIFICATION', review: 'REFUNDED_AT_GATEWAY' };
    default:
      return { to: null }; // created / unknown: nothing decisive yet
  }
}
