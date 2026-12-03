import { createHmac, randomBytes } from 'node:crypto';
import { GatewayRejectedError, GatewayUnavailableError } from '../../src/payments/gateway/payment-gateway';
import { RazorpayGateway } from '../../src/payments/gateway/razorpay.gateway';

const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET!;
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET!;

export const rid = (prefix: string) => `${prefix}_${randomBytes(9).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 14)}`;
export const sign = (secret: string, msg: string) => createHmac('sha256', secret).update(msg).digest('hex');

type RzpPayment = { id: string; entity: 'payment'; order_id: string; amount: number; currency: string; status: string; method: string; captured: boolean; error_code?: string; error_description?: string };

/**
 * Simulated Razorpay: the REAL adapter (signatures, parsing, validation) with only the HTTP layer replaced by an
 * in-memory implementation of the documented endpoints.
 */
export class SimulatedRazorpay extends RazorpayGateway {
  orders = new Map<string, { id: string; amount: number; currency: string; receipt: string }>();
  payments = new Map<string, RzpPayment>();
  ordersCreated = 0;
  down = false;
  autoCapture = true;

  constructor() {
    super({ keyId: process.env.RAZORPAY_KEY_ID!, keySecret: KEY_SECRET, webhookSecret: WEBHOOK_SECRET, timeoutMs: 1000 });
  }

  /** What the customer does in the checkout widget. Returns the payment id. */
  pay(orderId: string, outcome: 'captured' | 'authorized' | 'failed', amount?: number): string {
    const order = this.orders.get(orderId)!;
    const id = rid('pay');
    this.payments.set(id, {
      id, entity: 'payment', order_id: orderId, amount: amount ?? order.amount, currency: order.currency, method: 'upi',
      status: outcome === 'captured' && !this.autoCapture ? 'authorized' : outcome,
      captured: outcome === 'captured' && this.autoCapture,
      ...(outcome === 'failed' ? { error_code: 'BAD_REQUEST_ERROR', error_description: 'Payment declined by bank' } : {}),
    });
    return id;
  }

  protected override async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    if (this.down) throw new GatewayUnavailableError('simulated outage');
    let m: RegExpMatchArray | null;
    if (method === 'POST' && path === '/orders') {
      const b = body as { amount: number; currency: string; receipt: string };
      if ([...this.orders.values()].some((o) => o.receipt === b.receipt)) throw new Error('Duplicate request (receipt)');
      const order = { id: rid('order'), amount: b.amount, currency: b.currency, receipt: b.receipt };
      this.orders.set(order.id, order);
      this.ordersCreated++;
      return { ...order, status: 'created' } as T;
    }
    if (method === 'GET' && (m = path.match(/^\/payments\/(pay_\w+)$/))) {
      const p = this.payments.get(m[1]);
      if (!p) throw Object.assign(new Error('not found'), {});
      return { ...p } as T;
    }
    if (method === 'GET' && (m = path.match(/^\/orders\/(order_\w+)\/payments$/))) {
      return { entity: 'collection', items: [...this.payments.values()].filter((p) => p.order_id === m![1]) } as T;
    }
    if (method === 'POST' && (m = path.match(/^\/payments\/(pay_\w+)\/capture$/))) {
      const p = this.payments.get(m[1])!;
      if (p.status !== 'authorized') {
        throw new GatewayRejectedError('Only authorized payments can be captured', 400, 'BAD_REQUEST_ERROR');
      }
      p.status = 'captured';
      p.captured = true;
      return { ...p } as T;
    }
    throw new Error(`Unhandled simulated call ${method} ${path}`);
  }
}

