import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PasswordService } from '../src/auth/password.service';
import { PAYMENT_GATEWAY } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { DoctorBillingService } from '../src/subscriptions/doctor-billing.service';
import { addCalendarMonths } from '../src/subscriptions/subscription-policy';
import { SubscriptionStateService } from '../src/subscriptions/subscription-state.service';
import { SimulatedRazorpay, rid, sign } from './fixtures/simulated-razorpay';

const api = '/api/v1';
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET!;
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET!;
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
let n = 0;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('Doctor subscriptions & billing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let state: SubscriptionStateService;
  let billing: DoctorBillingService;
  const rzp = new SimulatedRazorpay();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let ownerToken: string;
  let verifierToken: string;
  const testStart = new Date();

  const newDoctor = async (name = 'Billing Doctor') => {
    const res = await http().post(`${api}/auth/doctor/register`).send({
      name: `${name} ${run}`, department: 'General Medicine', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: 'bd@example.com',
      registrationNumber: `SUB-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    return { token: res.body.tokens.accessToken as string, id: res.body.doctor.id as string };
  };
  /** A patient invited by the doctor and signed in. */
  const newPatient = async (doctorToken: string) => {
    const mobile = `7${block}${String(++n).padStart(4, '0')}`;
    const inv = (await http().post(`${api}/doctors/me/invitations`).set(auth(doctorToken)).send({ patientName: 'Sub Patient', mobile }).expect(201)).body;
    const login = await http().post(`${api}/auth/patient/login`).send({ invitationCode: inv.code, passcode: inv.passcode, mobile }).expect(200);
    return { token: login.body.tokens.accessToken as string, code: inv.code as string };
  };
  const checkout = (token: string, body: object) => http().post(`${api}/doctors/me/subscription/checkout`).set(auth(token)).send(body);
  const verify = (token: string, ref: string, orderId: string, paymentId: string, signature = sign(KEY_SECRET, `${orderId}|${paymentId}`)) =>
    http().post(`${api}/doctors/me/subscription/payments/${ref}/verify`).set(auth(token)).send({ gatewayOrderId: orderId, gatewayPaymentId: paymentId, signature });
  const webhook = (event: string, paymentId: string, eventId = rid('evt')) => {
    const p = rzp.payments.get(paymentId)!;
    const body = JSON.stringify({ entity: 'event', account_id: 'acc_test', event, contains: ['payment'], payload: { payment: { entity: p } }, created_at: Math.floor(Date.now() / 1000) });
    return http()
      .post(`${api}/payments/webhooks/razorpay`)
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', sign(WEBHOOK_SECRET, body))
      .set('x-razorpay-event-id', eventId)
      .send(body);
  };
  /** Checkout + pay at the gateway + verify. */
  const pay = async (token: string, body: object) => {
    const c = (await checkout(token, body).expect(201)).body;
    const payId = rzp.pay(c.orderId, 'captured');
    const v = await verify(token, c.paymentReference, c.orderId, payId).expect(200);
    return { checkout: c, payId, view: v.body };
  };
  const doctor = (id: string) => prisma.doctor.findUniqueOrThrow({ where: { id } });
  const notes = (id: string, type: string) => prisma.notification.count({ where: { recipientRole: 'DOCTOR', recipientId: id, type } });
  /** Move a doctor's deadlines so that "now" is `trialEndedAgoMs` after the trial end (simulates time passing). */
  const shiftTrial = (id: string, trialEndedAgoMs: number) => {
    const trialEndsAt = new Date(Date.now() - trialEndedAgoMs);
    return prisma.doctor.update({
      where: { id },
      data: { trialStartedAt: new Date(trialEndsAt.getTime() - 30 * DAY), trialEndsAt, onboardingDueAt: new Date(trialEndsAt.getTime() + 30 * DAY) },
    });
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PAYMENT_GATEWAY).useValue(rzp).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    state = app.get(SubscriptionStateService);
    billing = app.get(DoctorBillingService);
    const hash = await new PasswordService().hash('Staff-Passw0rd-123');
    const owner = await prisma.staffUser.create({ data: { role: 'ADMIN', name: 'Sub Owner', email: `sub-owner-${run}@test.local`, passwordHash: hash } });
    const verifier = await prisma.staffUser.create({ data: { role: 'VERIFIER', name: 'Sub Verifier', email: `sub-verifier-${run}@test.local`, passwordHash: hash } });
    ownerToken = (await http().post(`${api}/auth/staff/login`).send({ email: owner.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
    verifierToken = (await http().post(`${api}/auth/staff/login`).send({ email: verifier.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
  });
  afterEach(() => {
    rzp.down = false;
    rzp.autoCapture = true;
  });
  afterAll(async () => app.close());

  // ========================================================================================== catalogue & status
  describe('plans and status', () => {
    it('lists the approved plans and onboarding fee in paise', async () => {
      const d = await newDoctor();
      const res = await http().get(`${api}/doctors/me/subscription/plans`).set(auth(d.token)).expect(200);
      expect(res.body.onboardingFee).toEqual({ amountPaise: 200000, currency: 'INR', oneTime: true });
      expect(res.body.plans).toEqual([
        { code: 'QUARTERLY', name: 'Quarterly (3 months)', durationMonths: 3, amountPaise: 150000, currency: 'INR' },
        { code: 'HALF_YEARLY', name: 'Half-yearly (6 months)', durationMonths: 6, amountPaise: 300000, currency: 'INR' },
        { code: 'ANNUAL', name: 'Annual (12 months)', durationMonths: 12, amountPaise: 600000, currency: 'INR' },
      ]);
    });

    it('a new doctor is on TRIAL: plan due at trial end, onboarding due 30 days later', async () => {
      const d = await newDoctor();
      const doc = await doctor(d.id);
      expect(doc.onboardingDueAt.getTime() - doc.trialEndsAt.getTime()).toBe(30 * DAY);
      const res = await http().get(`${api}/doctors/me/subscription`).set(auth(d.token)).expect(200);
      expect(res.body).toMatchObject({
        status: 'TRIAL',
        acceptingNewConsultations: true,
        bufferHours: 24,
        trial: { endsAt: doc.trialEndsAt.toISOString(), active: true },
        onboarding: { amountPaise: 200000, dueAt: doc.onboardingDueAt.toISOString(), paid: false, overdue: false },
        plan: { paidThrough: null, currentPeriod: null, nextDueAt: doc.trialEndsAt.toISOString(), overdue: false },
        dues: [],
        openPayments: [],
      });
    });

    it('only doctors use the doctor endpoints; only the owner uses the reports', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.token);
      await http().get(`${api}/doctors/me/subscription`).expect(401);
      await http().get(`${api}/doctors/me/subscription`).set(auth(p.token)).expect(403);
      await http().get(`${api}/doctors/me/subscription`).set(auth(ownerToken)).expect(403);
      await checkout(p.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(403);
      for (const path of ['doctors', 'paused', 'expiring', 'payments', 'revenue', 'plans/stats']) {
        await http().get(`${api}/admin/subscriptions/${path}`).set(auth(verifierToken)).expect(403);
        await http().get(`${api}/admin/subscriptions/${path}`).set(auth(d.token)).expect(403);
        await http().get(`${api}/admin/subscriptions/${path}`).expect(401);
      }
    });
  });

  // ================================================================================================== checkout
  describe('checkout', () => {
    it('creates a server-priced order with only public data; a client-sent amount is rejected outright', async () => {
      const d = await newDoctor();
      const tampered = await checkout(d.token, { kind: 'PLAN', planCode: 'QUARTERLY', amountPaise: 1 }).expect(400);
      expect(JSON.stringify(tampered.body)).toContain('amountPaise');
      expect(await prisma.doctorPayment.count({ where: { doctorId: d.id } })).toBe(0);
      const res = await checkout(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(201);
      expect(res.body).toMatchObject({
        gateway: 'razorpay', keyId: process.env.RAZORPAY_KEY_ID, amountPaise: 150000, currency: 'INR',
        purpose: 'SUBSCRIPTION_PURCHASE', feeType: 'PLAN', plan: { code: 'QUARTERLY', durationMonths: 3 }, reused: false,
      });
      expect(res.body.paymentReference).toMatch(/^dp_[A-Za-z0-9_-]{20}$/);
      expect(rzp.orders.get(res.body.orderId)).toMatchObject({ amount: 150000, currency: 'INR', receipt: res.body.paymentReference });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(KEY_SECRET);
      expect(text).not.toContain(WEBHOOK_SECRET);
      const onb = await checkout(d.token, { kind: 'ONBOARDING' }).expect(201);
      expect(onb.body).toMatchObject({ amountPaise: 200000, purpose: 'ONBOARDING', feeType: 'ONBOARDING', plan: null });
    });

    it('validates input: unknown or inactive plan, planCode with ONBOARDING, bad kind', async () => {
      const d = await newDoctor();
      expect((await checkout(d.token, { kind: 'PLAN', planCode: 'WEEKLY' }).expect(404)).body.code).toBe('PLAN_NOT_FOUND');
      expect((await checkout(d.token, { kind: 'PLAN' }).expect(404)).body.code).toBe('PLAN_NOT_FOUND');
      await checkout(d.token, { kind: 'ONBOARDING', planCode: 'QUARTERLY' }).expect(400);
      await checkout(d.token, { kind: 'FREE' }).expect(400);
      await checkout(d.token, { kind: 'PLAN', planCode: "x'; DROP TABLE" }).expect(400);
      expect(await prisma.doctorPayment.count({ where: { doctorId: d.id } })).toBe(0);
    });

    it('concurrent "Pay" taps create exactly one gateway order; a repeat reuses it', async () => {
      const d = await newDoctor();
      const before = rzp.ordersCreated;
      const results = await Promise.all([0, 1, 2, 3, 4].map(() => checkout(d.token, { kind: 'PLAN', planCode: 'ANNUAL' })));
      const ok = results.filter((r) => r.status === 201);
      expect(new Set(ok.map((r) => r.body.orderId)).size).toBe(1);
      results.filter((r) => r.status !== 201).forEach((r) => expect(r.body.code).toBe('PAYMENT_IN_PROGRESS'));
      expect(rzp.ordersCreated - before).toBe(1);
      expect((await checkout(d.token, { kind: 'PLAN', planCode: 'ANNUAL' }).expect(201)).body).toMatchObject({ reused: true, orderId: ok[0].body.orderId });
    });

    it('gateway down → 503, attempt closed, retry works', async () => {
      const d = await newDoctor();
      rzp.down = true;
      expect((await checkout(d.token, { kind: 'ONBOARDING' }).expect(503)).body.code).toBe('PAYMENT_GATEWAY_UNAVAILABLE');
      rzp.down = false;
      expect(await prisma.doctorPayment.findFirst({ where: { doctorId: d.id } })).toMatchObject({ status: 'FAILED', failureCode: 'ORDER_CREATION_FAILED' });
      await checkout(d.token, { kind: 'ONBOARDING' }).expect(201);
    });
  });

  // =========================================================================================== verify & grant
  describe('verification and grants', () => {
    it('a plan paid during the trial starts at trial end and runs 3 calendar months; consultation payments untouched', async () => {
      const d = await newDoctor();
      const ledgerBefore = await prisma.ledgerEntry.count();
      const paymentsBefore = await prisma.payment.count();
      const { view } = await pay(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' });
      const doc = await doctor(d.id);
      const expectedEnd = addCalendarMonths(doc.trialEndsAt, 3);
      expect(view).toMatchObject({
        status: 'CAPTURED', purpose: 'SUBSCRIPTION_PURCHASE', amountPaise: 150000, underReview: false,
        grant: { periodStart: doc.trialEndsAt.toISOString(), periodEnd: expectedEnd.toISOString() },
      });
      expect(doc.planPaidThrough?.toISOString()).toBe(expectedEnd.toISOString());
      expect(doc.serviceStatus).toBe('TRIAL');
      expect(await notes(d.id, 'SUBSCRIPTION_PAYMENT_SUCCEEDED')).toBe(1);
      expect(await prisma.ledgerEntry.count()).toBe(ledgerBefore); // never booked as a consultation
      expect(await prisma.payment.count()).toBe(paymentsBefore);
      const overview = (await http().get(`${api}/doctors/me/subscription`).set(auth(d.token)).expect(200)).body;
      expect(overview.plan).toMatchObject({ paidThrough: expectedEnd.toISOString(), nextDueAt: expectedEnd.toISOString() });
    });

    it('renewal extends from the end of the running period (never overlaps, never shortens)', async () => {
      const d = await newDoctor();
      await pay(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' });
      const firstEnd = (await doctor(d.id)).planPaidThrough!;
      const { view } = await pay(d.token, { kind: 'PLAN', planCode: 'ANNUAL' });
      expect(view).toMatchObject({ purpose: 'SUBSCRIPTION_RENEWAL', amountPaise: 600000, grant: { periodStart: firstEnd.toISOString() } });
      expect((await doctor(d.id)).planPaidThrough!.toISOString()).toBe(addCalendarMonths(firstEnd, 12).toISOString());
      const history = (await http().get(`${api}/doctors/me/subscription/history`).set(auth(d.token)).expect(200)).body;
      expect(history.charges.map((c: { planCode: string }) => c.planCode)).toEqual(['ANNUAL', 'QUARTERLY']);
    });

    it('duplicate verifications and webhooks, even racing, grant exactly once', async () => {
      const d = await newDoctor();
      const c = (await checkout(d.token, { kind: 'PLAN', planCode: 'HALF_YEARLY' }).expect(201)).body;
      const payId = rzp.pay(c.orderId, 'captured');
      const eventId = rid('evt');
      const results = await Promise.all([
        verify(d.token, c.paymentReference, c.orderId, payId),
        verify(d.token, c.paymentReference, c.orderId, payId),
        webhook('payment.captured', payId, eventId),
        webhook('payment.captured', payId, eventId),
        webhook('payment.captured', payId),
        webhook('order.paid', payId),
      ]);
      results.forEach((r) => expect(r.status).toBe(200));
      await verify(d.token, c.paymentReference, c.orderId, payId).expect(200);
      await webhook('payment.captured', payId, eventId).expect(200).expect((r) => expect(r.body.status).toBe('duplicate'));
      expect(await prisma.doctorSubscription.count({ where: { doctorId: d.id } })).toBe(1);
      const doc = await doctor(d.id);
      expect(doc.planPaidThrough!.toISOString()).toBe(addCalendarMonths(doc.trialEndsAt, 6).toISOString());
      expect(await notes(d.id, 'SUBSCRIPTION_PAYMENT_SUCCEEDED')).toBe(1);
      expect(await prisma.doctorPaymentEvent.count({ where: { doctorPayment: { reference: c.paymentReference }, toStatus: 'CAPTURED' } })).toBe(1);
    });

    it('a webhook alone settles an authorised payment (captured server-side) and grants it', async () => {
      const d = await newDoctor();
      rzp.autoCapture = false;
      const c = (await checkout(d.token, { kind: 'ONBOARDING' }).expect(201)).body;
      const payId = rzp.pay(c.orderId, 'captured'); // → authorized (auto-capture off)
      await webhook('payment.authorized', payId).expect(200).expect((r) => expect(r.body.status).toBe('processed'));
      expect(rzp.payments.get(payId)!.status).toBe('captured');
      expect((await doctor(d.id)).onboardingPaidAt).not.toBeNull();
      expect((await http().get(`${api}/doctors/me/subscription/payments/${c.paymentReference}`).set(auth(d.token)).expect(200)).body.status).toBe('CAPTURED');
    });

    it('a status check picks up a payment whose callback and webhook never arrived', async () => {
      const d = await newDoctor();
      const c = (await checkout(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(201)).body;
      rzp.pay(c.orderId, 'captured');
      await prisma.doctorPayment.update({ where: { reference: c.paymentReference }, data: { lastCheckedAt: null } });
      expect((await http().get(`${api}/doctors/me/subscription/payments/${c.paymentReference}`).set(auth(d.token)).expect(200)).body).toMatchObject({ status: 'CAPTURED' });
      expect((await doctor(d.id)).planPaidThrough).not.toBeNull();
    });

    it('wrong signature, another order, another doctor, malformed reference → nothing granted', async () => {
      const a = await newDoctor();
      const b = await newDoctor();
      const c = (await checkout(a.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(201)).body;
      const other = (await checkout(b.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(201)).body;
      const payId = rzp.pay(c.orderId, 'captured');
      expect((await verify(a.token, c.paymentReference, c.orderId, payId, sign('wrong-secret', `${c.orderId}|${payId}`)).expect(400)).body.code).toBe('PAYMENT_SIGNATURE_INVALID');
      // A genuine signature for a different order (b's) cannot settle a's payment.
      const otherPay = rzp.pay(other.orderId, 'captured');
      await verify(a.token, c.paymentReference, other.orderId, otherPay).expect(400);
      // b cannot verify or read a's payment (IDOR) — same 404 as unknown.
      expect((await verify(b.token, c.paymentReference, c.orderId, payId).expect(404)).body.code).toBe('PAYMENT_NOT_FOUND');
      await http().get(`${api}/doctors/me/subscription/payments/${c.paymentReference}`).set(auth(b.token)).expect(404);
      await http().get(`${api}/doctors/me/subscription/payments/dp_bad`).set(auth(a.token)).expect(404);
      await http().get(`${api}/doctors/me/subscription/payments/mp_aaaaaaaaaaaaaaaaaaaa`).set(auth(a.token)).expect(404);
      expect(await prisma.doctorSubscription.count({ where: { doctorId: a.id } })).toBe(0);
      expect((await prisma.auditLog.count({ where: { action: 'DOCTOR_PAYMENT_SIGNATURE_INVALID', actorId: a.id } }))).toBe(2);
      // b's list does not contain a's payment
      const list = (await http().get(`${api}/doctors/me/subscription/payments`).set(auth(b.token)).expect(200)).body;
      expect(list.items.map((p: { paymentReference: string }) => p.paymentReference)).toEqual([other.paymentReference]);
    });

    it('amount mismatch at the gateway → under verification, flagged for the owner, never granted', async () => {
      const d = await newDoctor();
      const c = (await checkout(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(201)).body;
      const payId = rzp.pay(c.orderId, 'captured', 100);
      const res = await verify(d.token, c.paymentReference, c.orderId, payId).expect(200);
      expect(res.body).toMatchObject({ status: 'UNDER_VERIFICATION', underReview: true, grant: null });
      expect(await prisma.doctorPayment.findUnique({ where: { reference: c.paymentReference } })).toMatchObject({ requiresReview: true, reviewReason: 'AMOUNT_MISMATCH' });
      expect((await doctor(d.id)).planPaidThrough).toBeNull();
      const queue = (await http().get(`${api}/admin/subscriptions/payments?requiresReview=true&pageSize=100`).set(auth(ownerToken)).expect(200)).body;
      expect(queue.items.map((p: { reference: string }) => p.reference)).toContain(c.paymentReference);
    });

    it('a failed payment is reported clearly and can be retried', async () => {
      const d = await newDoctor();
      const c = (await checkout(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(201)).body;
      const payId = rzp.pay(c.orderId, 'failed');
      await webhook('payment.failed', payId).expect(200);
      const s = (await http().get(`${api}/doctors/me/subscription/payments/${c.paymentReference}`).set(auth(d.token)).expect(200)).body;
      expect(s).toMatchObject({ status: 'FAILED', failureReason: 'Payment declined by bank', grant: null });
      expect(await notes(d.id, 'SUBSCRIPTION_PAYMENT_FAILED')).toBe(1);
      // A late "failed" can never undo a later success on a new attempt.
      const { view } = await pay(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' });
      expect(view.status).toBe('CAPTURED');
      await webhook('payment.failed', payId).expect(200);
      expect(await prisma.doctorSubscription.count({ where: { doctorId: d.id } })).toBe(1);
    });

    it('a consultation payment can never grant a subscription, and orders never cross domains', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.token);
      const c = (await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ invitationCode: p.code }).expect(201)).body;
      await prisma.consultation.update({ where: { id: c.id }, data: { termsAcceptedAt: new Date() } });
      const co = (await http().post(`${api}/payments/consultations/${c.id}/checkout`).set(auth(p.token)).expect(201)).body;
      const payId = rzp.pay(co.orderId, 'captured');
      await webhook('payment.captured', payId).expect(200);
      expect((await prisma.consultation.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('ACTIVE');
      expect(await prisma.doctorSubscription.count({ where: { doctorId: d.id } })).toBe(0);
      expect(await prisma.doctorPayment.count({ where: { doctorId: d.id } })).toBe(0);
      // The doctor cannot point a billing payment at the consultation's order.
      const dc = (await checkout(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(201)).body;
      await verify(d.token, dc.paymentReference, co.orderId, payId).expect(400);
      // …and the database refuses to record one order in both domains.
      await expect(prisma.doctorPayment.update({ where: { reference: dc.paymentReference }, data: { gatewayOrderId: co.orderId } })).rejects.toThrow();
    });
  });

  // ========================================================================================== onboarding (one-time)
  describe('onboarding fee', () => {
    it('is charged once: paid → recorded; a new checkout is refused', async () => {
      const d = await newDoctor();
      const { view } = await pay(d.token, { kind: 'ONBOARDING' });
      expect(view).toMatchObject({ status: 'CAPTURED', purpose: 'ONBOARDING', amountPaise: 200000, grant: { periodStart: null, periodEnd: null } });
      expect((await doctor(d.id)).onboardingPaidAt).not.toBeNull();
      expect((await checkout(d.token, { kind: 'ONBOARDING' }).expect(409)).body.code).toBe('ONBOARDING_ALREADY_PAID');
      const overview = (await http().get(`${api}/doctors/me/subscription`).set(auth(d.token)).expect(200)).body;
      expect(overview.onboarding).toMatchObject({ paid: true, overdue: false });
    });

    it('a second captured onboarding payment (late payment on a superseded order) is flagged, not granted', async () => {
      const d = await newDoctor();
      const first = (await checkout(d.token, { kind: 'ONBOARDING' }).expect(201)).body;
      // Make the first attempt old enough to be superseded by a new checkout.
      await prisma.doctorPayment.update({ where: { reference: first.paymentReference }, data: { createdAt: new Date(Date.now() - 60 * 60_000) } });
      const second = (await checkout(d.token, { kind: 'ONBOARDING' }).expect(201)).body;
      expect(second.orderId).not.toBe(first.orderId);
      expect((await prisma.doctorPayment.findUniqueOrThrow({ where: { reference: first.paymentReference } })).status).toBe('EXPIRED');
      // The doctor pays BOTH at the gateway (e.g. two tabs).
      const p1 = rzp.pay(first.orderId, 'captured');
      const p2 = rzp.pay(second.orderId, 'captured');
      await webhook('payment.captured', p1).expect(200);
      await webhook('payment.captured', p2).expect(200);
      const rows = await prisma.doctorPayment.findMany({ where: { doctorId: d.id }, orderBy: { createdAt: 'asc' } });
      expect(rows.map((r) => r.status)).toEqual(['CAPTURED', 'CAPTURED']);
      expect(rows[1]).toMatchObject({ requiresReview: true, reviewReason: 'ONBOARDING_ALREADY_PAID' });
      expect(await prisma.doctorSubscription.count({ where: { doctorId: d.id, feeType: 'ONBOARDING' } })).toBe(1);
      // The database itself refuses a second onboarding grant.
      await expect(
        prisma.doctorSubscription.create({ data: { doctorId: d.id, feeType: 'ONBOARDING', doctorPaymentId: rows[1].id, amountPaise: 200000, currency: 'INR', paidAt: new Date() } }),
      ).rejects.toThrow();
      expect((await http().get(`${api}/doctors/me/subscription/payments/${second.paymentReference}`).set(auth(d.token)).expect(200)).body.message).toBe(
        'This payment is being reviewed by our team.',
      );
    });
  });

  // ========================================================================================== lifecycle
  describe('lifecycle: buffer, hard pause, restore', () => {
    it('plan unpaid at trial end → new consultations blocked at once; BUFFER → HARD_PAUSED; paying restores', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.token);
      // An existing paid consultation from before the lapse.
      const existing = (await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ invitationCode: p.code }).expect(201)).body;
      await prisma.consultation.update({ where: { id: existing.id }, data: { termsAcceptedAt: new Date() } });
      const co = (await http().post(`${api}/payments/consultations/${existing.id}/checkout`).set(auth(p.token)).expect(201)).body;
      await webhook('payment.captured', rzp.pay(co.orderId, 'captured')).expect(200);

      // Trial ended 2 hours ago, nothing paid. Before any evaluator run, availability already reflects it.
      await shiftTrial(d.id, 2 * HOUR);
      const pub = (await http().get(`${api}/invitations/${p.code}`).expect(200)).body;
      expect(pub).toMatchObject({ acceptingNewConsultations: false, unavailableMessage: 'Currently Unavailable' });
      const blocked = await http().post(`${api}/patients/me/consultations/${existing.id}/consult-again`).set(auth(p.token));
      expect([409]).toContain(blocked.status);

      // Evaluator: TRIAL → BUFFER, once, however often it runs (also concurrently).
      const runs = await Promise.all([0, 1, 2].map(() => state.evaluateDoctor(d.id)));
      expect(runs.filter((r) => r.changed)).toHaveLength(1);
      expect(await state.evaluateDoctor(d.id)).toMatchObject({ from: 'BUFFER', to: 'BUFFER', changed: false });
      expect((await doctor(d.id)).serviceStatus).toBe('BUFFER');
      expect(await notes(d.id, 'SUBSCRIPTION_BUFFER_STARTED')).toBe(1);

      // 1 day later → HARD_PAUSED (evaluateAll), once.
      await shiftTrial(d.id, DAY + 2 * HOUR);
      const report = await state.evaluateAll();
      expect(report.errors).toBe(0);
      await state.evaluateAll();
      expect((await doctor(d.id)).serviceStatus).toBe('HARD_PAUSED');
      expect(await notes(d.id, 'SUBSCRIPTION_HARD_PAUSED')).toBe(1);
      const overview = (await http().get(`${api}/doctors/me/subscription`).set(auth(d.token)).expect(200)).body;
      expect(overview).toMatchObject({ status: 'HARD_PAUSED', acceptingNewConsultations: false, plan: { overdue: true } });
      expect(overview.dues).toHaveLength(1);

      // Existing consultation continues: the doctor still sees and works on it.
      const mine = (await http().get(`${api}/doctors/me/consultations`).set(auth(d.token)).expect(200)).body;
      expect(JSON.stringify(mine)).toContain(existing.id);
      // NMC and deletion state are untouched by billing.
      expect(await doctor(d.id)).toMatchObject({ nmcStatus: 'PENDING', deletedAt: null });

      // Paying the plan during the hard pause: period starts at payment (lapse), service restored immediately.
      const before = Date.now();
      const { view } = await pay(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' });
      expect(new Date(view.grant.periodStart).getTime()).toBeGreaterThanOrEqual(before);
      expect((await doctor(d.id)).serviceStatus).toBe('ACTIVE');
      expect(await notes(d.id, 'SUBSCRIPTION_RESTORED')).toBe(1);
      expect((await http().get(`${api}/invitations/${p.code}`).expect(200)).body.acceptingNewConsultations).toBe(true);
      await http().post(`${api}/patients/me/consultations/${existing.id}/consult-again`).set(auth(p.token)).expect(201);

      const events = await prisma.subscriptionEvent.findMany({ where: { doctorId: d.id, type: 'STATUS_CHANGED' }, orderBy: { id: 'asc' } });
      expect(events.map((e) => `${e.fromStatus}->${e.toStatus}`)).toEqual(['TRIAL->BUFFER', 'BUFFER->HARD_PAUSED', 'HARD_PAUSED->ACTIVE']);
    });

    it('onboarding unpaid at its due date → BUFFER → HARD_PAUSED even with a paid plan; paying it restores', async () => {
      const d = await newDoctor();
      await pay(d.token, { kind: 'PLAN', planCode: 'ANNUAL' });
      // Trial ended 31 days + 2 hours ago → onboarding (due trial end + 30 days) overdue for 26 hours.
      await shiftTrial(d.id, 31 * DAY + 2 * HOUR);
      // planPaidThrough was computed from the original trial end; move it to keep the plan running.
      await prisma.doctor.update({ where: { id: d.id }, data: { planPaidThrough: new Date(Date.now() + 300 * DAY) } });
      expect(await state.evaluateDoctor(d.id)).toMatchObject({ to: 'HARD_PAUSED', changed: true });
      const overview = (await http().get(`${api}/doctors/me/subscription`).set(auth(d.token)).expect(200)).body;
      expect(overview).toMatchObject({ status: 'HARD_PAUSED', onboarding: { overdue: true, paid: false }, plan: { overdue: false } });
      await pay(d.token, { kind: 'ONBOARDING' });
      expect((await doctor(d.id)).serviceStatus).toBe('ACTIVE');
    });

    it('a paused doctor cannot be paid by patients, and BUFFER blocks new consultations too', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.token);
      const c = (await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ invitationCode: p.code }).expect(201)).body;
      await shiftTrial(d.id, HOUR); // within the 1-day buffer
      const res = await http().post(`${api}/payments/consultations/${c.id}/checkout`).set(auth(p.token)).expect(409);
      expect(res.body).toMatchObject({ code: 'DOCTOR_UNAVAILABLE', message: 'Currently Unavailable' });
    });

    it('deleted doctors are never re-evaluated or reactivated', async () => {
      const d = await newDoctor();
      await shiftTrial(d.id, 5 * DAY);
      await prisma.doctor.update({ where: { id: d.id }, data: { deletedAt: new Date(), serviceStatus: 'TRIAL' } });
      expect(await state.evaluateDoctor(d.id)).toMatchObject({ changed: false, to: 'TRIAL' });
      expect(await prisma.subscriptionEvent.count({ where: { doctorId: d.id } })).toBe(0);
    });
  });

  // ========================================================================================== reminders
  describe('reminders (service method for the Phase 12 scheduler)', () => {
    it('sends the closest lead-time reminder once, even across repeated and concurrent runs', async () => {
      const d = await newDoctor();
      await shiftTrial(d.id, -3 * DAY); // plan due in 3 days → the 7-day reminder
      await Promise.all([state.sendDueReminders(), state.sendDueReminders()]);
      await state.sendDueReminders();
      expect(await notes(d.id, 'SUBSCRIPTION_REMINDER')).toBe(1);
      await shiftTrial(d.id, -12 * HOUR); // now within a day → the 1-day reminder, once
      await state.sendDueReminders();
      await state.sendDueReminders();
      expect(await notes(d.id, 'SUBSCRIPTION_REMINDER')).toBe(2);
      const keys = (await prisma.subscriptionEvent.findMany({ where: { doctorId: d.id, type: 'REMINDER_SENT' } })).map((e) => e.dedupeKey);
      expect(keys).toHaveLength(2);
      expect(keys.some((k) => k!.endsWith(':7d'))).toBe(true);
      expect(keys.some((k) => k!.endsWith(':1d'))).toBe(true);
    });
  });

  // ========================================================================================== owner reports
  describe('owner reports', () => {
    it('lists, filters, paginates and details doctors by computed status', async () => {
      const paused = await newDoctor('Paused Report');
      await shiftTrial(paused.id, 3 * DAY); // never evaluated: stored TRIAL, computed HARD_PAUSED
      const res = (await http().get(`${api}/admin/subscriptions/doctors?status=HARD_PAUSED&search=Paused Report ${run}`).set(auth(ownerToken)).expect(200)).body;
      expect(res.total).toBe(1);
      expect(res.items[0]).toMatchObject({ doctorId: paused.id, status: 'HARD_PAUSED', storedStatus: 'TRIAL' });
      const p = (await http().get(`${api}/admin/subscriptions/paused?pageSize=100&status=HARD_PAUSED`).set(auth(ownerToken)).expect(200)).body;
      expect(p.items.length).toBeLessThanOrEqual(100);
      const all = (await http().get(`${api}/admin/subscriptions/doctors?search=Paused Report ${run}&status=TRIAL`).set(auth(ownerToken)).expect(200)).body;
      expect(all.total).toBe(0);
      const detail = (await http().get(`${api}/admin/subscriptions/doctors/${paused.id}`).set(auth(ownerToken)).expect(200)).body;
      expect(detail).toMatchObject({ doctorId: paused.id, status: 'HARD_PAUSED', charges: [], payments: [], deleted: false });
      expect(detail.overdue[0].obligation).toBe('PLAN');
      await http().get(`${api}/admin/subscriptions/doctors/00000000-0000-4000-8000-000000000000`).set(auth(ownerToken)).expect(404);
      await http().get(`${api}/admin/subscriptions/doctors/not-a-uuid`).set(auth(ownerToken)).expect(400);
      await http().get(`${api}/admin/subscriptions/doctors?pageSize=1000`).set(auth(ownerToken)).expect(400);
      await http().get(`${api}/admin/subscriptions/doctors?status=SLEEPING`).set(auth(ownerToken)).expect(400);
    });

    it('expiring lists doctors whose next payment falls due soon', async () => {
      const soon = await newDoctor('Expiring Soon');
      await shiftTrial(soon.id, -2 * DAY);
      const res = (await http().get(`${api}/admin/subscriptions/expiring?withinDays=3&pageSize=100`).set(auth(ownerToken)).expect(200)).body;
      const all: { doctorId: string; nextDue: { obligation: string } }[] = [];
      for (let page = 1; page <= Math.ceil(res.total / 100); page++) {
        all.push(...(await http().get(`${api}/admin/subscriptions/expiring?withinDays=3&pageSize=100&page=${page}`).set(auth(ownerToken)).expect(200)).body.items);
      }
      expect(all.find((x) => x.doctorId === soon.id)).toMatchObject({ nextDue: { obligation: 'PLAN' } });
      await http().get(`${api}/admin/subscriptions/expiring?withinDays=0`).set(auth(ownerToken)).expect(400);
    });

    it('revenue counts verified, granted payments only — failed, pending and under-review money excluded', async () => {
      const from = new Date().toISOString();
      const d = await newDoctor('Revenue');
      await pay(d.token, { kind: 'ONBOARDING' });
      await pay(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' });
      // Failed, pending and mismatched attempts in the same window:
      const f = (await checkout(d.token, { kind: 'PLAN', planCode: 'ANNUAL' }).expect(201)).body;
      await webhook('payment.failed', rzp.pay(f.orderId, 'failed')).expect(200);
      const m = (await checkout(d.token, { kind: 'PLAN', planCode: 'ANNUAL' }).expect(201)).body;
      await verify(d.token, m.paymentReference, m.orderId, rzp.pay(m.orderId, 'captured', 100)).expect(200);
      const r = (await http().get(`${api}/admin/subscriptions/revenue?from=${encodeURIComponent(from)}`).set(auth(ownerToken)).expect(200)).body;
      // Other suites may run in parallel against the same DB; this suite runs serially, so the window is ours.
      expect(r.onboarding.amountPaise).toBe(200000);
      expect(r.plans.amountPaise).toBe(150000);
      expect(r.totalPaise).toBe(350000);
      expect(r.plans.byPlan).toEqual([{ planCode: 'QUARTERLY', amountPaise: 150000, payments: 1 }]);
      await http().get(`${api}/admin/subscriptions/revenue?from=yesterday`).set(auth(ownerToken)).expect(400);
      const stats = (await http().get(`${api}/admin/subscriptions/plans/stats`).set(auth(ownerToken)).expect(200)).body;
      expect(stats.plans.map((p: { code: string }) => p.code)).toEqual(['QUARTERLY', 'HALF_YEARLY', 'ANNUAL']);
      expect(stats.plans[0]).toMatchObject({ currentPricePaise: 150000, durationMonths: 3 });
      expect(Object.keys(stats.doctorsByStatus).sort()).toEqual(['ACTIVE', 'BUFFER', 'HARD_PAUSED', 'TRIAL']);
      const payments = (await http().get(`${api}/admin/subscriptions/payments?status=FAILED&feeType=PLAN&pageSize=5`).set(auth(ownerToken)).expect(200)).body;
      payments.items.forEach((p: { status: string; feeType: string }) => expect(p).toMatchObject({ status: 'FAILED', feeType: 'PLAN' }));
    });
  });

  // ========================================================================================== integrity
  describe('integrity', () => {
    it('billing history is append-only at the database level', async () => {
      const d = await newDoctor();
      await pay(d.token, { kind: 'ONBOARDING' });
      const sub = await prisma.doctorSubscription.findFirstOrThrow({ where: { doctorId: d.id } });
      await expect(prisma.doctorSubscription.update({ where: { id: sub.id }, data: { amountPaise: 1 } })).rejects.toThrow(/append-only/);
      await expect(prisma.doctorSubscription.delete({ where: { id: sub.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.subscriptionEvent.deleteMany({ where: { doctorId: d.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.doctorPaymentEvent.updateMany({ where: { doctorPayment: { doctorId: d.id } }, data: { note: 'x' } })).rejects.toThrow(/append-only/);
    });

    it('reconcileOpen (for the Phase 12 scheduler) settles stale open payments', async () => {
      const d = await newDoctor();
      const c = (await checkout(d.token, { kind: 'PLAN', planCode: 'QUARTERLY' }).expect(201)).body;
      rzp.pay(c.orderId, 'captured');
      await prisma.doctorPayment.update({ where: { reference: c.paymentReference }, data: { createdAt: new Date(Date.now() - 10 * 60_000), lastCheckedAt: null } });
      const report = await billing.reconcileOpen(500);
      expect(report.granted).toBeGreaterThanOrEqual(1);
      expect((await doctor(d.id)).planPaidThrough).not.toBeNull();
    });
  });
});
