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
