import { PaymentStatus } from '@prisma/client';
import { createHmac } from 'node:crypto';
import { validateEnv } from '../config/env';
import { GatewayPayment, GatewayRejectedError, GatewayUnavailableError } from './gateway/payment-gateway';
import { RazorpayGateway } from './gateway/razorpay.gateway';
import { newConsultationPublicId } from './payment-settlement.service';
import { canTransition, decisiveGatewayPayment } from './payment-state';
import { newPaymentReference } from './payments.service';

const creds = { keyId: 'rzp_test_UNITKEY1', keySecret: 'unit_key_secret_xyz', webhookSecret: 'unit_webhook_secret_xyz', timeoutMs: 2000 };
const hmac = (secret: string, msg: string | Buffer) => createHmac('sha256', secret).update(msg).digest('hex');

describe('payment state machine', () => {
  const all = Object.values(PaymentStatus);

  it('CAPTURED is terminal — nothing can downgrade or "un-pay" it', () => {
    for (const to of all) expect(canTransition('CAPTURED', to)).toBe(false);
  });

  it.each([
    ['CREATED', 'CAPTURED', true],
    ['CREATED', 'EXPIRED', true],
    ['AUTHORIZED', 'CAPTURED', true],
    ['UNDER_VERIFICATION', 'CAPTURED', true],
    ['UNDER_VERIFICATION', 'FAILED', true],
    ['FAILED', 'CAPTURED', true], // documented: payment.failed then payment.captured (e.g. UPI retry)
    ['EXPIRED', 'CAPTURED', true], // late payment on an abandoned checkout
    ['FAILED', 'UNDER_VERIFICATION', false],
    ['FAILED', 'CREATED', false],
    ['AUTHORIZED', 'CREATED', false],
    ['EXPIRED', 'FAILED', false],
  ] as const)('%s → %s allowed: %p', (from, to, ok) => expect(canTransition(from, to)).toBe(ok));

  const gp = (status: GatewayPayment['status'], id: string): GatewayPayment => ({
    id, orderId: 'order_X1', status, rawStatus: status.toLowerCase(), amountPaise: 10100, currency: 'INR', method: null, errorCode: null, errorReason: null,
  });

  it('picks the decisive payment of an order: captured > authorized > pending > failed', () => {
    expect(decisiveGatewayPayment([])).toBeNull();
    expect(decisiveGatewayPayment([gp('FAILED', 'pay_A1'), gp('CAPTURED', 'pay_B1'), gp('AUTHORIZED', 'pay_C1')])!.id).toBe('pay_B1');
    expect(decisiveGatewayPayment([gp('FAILED', 'pay_A1'), gp('AUTHORIZED', 'pay_C1')])!.id).toBe('pay_C1');
    expect(decisiveGatewayPayment([gp('FAILED', 'pay_A1')])!.status).toBe('FAILED');
  });
});

