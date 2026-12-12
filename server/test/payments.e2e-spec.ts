import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PasswordService } from '../src/auth/password.service';
import { PAYMENT_GATEWAY } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { makePdf } from './fixtures/pdf';
import { SimulatedRazorpay, rid, sign } from './fixtures/simulated-razorpay';

const api = '/api/v1';
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET!;
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET!;
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
let n = 0;
const nextMobile = () => `7${block}${String(++n).padStart(4, '0')}`;

describe('Payments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const rzp = new SimulatedRazorpay();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let staffToken: string;
  let ownerId: string;

  /** A doctor, an invited + signed-in patient, and an unpaid consultation. */
  const setup = async () => {
    const mobile = nextMobile();
    const doc = await http().post(`${api}/auth/doctor/register`).send({
      name: 'Pay Doctor', department: 'General Medicine', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: 'pd@example.com',
      registrationNumber: `PAY-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    const doctorToken = doc.body.tokens.accessToken;
    const inv = (await http().post(`${api}/doctors/me/invitations`).set(auth(doctorToken)).send({ patientName: 'Pay Patient', mobile }).expect(201)).body;
    const login = await http().post(`${api}/auth/patient/login`).send({ invitationCode: inv.code, passcode: inv.passcode, mobile }).expect(200);
    const token = login.body.tokens.accessToken;
    const c = await http().post(`${api}/patients/me/consultations`).set(auth(token)).send({ invitationCode: inv.code }).expect(201);
    // Payment comes after onboarding; these tests start from a completed one.
    await prisma.consultation.update({ where: { id: c.body.id }, data: { termsAcceptedAt: new Date() } });
    return { token, doctorToken: doctorToken as string, patientId: login.body.patient.id as string, consultationId: c.body.id as string, doctorId: doc.body.doctor.id as string, invitationCode: inv.code as string };
  };
  const checkout = (token: string, consultationId: string) =>
    http().post(`${api}/payments/consultations/${consultationId}/checkout`).set(auth(token));
  const verify = (token: string, ref: string, orderId: string, paymentId: string, signature = sign(KEY_SECRET, `${orderId}|${paymentId}`)) =>
    http().post(`${api}/payments/${ref}/verify`).set(auth(token)).send({ gatewayOrderId: orderId, gatewayPaymentId: paymentId, signature });
  const webhook = (event: string, paymentId: string, opts: { eventId?: string; secret?: string; mutate?: (b: string) => string } = {}) => {
    const p = rzp.payments.get(paymentId)!;
    const body = JSON.stringify({ entity: 'event', account_id: 'acc_test', event, contains: ['payment'], payload: { payment: { entity: p } }, created_at: Math.floor(Date.now() / 1000) });
    const sent = opts.mutate ? opts.mutate(body) : body;
    return http()
      .post(`${api}/payments/webhooks/razorpay`)
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', sign(opts.secret ?? WEBHOOK_SECRET, body))
      .set('x-razorpay-event-id', opts.eventId ?? rid('evt'))
      .send(sent);
  };
  const consultation = (id: string) => prisma.consultation.findUniqueOrThrow({ where: { id }, include: { ledgerEntry: true } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PAYMENT_GATEWAY).useValue(rzp).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const staff = await prisma.staffUser.create({
      data: { role: 'ADMIN', name: 'Pay Owner', email: `pay-owner-${run}@test.local`, passwordHash: await new PasswordService().hash('Staff-Passw0rd-123') },
    });
    ownerId = staff.id;
    staffToken = (await http().post(`${api}/auth/staff/login`).send({ email: staff.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
  });
  afterEach(() => {
    rzp.down = false;
    rzp.autoCapture = true;
    jest.restoreAllMocks();
  });
  afterAll(async () => app.close());

  // ===================================================================================================== initiate
  describe('starting a payment', () => {
    it('creates a ₹101 order server-side and returns only public checkout data', async () => {
      const s = await setup();
      const res = await checkout(s.token, s.consultationId).expect(201);
      expect(res.body).toMatchObject({
        gateway: 'razorpay',
        keyId: process.env.RAZORPAY_KEY_ID,
        amountPaise: 10100,
        currency: 'INR',
        consultationId: s.consultationId,
        description: 'Consultation with Dr. Pay Doctor',
        reused: false,
      });
      expect(res.body.paymentReference).toMatch(/^mp_[A-Za-z0-9_-]{20}$/);
      expect(rzp.orders.get(res.body.orderId)).toMatchObject({ amount: 10100, currency: 'INR', receipt: res.body.paymentReference });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(KEY_SECRET);
      expect(text).not.toContain(WEBHOOK_SECRET);
    });

    it('ignores any amount a client tries to send (request rejected)', async () => {
      const s = await setup();
      await http().post(`${api}/payments/consultations/${s.consultationId}/checkout`).set(auth(s.token)).send({ amountPaise: 1 }).expect(201)
        .expect((r) => expect(r.body.amountPaise).toBe(10100));
    });

    it('concurrent "Pay" taps create exactly one gateway order', async () => {
      const s = await setup();
      const before = rzp.ordersCreated;
      const results = await Promise.all([0, 1, 2, 3, 4].map(() => checkout(s.token, s.consultationId)));
      const ok = results.filter((r) => r.status === 201);
      expect(new Set(ok.map((r) => r.body.orderId)).size).toBe(1);
      results.filter((r) => r.status !== 201).forEach((r) => expect(r.body.code).toBe('PAYMENT_IN_PROGRESS'));
      expect(rzp.ordersCreated - before).toBe(1);
      const again = await checkout(s.token, s.consultationId).expect(201);
      expect(again.body).toMatchObject({ reused: true, orderId: ok[0].body.orderId });
    });

    it('only the owner can pay: other patients get 404, doctors and anonymous users are refused', async () => {
      const a = await setup();
      const b = await setup();
      const res = await checkout(b.token, a.consultationId).expect(404);
      expect(res.body.code).toBe('CONSULTATION_NOT_FOUND');
      await http().post(`${api}/payments/consultations/${a.consultationId}/checkout`).expect(401);
      await checkout(a.doctorToken, a.consultationId).expect(403); // doctors cannot pay on a patient's behalf
      await checkout(staffToken, a.consultationId).expect(403);
      expect(await prisma.payment.count({ where: { consultationId: a.consultationId } })).toBe(0);
    });

    it('a paused doctor cannot be paid', async () => {
      const s = await setup();
      await prisma.doctor.update({ where: { id: s.doctorId }, data: { serviceStatus: 'HARD_PAUSED' } });
      const res = await checkout(s.token, s.consultationId).expect(409);
      expect(res.body).toMatchObject({ code: 'DOCTOR_UNAVAILABLE', message: 'Currently Unavailable' });
    });

    it('gateway down while creating the order → 503, attempt closed, retry works later', async () => {
      const s = await setup();
      rzp.down = true;
      const res = await checkout(s.token, s.consultationId).expect(503);
      expect(res.body.code).toBe('PAYMENT_GATEWAY_UNAVAILABLE');
      rzp.down = false;
      await checkout(s.token, s.consultationId).expect(201);
      const attempts = await prisma.payment.findMany({ where: { consultationId: s.consultationId } });
      expect(attempts.map((p) => p.status).sort()).toEqual(['CREATED', 'FAILED']);
    });
  });

  // ======================================================================================================= verify
  describe('verifying the checkout result', () => {
    it('valid signature + captured at Razorpay → consultation activated once, ledger written, doctor notified', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId).expect(201)).body;
      const payId = rzp.pay(co.orderId, 'captured');

      const res = await verify(s.token, co.paymentReference, co.orderId, payId).expect(200);
      expect(res.body).toMatchObject({ status: 'CAPTURED', amountPaise: 10100, consultation: { status: 'ACTIVE' } });
      expect(res.body.consultation.consultationId).toMatch(/^MAD-[A-Z2-9]{5}-[A-Z2-9]{5}$/);

      const c = await consultation(s.consultationId);
      expect(c).toMatchObject({ status: 'ACTIVE', publicId: res.body.consultation.consultationId });
      expect(c.ledgerEntry).toMatchObject({ amountPaise: 10100, gatewayPaymentId: payId, gatewayOrderId: co.orderId });
      expect(await prisma.notification.count({ where: { recipientId: s.doctorId, type: 'CONSULTATION_ACTIVATED' } })).toBe(1);

      // Patient sees it in their history.
      const h = await http().get(`${api}/patients/me/consultations/${s.consultationId}`).set(auth(s.token)).expect(200);
      expect(h.body).toMatchObject({ status: 'ACTIVE', consultationId: c.publicId });

      // Repeating the verification changes nothing.
      await verify(s.token, co.paymentReference, co.orderId, payId).expect(200);
      expect(await prisma.ledgerEntry.count({ where: { consultationId: s.consultationId } })).toBe(1);
      await checkout(s.token, s.consultationId).expect(409).expect((r) => expect(r.body.code).toBe('CONSULTATION_ALREADY_PAID'));
    });

    it('a forged or mismatched signature never activates anything', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      const forged = await verify(s.token, co.paymentReference, co.orderId, payId, sign('guessed-secret', `${co.orderId}|${payId}`)).expect(400);
      expect(forged.body.code).toBe('PAYMENT_SIGNATURE_INVALID');
      // A genuine signature from ANOTHER order cannot be replayed onto this one.
      const other = await setup();
      const co2 = (await checkout(other.token, other.consultationId)).body;
      const pay2 = rzp.pay(co2.orderId, 'captured');
      await verify(s.token, co.paymentReference, co2.orderId, pay2).expect(400);
      expect((await consultation(s.consultationId)).status).toBe('NOT_ACTIVATED');
      expect(await prisma.auditLog.count({ where: { action: 'PAYMENT_SIGNATURE_INVALID', actorId: s.patientId } })).toBe(2);
    });

    it('the browser claims success but Razorpay says failed → FAILED, not activated, patient told', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'failed');
      const res = await verify(s.token, co.paymentReference, co.orderId, payId).expect(200);
      expect(res.body).toMatchObject({ status: 'FAILED', failureReason: 'Payment declined by bank', consultation: { status: 'NOT_ACTIVATED' } });
      expect(await prisma.notification.count({ where: { recipientId: s.patientId, type: 'PAYMENT_FAILED' } })).toBe(1);
      // Safe retry: a new attempt is allowed and the failed one stays in history.
      const retry = await checkout(s.token, s.consultationId).expect(201);
      expect(retry.body.paymentReference).not.toBe(co.paymentReference);
    });

    it('an authorised (not yet captured) payment is captured by the server', async () => {
      const s = await setup();
      rzp.autoCapture = false;
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured'); // → authorized, because auto-capture is off
      expect(rzp.payments.get(payId)!.status).toBe('authorized');
      await verify(s.token, co.paymentReference, co.orderId, payId).expect(200).expect((r) => expect(r.body.status).toBe('CAPTURED'));
      expect(rzp.payments.get(payId)!.status).toBe('captured');
    });

    it('an amount that differs at the gateway is never accepted (UNDER_VERIFICATION + review)', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured', 100); // ₹1 instead of ₹101
      const res = await verify(s.token, co.paymentReference, co.orderId, payId).expect(200);
      expect(res.body).toMatchObject({ status: 'UNDER_VERIFICATION', consultation: { status: 'NOT_ACTIVATED' } });
      const p = await prisma.payment.findUniqueOrThrow({ where: { reference: co.paymentReference } });
      expect(p).toMatchObject({ requiresReview: true, reviewReason: 'AMOUNT_MISMATCH' });
    });

    it('Razorpay unreachable after a valid checkout → UNDER_VERIFICATION; the status check later settles it', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      rzp.down = true;
      const res = await verify(s.token, co.paymentReference, co.orderId, payId).expect(200);
      expect(res.body).toMatchObject({ status: 'UNDER_VERIFICATION', consultation: { status: 'NOT_ACTIVATED' } });
      // No second payment while this one is being confirmed.
      rzp.down = false;
      await prisma.payment.update({ where: { reference: co.paymentReference }, data: { lastCheckedAt: new Date(Date.now() - 60_000) } });
      const st = await http().get(`${api}/payments/${co.paymentReference}`).set(auth(s.token)).expect(200);
      expect(st.body).toMatchObject({ status: 'CAPTURED', consultation: { status: 'ACTIVE' } });
    });

    it('another patient cannot see or verify my payment', async () => {
      const a = await setup();
      const b = await setup();
      const co = (await checkout(a.token, a.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      await http().get(`${api}/payments/${co.paymentReference}`).set(auth(b.token)).expect(404);
      await verify(b.token, co.paymentReference, co.orderId, payId).expect(404);
      await http().get(`${api}/payments/mp_not-a-real-reference00`).set(auth(a.token)).expect(404);
      await http().get(`${api}/payments/consultations/${a.consultationId}`).set(auth(b.token)).expect(404);
    });
  });

  // ===================================================================================================== webhooks
  describe('webhooks', () => {
    it('payment.captured activates the consultation even if the browser never came back', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      await webhook('payment.captured', payId).expect(200).expect((r) => expect(r.body.status).toBe('processed'));
      expect((await consultation(s.consultationId)).status).toBe('ACTIVE');
    });

    it('rejects bad signatures, tampered bodies and the wrong secret — and stores nothing', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      const before = await prisma.webhookEvent.count();
      await webhook('payment.captured', payId, { secret: KEY_SECRET }).expect(400);
      await webhook('payment.captured', payId, { mutate: (b) => b.replace('10100', '10101') }).expect(400);
      await http().post(`${api}/payments/webhooks/razorpay`).set('Content-Type', 'application/json').send('{"event":"payment.captured"}').expect(400);
      expect(await prisma.webhookEvent.count()).toBe(before);
      expect((await consultation(s.consultationId)).status).toBe('NOT_ACTIVATED');
    });

    it('duplicate and concurrent deliveries are processed once (one activation, one ledger entry)', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      const eventId = rid('evt');
      const results = await Promise.all([0, 1, 2, 3].map(() => webhook('payment.captured', payId, { eventId })));
      results.forEach((r) => expect(r.status).toBe(200));
      await webhook('payment.captured', payId, { eventId }).expect(200).expect((r) => expect(r.body.status).toBe('duplicate'));
      expect(await prisma.webhookEvent.count({ where: { eventId } })).toBe(1);
      expect(await prisma.ledgerEntry.count({ where: { consultationId: s.consultationId } })).toBe(1);
    });

    it('webhook and checkout verification racing → exactly one activation', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      const [a, b, c] = await Promise.all([
        webhook('payment.captured', payId),
        verify(s.token, co.paymentReference, co.orderId, payId),
        webhook('order.paid', payId),
      ]);
      [a, b, c].forEach((r) => expect(r.status).toBe(200));
      expect(await prisma.ledgerEntry.count({ where: { consultationId: s.consultationId } })).toBe(1);
      expect(await prisma.notification.count({ where: { recipientId: s.doctorId, type: 'CONSULTATION_ACTIVATED' } })).toBe(1);
    });

    it('an outdated payment.failed can never downgrade a captured payment', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const failedId = rzp.pay(co.orderId, 'failed'); // first try fails (e.g. UPI)
      const okId = rzp.pay(co.orderId, 'captured'); // retry on the same order succeeds
      await webhook('payment.captured', okId).expect(200);
      await webhook('payment.failed', failedId).expect(200); // arrives late
      const p = await prisma.payment.findUniqueOrThrow({ where: { reference: co.paymentReference } });
      expect(p).toMatchObject({ status: 'CAPTURED', gatewayPaymentId: okId });
      expect((await consultation(s.consultationId)).status).toBe('ACTIVE');
    });

    it('failed then captured on the same order (documented UPI case) ends CAPTURED', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      await webhook('payment.failed', rzp.pay(co.orderId, 'failed')).expect(200);
      expect((await prisma.payment.findUniqueOrThrow({ where: { reference: co.paymentReference } })).status).toBe('FAILED');
      await webhook('payment.captured', rzp.pay(co.orderId, 'captured')).expect(200);
      expect((await prisma.payment.findUniqueOrThrow({ where: { reference: co.paymentReference } })).status).toBe('CAPTURED');
      const history = await prisma.paymentEvent.findMany({ where: { payment: { reference: co.paymentReference } }, orderBy: { id: 'asc' } });
      expect(history.map((e) => e.toStatus)).toEqual(['CREATED', 'FAILED', 'CAPTURED']);
    });

    it('a processing failure returns 500 (so Razorpay retries) and the retry succeeds', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      const eventId = rid('evt');
      jest.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('simulated database failure'));
      await webhook('payment.captured', payId, { eventId }).expect(500);
      expect((await prisma.webhookEvent.findFirstOrThrow({ where: { eventId } })).status).toBe('FAILED');
      await webhook('payment.captured', payId, { eventId }).expect(200);
      expect((await prisma.webhookEvent.findFirstOrThrow({ where: { eventId } })).status).toBe('PROCESSED');
      expect((await consultation(s.consultationId)).status).toBe('ACTIVE');
    });

    it('stores only minimal webhook data (no contact, email or card details)', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      Object.assign(rzp.payments.get(payId)!, { email: 'p@example.com', contact: '+919812345678', card: { last4: '4242' } });
      const eventId = rid('evt');
      await webhook('payment.captured', payId, { eventId }).expect(200);
      const stored = JSON.stringify((await prisma.webhookEvent.findFirstOrThrow({ where: { eventId } })).payload);
      expect(stored).not.toMatch(/example\.com|9812345678|4242/);
    });

    it('records received_at in UTC whatever the database session time zone (stuck-event recovery compares with app time)', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      const eventId = rid('evt');
      await webhook('payment.captured', payId, { eventId }).expect(200);
      const row = await prisma.webhookEvent.findFirstOrThrow({ where: { eventId } });
      expect(Math.abs(row.receivedAt.getTime() - Date.now())).toBeLessThan(60_000);
    });

    it('events for unknown orders or unhandled types are ignored safely', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      await webhook('refund.created', payId).expect(200).expect((r) => expect(r.body.status).toBe('ignored'));
      rzp.payments.get(payId)!.order_id = 'order_NOTOURS12345';
      await webhook('payment.captured', payId).expect(200).expect((r) => expect(r.body.status).toBe('ignored'));
      expect((await consultation(s.consultationId)).status).toBe('NOT_ACTIVATED');
    });
  });

  // ======================================================================================== double payment, recovery
  describe('double payments and reconciliation', () => {
    it('a second captured payment never activates twice: it is flagged for staff review, not refunded', async () => {
      const s = await setup();
      const first = (await checkout(s.token, s.consultationId)).body;
      // The first checkout is abandoned and replaced after the reuse window...
      await prisma.payment.update({ where: { reference: first.paymentReference }, data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) } });
      const second = (await checkout(s.token, s.consultationId).expect(201)).body;
      expect(second.orderId).not.toBe(first.orderId);
      // ...but the patient pays BOTH (two tabs).
      await webhook('payment.captured', rzp.pay(second.orderId, 'captured')).expect(200);
      await webhook('payment.captured', rzp.pay(first.orderId, 'captured')).expect(200);

      expect(await prisma.ledgerEntry.count({ where: { consultationId: s.consultationId } })).toBe(1);
      const late = await prisma.payment.findUniqueOrThrow({ where: { reference: first.paymentReference } });
      expect(late).toMatchObject({ status: 'CAPTURED', requiresReview: true, reviewReason: 'CONSULTATION_ALREADY_PAID' });

      const queue = await http().get(`${api}/admin/payments`).set(auth(staffToken)).expect(200);
      expect(queue.body.items.map((i: { reference: string }) => i.reference)).toContain(first.paymentReference);
      // Every active owner is alerted once (the test database holds owners from earlier runs, so check ours).
      expect(await prisma.notification.count({ where: { recipientId: ownerId, type: 'PAYMENT_NEEDS_REVIEW', data: { path: ['paymentReference'], equals: first.paymentReference } } })).toBe(1);
    });

    it('reconciliation recovers a payment whose webhook never arrived', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      rzp.pay(co.orderId, 'captured'); // paid, but no webhook and no verify call
      await prisma.payment.update({ where: { reference: co.paymentReference }, data: { createdAt: new Date(Date.now() - 10 * 60 * 1000) } });
      const report = await http().post(`${api}/admin/payments/reconcile`).set(auth(staffToken)).expect(200);
      expect(report.body.activated).toBeGreaterThanOrEqual(1);
      expect((await consultation(s.consultationId)).status).toBe('ACTIVE');
    });

    it('a new checkout first checks whether an older attempt was already paid (no double charge)', async () => {
      const s = await setup();
      const first = (await checkout(s.token, s.consultationId)).body;
      rzp.pay(first.orderId, 'captured'); // paid, webhook delayed
      await prisma.payment.update({ where: { reference: first.paymentReference }, data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) } });
      const res = await checkout(s.token, s.consultationId).expect(409);
      expect(res.body.code).toBe('CONSULTATION_ALREADY_PAID');
      expect((await consultation(s.consultationId)).status).toBe('ACTIVE');
    });

    it('staff can re-check one payment; patients cannot use the admin endpoints', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      rzp.pay(co.orderId, 'captured');
      await http().post(`${api}/admin/payments/${co.paymentReference}/refresh`).set(auth(s.token)).expect(403);
      const r = await http().post(`${api}/admin/payments/${co.paymentReference}/refresh`).set(auth(staffToken)).expect(200);
      expect(r.body).toMatchObject({ status: 'CAPTURED', activated: true });
    });
  });

  // ======================================================================================================= ledger
  describe('financial records are append-only at the database level', () => {
    it('ledger entries and payment history cannot be updated or deleted, even with direct SQL', async () => {
      const s = await setup();
      const co = (await checkout(s.token, s.consultationId)).body;
      await webhook('payment.captured', rzp.pay(co.orderId, 'captured')).expect(200);
      const entry = await prisma.ledgerEntry.findUniqueOrThrow({ where: { consultationId: s.consultationId } });
      await expect(prisma.$executeRaw`UPDATE ledger_entries SET amount_paise = 1 WHERE id = ${entry.id}::uuid`).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRaw`DELETE FROM ledger_entries WHERE id = ${entry.id}::uuid`).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRaw`DELETE FROM payment_events WHERE payment_id = ${entry.paymentId}::uuid`).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRaw`UPDATE payments SET amount_paise = 0 WHERE id = ${entry.paymentId}::uuid`).rejects.toThrow(/payments_amount_positive/);
      expect((await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: entry.id } })).amountPaise).toBe(10100);
    });
  });

  describe('onboarding comes before payment', () => {
    /** setup() marks onboarding done for the other tests; undo that to walk it for real. */
    const fresh = async () => {
      const s = await setup();
      await prisma.consultation.update({ where: { id: s.consultationId }, data: { termsAcceptedAt: null } });
      const base = `${api}/patients/me/consultations/${s.consultationId}`;
      return { ...s, base, onboarding: `${base}/onboarding` };
    };
    const details = { firstName: 'Ravi', lastName: 'Kumar', age: 34, gender: 'MALE' };

    it('refuses payment until details, medical information and terms are complete, and shows the doctor nothing', async () => {
      const s = await fresh();
      expect((await checkout(s.token, s.consultationId).expect(409)).body.code).toBe('ONBOARDING_INCOMPLETE');

      const view = (await http().get(s.onboarding).set(auth(s.token)).expect(200)).body;
      expect(view).toMatchObject({ status: 'NOT_ACTIVATED', detailsSaved: false, documents: [], languageLocked: false, termsAcceptedAt: null });
      const consent = { preferredLanguage: 'hi', acceptTerms: true, termsVersion: view.terms.version };
      expect((await http().put(`${s.onboarding}/consent`).set(auth(s.token)).send(consent).expect(400)).body.code).toBe('ONBOARDING_INCOMPLETE');

      for (const bad of [{ ...details, lastName: '  ' }, { ...details, age: 150 }, { ...details, gender: 'X' }, { ...details, mobile: '9999999999' }]) {
        await http().put(`${s.onboarding}/details`).set(auth(s.token)).send(bad).expect(400);
      }
      await http().put(`${s.onboarding}/details`).set(auth(s.token)).send(details).expect(200);
      await http().put(`${s.base}/submission`).set(auth(s.token)).send({ problem: 'Knee pain', symptoms: 'Swelling' }).expect(200);

      const attach = () => http().post(`${s.base}/documents`).set(auth(s.token)).attach('file', makePdf(), { filename: 'old.pdf', contentType: 'application/pdf' });
      const first = (await attach().expect(201)).body;
      expect((await attach().expect(201)).body.id).toBe(first.id); // a retry does not duplicate
      await http().get(`${s.base}/documents/${first.id}`).set(auth(s.token)).expect(200);
      await http().delete(`${s.base}/documents/${first.id}`).set(auth(s.token)).expect(204);
      const kept = (await attach().expect(201)).body;

      await http().put(`${s.onboarding}/consent`).set(auth(s.token)).send({ ...consent, acceptTerms: false }).expect(400);
      await http().put(`${s.onboarding}/consent`).set(auth(s.token)).send({ ...consent, termsVersion: 'old' }).expect(409);
      expect((await checkout(s.token, s.consultationId).expect(409)).body.code).toBe('ONBOARDING_INCOMPLETE');

      // Another patient can neither read nor write it.
      const other = await setup();
      await http().get(s.onboarding).set(auth(other.token)).expect(404);
      await http().put(`${s.onboarding}/details`).set(auth(other.token)).send(details).expect(404);
      await http().delete(`${s.base}/documents/${kept.id}`).set(auth(other.token)).expect(404);

      const doctorView = `${api}/doctors/me/consultations/${s.consultationId}`;
      await http().get(doctorView).set(auth(s.doctorToken)).expect(404);
      expect(await prisma.notification.count({ where: { recipientId: s.doctorId, type: 'CONSULTATION_ACTIVATED' } })).toBe(0);
      expect((await consultation(s.consultationId)).publicId).toBeNull();

      expect((await http().put(`${s.onboarding}/consent`).set(auth(s.token)).send(consent).expect(200)).body.termsAcceptedAt).not.toBeNull();
      const co = (await checkout(s.token, s.consultationId).expect(201)).body;
      expect(co.amountPaise).toBe(10100);
      const paymentId = rzp.pay(co.orderId, 'captured');
      await verify(s.token, co.paymentReference, co.orderId, paymentId).expect(200);

      const seen = (await http().get(doctorView).set(auth(s.doctorToken)).expect(200)).body;
      expect(seen).toMatchObject({
        person: { name: 'Ravi Kumar', age: 34, gender: 'MALE' },
        submission: { problem: 'Knee pain', symptoms: 'Swelling' },
        documents: [{ id: kept.id }],
      });
      expect(await prisma.notification.count({ where: { recipientId: s.doctorId, type: 'CONSULTATION_ACTIVATED' } })).toBe(1);

      // After payment the record is fixed, and so is the language.
      await http().put(`${s.onboarding}/details`).set(auth(s.token)).send(details).expect(409);
      expect((await http().delete(`${s.base}/documents/${kept.id}`).set(auth(s.token)).expect(409)).body.code).toBe('DOCUMENT_LOCKED');
      expect((await http().patch(`${api}/patients/me`).set(auth(s.token)).send({ preferredLanguage: 'ta' }).expect(409)).body.code).toBe('LANGUAGE_LOCKED');
    });
  });
});
