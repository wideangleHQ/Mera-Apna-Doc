/**
 * Provider-independent payment gateway contract. Payment business logic depends only on this file;
 * everything provider-specific (HTTP, signatures, status names, payload shapes) lives in an adapter.
 */

/** Normalised status of one gateway payment. Unknown provider statuses map to UNKNOWN (never to success). */
export type GatewayPaymentStatus = 'CREATED' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'REFUNDED' | 'UNKNOWN';

export interface GatewayPayment {
  id: string;
  orderId: string | null;
  status: GatewayPaymentStatus;
  /** The provider's own status string, kept for look-over (TR-14). */
  rawStatus: string;
  amountPaise: number;
  currency: string;
  method: string | null;
  errorCode: string | null;
  errorReason: string | null;
}

export interface GatewayOrder {
  id: string;
  amountPaise: number;
  currency: string;
}

/** A verified webhook, reduced to what payment processing needs (no card / contact / email data). */
export interface GatewayWebhookEvent {
  eventId: string;
  eventType: string;
  payment: GatewayPayment | null;
}

export interface PaymentGateway {
  readonly name: string;
  /** Public key the checkout widget needs. Safe to send to browsers. */
  readonly publicKeyId: string;

  createOrder(input: { amountPaise: number; currency: string; receipt: string; notes: Record<string, string> }): Promise<GatewayOrder>;
  fetchPayment(paymentId: string): Promise<GatewayPayment>;
  fetchOrderPayments(orderId: string): Promise<GatewayPayment[]>;
  capturePayment(paymentId: string, amountPaise: number, currency: string): Promise<GatewayPayment>;

  /** Checkout callback signature. `orderId` must be the order id stored on OUR server. Constant-time. */
  verifyCheckoutSignature(input: { orderId: string; paymentId: string; signature: string }): boolean;
  /** Webhook signature over the exact raw request body. Constant-time. */
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
  /** Parse an already-verified webhook body. Returns null for malformed bodies. */
  parseWebhook(rawBody: Buffer, eventIdHeader: string | undefined): GatewayWebhookEvent | null;
}

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/** Network failure, timeout or 5xx: the outcome is unknown and the call may be retried. */
export class GatewayUnavailableError extends Error {}

/** The provider rejected the request (4xx). */
export class GatewayRejectedError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly providerCode: string | null,
  ) {
    super(message);
  }
}