describe('RazorpayGateway — signatures (Razorpay documented procedure)', () => {
  const rp = new RazorpayGateway(creds);
  const orderId = 'order_ABC123def456';
  const paymentId = 'pay_XYZ789ghi012';

  it('accepts HMAC-SHA256(order_id|payment_id, key_secret) and nothing else', () => {
    const good = hmac(creds.keySecret, `${orderId}|${paymentId}`);
    expect(rp.verifyCheckoutSignature({ orderId, paymentId, signature: good })).toBe(true);
    // Bound to the order: the same signature does not validate another order or payment.
    expect(rp.verifyCheckoutSignature({ orderId: 'order_OTHER123456', paymentId, signature: good })).toBe(false);
    expect(rp.verifyCheckoutSignature({ orderId, paymentId: 'pay_OTHER1234567', signature: good })).toBe(false);
    // Wrong secret (e.g. the webhook secret), tampering, junk.
    expect(rp.verifyCheckoutSignature({ orderId, paymentId, signature: hmac(creds.webhookSecret, `${orderId}|${paymentId}`) })).toBe(false);
    expect(rp.verifyCheckoutSignature({ orderId, paymentId, signature: good.replace(/.$/, (c) => (c === '0' ? '1' : '0')) })).toBe(false);
    for (const junk of ['', 'abc', good.toUpperCase(), good + '00', good.slice(0, 62), 'z'.repeat(64)]) {
      expect(rp.verifyCheckoutSignature({ orderId, paymentId, signature: junk })).toBe(false);
    }
    // Malformed ids never verify.
    expect(rp.verifyCheckoutSignature({ orderId: 'bad', paymentId, signature: hmac(creds.keySecret, `bad|${paymentId}`) })).toBe(false);
  });

  it('webhooks: HMAC-SHA256 over the exact raw body with the webhook secret', () => {
    const body = Buffer.from('{"event":"payment.captured","payload":{}}');
    const sig = hmac(creds.webhookSecret, body);
    expect(rp.verifyWebhookSignature(body, sig)).toBe(true);
    // Re-serialising the body changes the bytes → must fail.
    expect(rp.verifyWebhookSignature(Buffer.from(JSON.stringify(JSON.parse(body.toString()), null, 1)), sig)).toBe(false);
    expect(rp.verifyWebhookSignature(body, hmac(creds.keySecret, body))).toBe(false); // key secret is not the webhook secret
    expect(rp.verifyWebhookSignature(Buffer.alloc(0), hmac(creds.webhookSecret, ''))).toBe(false);
  });

  it('accepts the previous webhook secret only when configured (rotation)', () => {
    const body = Buffer.from('{"event":"payment.failed"}');
    const old = hmac('old_webhook_secret_1', body);
    expect(rp.verifyWebhookSignature(body, old)).toBe(false);
    expect(new RazorpayGateway({ ...creds, previousWebhookSecret: 'old_webhook_secret_1' }).verifyWebhookSignature(body, old)).toBe(true);
  });

  it('parses webhooks into minimal data, using the event-id header for de-duplication', () => {
    const body = Buffer.from(JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_AAA111bbb222', order_id: 'order_CCC333ddd444', status: 'captured', amount: 10100, currency: 'INR', method: 'upi', email: 'x@y.z', contact: '+919999999999', card: { last4: '1111' } } } },
    }));
    const ev = rp.parseWebhook(body, 'evt_HeaderId123')!;
    expect(ev.eventId).toBe('evt_HeaderId123');
    expect(ev.payment).toEqual({
      id: 'pay_AAA111bbb222', orderId: 'order_CCC333ddd444', status: 'CAPTURED', rawStatus: 'captured',
      amountPaise: 10100, currency: 'INR', method: 'upi', errorCode: null, errorReason: null,
    });
    expect(JSON.stringify(ev)).not.toMatch(/email|contact|last4|9999999999/);
    expect(rp.parseWebhook(body, undefined)!.eventId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(rp.parseWebhook(Buffer.from('not json'), 'x')).toBeNull();
  });
});

