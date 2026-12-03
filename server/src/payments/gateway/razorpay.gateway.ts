import { Logger } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  GatewayOrder,
  GatewayPayment,
  GatewayPaymentStatus,
  GatewayRejectedError,
  GatewayUnavailableError,
  GatewayWebhookEvent,
  PaymentGateway,
} from './payment-gateway';

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  /** Previous webhook secret, accepted only during a rotation. */
  previousWebhookSecret?: string;
  timeoutMs: number;
  baseUrl?: string;
}

const STATUS_MAP: Record<string, GatewayPaymentStatus> = {
  created: 'CREATED',
  authorized: 'AUTHORIZED',
  captured: 'CAPTURED',
  failed: 'FAILED',
  refunded: 'REFUNDED',
};

// Razorpay ids are short alphanumeric tokens with a prefix; anything else is refused before reaching the network.
const PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/;
const ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/;
const HEX_SHA256 = /^[0-9a-f]{64}$/;

/**
 * Razorpay adapter (REST API, no SDK). Follows Razorpay's documented procedures:
 * - Checkout signature: HMAC-SHA256(order_id + "|" + razorpay_payment_id, key_secret), hex.
 * - Webhook signature: HMAC-SHA256(raw request body, webhook_secret), hex, header X-Razorpay-Signature;
 *   event id header x-razorpay-event-id for de-duplication.
 * - Orders: POST /v1/orders (amount in paise, receipt ≤ 40 chars, unique — Razorpay's idempotency key).
 */
export class RazorpayGateway implements PaymentGateway {
  readonly name = 'razorpay';
  private readonly logger = new Logger('RazorpayGateway');
  private readonly baseUrl: string;

  constructor(private readonly creds: RazorpayCredentials) {
    this.baseUrl = creds.baseUrl ?? 'https://api.razorpay.com/v1';
  }

  get publicKeyId(): string {
    return this.creds.keyId;
  }

  async createOrder(input: {
    amountPaise: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<GatewayOrder> {
    if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) throw new Error('Invalid amount');
    if (input.receipt.length > 40) throw new Error('Receipt too long');
    const body = await this.request<{ id: string; amount: number; currency: string }>('POST', '/orders', {
      amount: input.amountPaise,
      currency: input.currency,
      receipt: input.receipt,
      notes: input.notes,
    });
    if (!ORDER_ID.test(body.id) || body.amount !== input.amountPaise || body.currency !== input.currency) {
      throw new GatewayUnavailableError('Unexpected order response from Razorpay');
    }
    return { id: body.id, amountPaise: body.amount, currency: body.currency };
  }

  async fetchPayment(paymentId: string): Promise<GatewayPayment> {
    if (!PAYMENT_ID.test(paymentId)) throw new GatewayRejectedError('Invalid payment id', 400, 'INVALID_ID');
    return this.normalise(await this.request('GET', `/payments/${paymentId}`));
  }

  async fetchOrderPayments(orderId: string): Promise<GatewayPayment[]> {
    if (!ORDER_ID.test(orderId)) throw new GatewayRejectedError('Invalid order id', 400, 'INVALID_ID');
    const body = await this.request<{ items?: unknown[] }>('GET', `/orders/${orderId}/payments`);
    return (Array.isArray(body.items) ? body.items : []).map((p) => this.normalise(p));
  }

  async capturePayment(paymentId: string, amountPaise: number, currency: string): Promise<GatewayPayment> {
    if (!PAYMENT_ID.test(paymentId)) throw new GatewayRejectedError('Invalid payment id', 400, 'INVALID_ID');
    return this.normalise(await this.request('POST', `/payments/${paymentId}/capture`, { amount: amountPaise, currency }));
  }

  verifyCheckoutSignature(input: { orderId: string; paymentId: string; signature: string }): boolean {
    if (!ORDER_ID.test(input.orderId) || !PAYMENT_ID.test(input.paymentId)) return false;
    return this.hmacEquals(this.creds.keySecret, `${input.orderId}|${input.paymentId}`, input.signature);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) return false;
    if (this.hmacEquals(this.creds.webhookSecret, rawBody, signature)) return true;
    return !!this.creds.previousWebhookSecret && this.hmacEquals(this.creds.previousWebhookSecret, rawBody, signature);
  }

  parseWebhook(rawBody: Buffer, eventIdHeader: string | undefined): GatewayWebhookEvent | null {
    let body: { event?: unknown; payload?: { payment?: { entity?: unknown } } };
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return null;
    }
    if (typeof body?.event !== 'string') return null;
    // Razorpay sends a unique x-razorpay-event-id per event; fall back to a hash of the exact body.
    const eventId =
      typeof eventIdHeader === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(eventIdHeader)
        ? eventIdHeader
        : `sha256:${createHash('sha256').update(rawBody).digest('hex')}`;
    const entity = body.payload?.payment?.entity;
    return { eventId, eventType: body.event, payment: entity ? this.normalise(entity) : null };
  }

  // ------------------------------------------------------------------------------------------------------------

  private normalise(raw: unknown): GatewayPayment {
    const p = (raw ?? {}) as Record<string, unknown>;
    const rawStatus = typeof p.status === 'string' ? p.status : 'unknown';
    if (typeof p.id !== 'string' || !PAYMENT_ID.test(p.id)) throw new GatewayUnavailableError('Malformed payment entity');
    return {
      id: p.id,
      orderId: typeof p.order_id === 'string' ? p.order_id : null,
      status: STATUS_MAP[rawStatus] ?? 'UNKNOWN',
      rawStatus,
      amountPaise: typeof p.amount === 'number' && Number.isSafeInteger(p.amount) ? p.amount : -1,
      currency: typeof p.currency === 'string' ? p.currency : '',
      method: typeof p.method === 'string' ? p.method : null,
      errorCode: typeof p.error_code === 'string' ? p.error_code.slice(0, 100) : null,
      errorReason:
        typeof p.error_description === 'string'
          ? p.error_description.slice(0, 300)
          : typeof p.error_reason === 'string'
            ? p.error_reason.slice(0, 300)
            : null,
    };
  }

  /** Constant-time comparison of a hex HMAC-SHA256 signature. */
  private hmacEquals(secret: string, message: string | Buffer, signature: unknown): boolean {
    if (typeof signature !== 'string' || !HEX_SHA256.test(signature)) return false;
    const expected = createHmac('sha256', secret).update(message).digest();
    const given = Buffer.from(signature, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  protected async request<T = unknown>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.creds.keyId}:${this.creds.keySecret}`).toString('base64')}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.creds.timeoutMs),
      });
    } catch (err) {
      // Never log credentials or request bodies.
      this.logger.warn(`Razorpay ${method} ${path} failed: ${(err as Error).name}`);
      throw new GatewayUnavailableError(`Razorpay unreachable (${(err as Error).name})`);
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON error page */
    }
    if (res.status >= 500 || res.status === 429) {
      throw new GatewayUnavailableError(`Razorpay ${res.status}`);
    }
    if (!res.ok) {
      const err = (json as { error?: { code?: string; description?: string } } | null)?.error;
      throw new GatewayRejectedError(err?.description ?? `Razorpay ${res.status}`, res.status, err?.code ?? null);
    }
    return json as T;
  }
}