describe('RazorpayGateway — HTTP (mocked fetch)', () => {
  const realFetch = global.fetch;
  afterEach(() => (global.fetch = realFetch));
  const respond = (status: number, body: unknown) =>
    (global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }))) as jest.Mock;

  it('creates orders with Basic auth, integer paise and our receipt', async () => {
    const f = respond(200, { id: 'order_NEW123abc456', amount: 10100, currency: 'INR' });
    const rp = new RazorpayGateway(creds);
    await expect(rp.createOrder({ amountPaise: 10100, currency: 'INR', receipt: 'mp_ref', notes: { a: 'b' } })).resolves.toEqual({
      id: 'order_NEW123abc456', amountPaise: 10100, currency: 'INR',
    });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://api.razorpay.com/v1/orders');
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`);
    expect(JSON.parse(init.body)).toEqual({ amount: 10100, currency: 'INR', receipt: 'mp_ref', notes: { a: 'b' } });
  });

  it('rejects an order response that does not match what was requested', async () => {
    respond(200, { id: 'order_NEW123abc456', amount: 1, currency: 'INR' });
    await expect(new RazorpayGateway(creds).createOrder({ amountPaise: 10100, currency: 'INR', receipt: 'r', notes: {} })).rejects.toBeInstanceOf(GatewayUnavailableError);
  });

  it('maps 5xx/429/network/timeouts to "unavailable" and 4xx to "rejected"', async () => {
    const rp = new RazorpayGateway(creds);
    respond(502, {});
    await expect(rp.fetchPayment('pay_AAA111bbb222')).rejects.toBeInstanceOf(GatewayUnavailableError);
    respond(429, {});
    await expect(rp.fetchPayment('pay_AAA111bbb222')).rejects.toBeInstanceOf(GatewayUnavailableError);
    respond(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'already captured' } });
    await expect(rp.capturePayment('pay_AAA111bbb222', 10100, 'INR')).rejects.toMatchObject({ httpStatus: 400, providerCode: 'BAD_REQUEST_ERROR' });
    global.fetch = jest.fn().mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    await expect(rp.fetchOrderPayments('order_CCC333ddd444')).rejects.toBeInstanceOf(GatewayUnavailableError);
  });

  it('refuses malformed ids before touching the network (no path injection)', async () => {
    const f = respond(200, {});
    const rp = new RazorpayGateway(creds);
    await expect(rp.fetchPayment('../orders')).rejects.toBeInstanceOf(GatewayRejectedError);
    await expect(rp.fetchOrderPayments('order_x/../../y')).rejects.toBeInstanceOf(GatewayRejectedError);
    expect(f).not.toHaveBeenCalled();
  });

  it('maps unknown provider statuses to UNKNOWN, never to success', async () => {
    respond(200, { id: 'pay_AAA111bbb222', order_id: 'order_C1abcdef', status: 'pending', amount: 10100, currency: 'INR' });
    expect((await new RazorpayGateway(creds).fetchPayment('pay_AAA111bbb222')).status).toBe('UNKNOWN');
  });
});

describe('identifiers', () => {
  it('payment references are unguessable and fit the gateway receipt limit', () => {
    const refs = new Set(Array.from({ length: 1000 }, newPaymentReference));
    expect(refs.size).toBe(1000);
    for (const r of refs) expect(r).toMatch(/^mp_[A-Za-z0-9_-]{20}$/);
  });
  it('consultation IDs look like MAD-XXXXX-XXXXX', () => {
    expect(newConsultationPublicId()).toMatch(/^MAD-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  });
});

describe('payment configuration', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_ACCESS_SECRET: 'x'.repeat(40),
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIR: './storage',
    PATIENT_APP_URL: 'https://app.example.com',
  };
  const keys = { RAZORPAY_KEY_ID: 'rzp_test_ABC123', RAZORPAY_KEY_SECRET: 'secret_one_123', RAZORPAY_WEBHOOK_SECRET: 'secret_two_456' };

  it('defaults the fee to 10100 paise and allows running without keys in development', () => {
    const env = validateEnv(base);
    expect(env.CONSULTATION_FEE_PAISE).toBe(10100);
    expect(env.RAZORPAY_KEY_ID).toBeUndefined();
  });
  it.each([
    ['partial credentials', { RAZORPAY_KEY_ID: 'rzp_test_ABC123' }, /must be set together/],
    ['a malformed key id', { ...keys, RAZORPAY_KEY_ID: 'pk_live_123' }, /RAZORPAY_KEY_ID/],
    ['the same secret for API and webhooks', { ...keys, RAZORPAY_WEBHOOK_SECRET: keys.RAZORPAY_KEY_SECRET }, /must differ/],
    ['test keys in production', { ...keys, NODE_ENV: 'production' }, /production must use live keys/],
    ['no keys in production', { NODE_ENV: 'production' }, /required in production/],
    ['a fractional fee', { CONSULTATION_FEE_PAISE: '101.5' }, /CONSULTATION_FEE_PAISE/],
  ])('refuses %s', (_n, override, message) => {
    expect(() => validateEnv({ ...base, ...override })).toThrow(message);
  });
});
