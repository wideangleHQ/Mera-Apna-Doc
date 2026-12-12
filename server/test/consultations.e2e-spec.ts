import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { ContentCheckResult, CONTENT_CHECKER } from '../src/consultations/content-checker';
import { ConsultationWorkflowService } from '../src/consultations/consultation-workflow.service';
import { PAYMENT_GATEWAY } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { EXE_BYTES, makePng } from './fixtures/images';
import { makePdf, makeScriptedPdf } from './fixtures/pdf';
import { SimulatedRazorpay, sign } from './fixtures/simulated-razorpay';

const api = '/api/v1';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
let n = 0;
const DAY = 24 * 60 * 60 * 1000;

/** Content checker whose verdict a test can set (the real provider is "none"). */
const checker = { name: 'test', verdict: 'NOT_CHECKED' as ContentCheckResult, check() { return Promise.resolve(this.verdict); } };

describe('Consultation lifecycle (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let workflow: ConsultationWorkflowService;
  const rzp = new SimulatedRazorpay();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const newDoctor = async () => {
    const res = await http().post(`${api}/auth/doctor/register`).send({
      name: 'Life Doctor', department: 'General Medicine', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: 'ld@example.com',
      registrationNumber: `LIFE-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    return { doctorToken: res.body.tokens.accessToken as string, doctorId: res.body.doctor.id as string };
  };

  /** Doctor + invited patient + consultation. Paid (ACTIVE) unless paid=false. */
  const setup = async (opts: { paid?: boolean; doctor?: { doctorToken: string; doctorId: string } } = {}) => {
    const d = opts.doctor ?? (await newDoctor());
    const mobile = `7${block}${String(++n).padStart(4, '0')}`;
    const inv = (await http().post(`${api}/doctors/me/invitations`).set(auth(d.doctorToken)).send({ patientName: 'Life Patient', mobile }).expect(201)).body;
    const login = await http().post(`${api}/auth/patient/login`).send({ invitationCode: inv.code, passcode: inv.passcode, mobile }).expect(200);
    const token = login.body.tokens.accessToken as string;
    const c = await http().post(`${api}/patients/me/consultations`).set(auth(token)).send({ invitationCode: inv.code }).expect(201);
    // Payment comes after onboarding; these tests start from a completed one.
    await prisma.consultation.update({ where: { id: c.body.id }, data: { termsAcceptedAt: new Date() } });
    const s = { ...d, token, patientId: login.body.patient.id as string, id: c.body.id as string };
    if (opts.paid !== false) await pay(s.token, s.id);
    return s;
  };
  const pay = async (token: string, id: string) => {
    const co = (await http().post(`${api}/payments/consultations/${id}/checkout`).set(auth(token)).expect(201)).body;
    const pid = rzp.pay(co.orderId, 'captured');
    await http().post(`${api}/payments/${co.paymentReference}/verify`).set(auth(token))
      .send({ gatewayOrderId: co.orderId, gatewayPaymentId: pid, signature: sign(process.env.RAZORPAY_KEY_SECRET!, `${co.orderId}|${pid}`) })
      .expect(200);
  };

  const P = (id: string) => `${api}/patients/me/consultations/${id}`;
  const D = (id: string) => `${api}/doctors/me/consultations/${id}`;
  const upload = (token: string, url: string, buf: Buffer, name = 'report.pdf', type = 'application/pdf') =>
    http().post(url).set(auth(token)).attach('file', buf, { filename: name, contentType: type });
  const status = async (id: string) => (await prisma.consultation.findUniqueOrThrow({ where: { id } })).status;
  const requestTests = (s: { doctorToken: string; id: string }) =>
    http().post(`${D(s.id)}/test-requests`).set(auth(s.doctorToken)).send({ items: [{ name: 'CBC' }, { name: 'Lipid profile', notes: 'fasting' }] });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_GATEWAY).useValue(rzp)
      .overrideProvider(CONTENT_CHECKER).useValue(checker)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    workflow = app.get(ConsultationWorkflowService);
  });
  afterEach(() => {
    checker.verdict = 'NOT_CHECKED';
  });
  afterAll(async () => app.close());

  // ==================================================================================================== activation
  describe('activation through payment', () => {
    it('payment activates via the state machine and records a SYSTEM event', async () => {
      const s = await setup();
      expect(await status(s.id)).toBe('ACTIVE');
      const tl = (await http().get(`${P(s.id)}/timeline`).set(auth(s.token)).expect(200)).body;
      expect(tl[0]).toMatchObject({ type: 'STATUS_CHANGED', fromStatus: 'NOT_ACTIVATED', toStatus: 'ACTIVE', actor: 'SYSTEM' });
      expect(tl[0].data.paymentReference).toMatch(/^mp_/);
      // The doctor's timeline never shows payment references.
      const dtl = (await http().get(`${D(s.id)}/timeline`).set(auth(s.doctorToken)).expect(200)).body;
      expect(dtl[0].data.paymentReference).toBeUndefined();
    });

    it('an unpaid consultation does not exist for the doctor and accepts no actions', async () => {
      const s = await setup({ paid: false });
      await http().get(D(s.id)).set(auth(s.doctorToken)).expect(404);
      await requestTests(s).expect(404);
      await http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type: 'END' }).expect(404);
      const list = (await http().get(`${api}/doctors/me/consultations`).set(auth(s.doctorToken)).expect(200)).body;
      expect(list.items.map((c: { id: string }) => c.id)).not.toContain(s.id);
      // The patient prepares the pending record; the doctor still sees nothing of it.
      await http().put(`${P(s.id)}/submission`).set(auth(s.token)).send({ problem: 'Fever for 3 days' }).expect(200);
      const doc = (await upload(s.token, `${P(s.id)}/documents`, makePdf()).expect(201)).body;
      await http().get(`${D(s.id)}/documents/${doc.id}`).set(auth(s.doctorToken)).expect(404);
      const detail = (await http().get(P(s.id)).set(auth(s.token)).expect(200)).body;
      expect(detail).toMatchObject({ status: 'NOT_ACTIVATED', payment: { status: 'UNPAID' }, actions: { canPay: true, canUploadDocuments: true } });
    });
  });

  // ==================================================================================================== happy path
  it('full lifecycle: submit → tests → results → review → close', async () => {
    const s = await setup();
    // Patient describes the problem; may edit before the doctor acts.
    await http().put(`${P(s.id)}/submission`).set(auth(s.token)).send({ problem: 'Fever and cough', symptoms: 'Night sweats' }).expect(200);
    await http().put(`${P(s.id)}/submission`).set(auth(s.token)).send({ problem: 'Fever and dry cough' }).expect(200);
    await upload(s.token, `${P(s.id)}/documents`, makePng(), 'old-report.png', 'image/png').expect(201);

    const summary0 = (await http().get(`${api}/doctors/me/consultations/summary`).set(auth(s.doctorToken)).expect(200)).body;
    expect(summary0).toMatchObject({ active: 1, awaitingResults: 0, needsReview: 0 });
    const d0 = (await http().get(D(s.id)).set(auth(s.doctorToken)).expect(200)).body;
    expect(d0).toMatchObject({ status: 'ACTIVE', submission: { problem: 'Fever and dry cough', symptoms: null }, person: { type: 'SELF', name: 'Life Patient' } });
    expect(d0.documents).toHaveLength(1);
    expect(JSON.stringify(d0)).not.toMatch(/mobile|storageKey|sha256/);

    // Doctor requests tests → AWAITING_RESULTS; the submission is now locked.
    const tr = (await requestTests(s).expect(201)).body;
    expect(tr.consultationStatus).toBe('AWAITING_RESULTS');
    expect(tr.testRequest.items).toEqual([{ position: 1, name: 'CBC', notes: null, custom: true }, { position: 2, name: 'Lipid profile', notes: 'fasting', custom: true }]);
    expect(new Date(tr.testRequest.dueAt).getTime() - Date.now()).toBeGreaterThan(6.9 * DAY);
    const locked = await http().put(`${P(s.id)}/submission`).set(auth(s.token)).send({ problem: 'Changed' }).expect(409);
    expect(locked.body.code).toBe('SUBMISSION_LOCKED');
    expect(await prisma.notification.count({ where: { recipientId: s.patientId, type: 'TESTS_REQUESTED' } })).toBe(1);

    // Patient uploads a result and submits → ACTIVE again.
    const rid = tr.testRequest.id;
    const doc = (await upload(s.token, `${P(s.id)}/test-requests/${rid}/results`, makePdf()).expect(201)).body;
    expect(doc).toMatchObject({ kind: 'TEST_RESULT', testRequestId: rid, mimeType: 'application/pdf', contentCheck: 'NOT_CHECKED' });
    const sub = (await http().post(`${P(s.id)}/test-requests/${rid}/submit`).set(auth(s.token)).expect(200)).body;
    expect(sub).toMatchObject({ status: 'RESULTS_SUBMITTED', consultationStatus: 'ACTIVE' });
    expect(await prisma.notification.count({ where: { recipientId: s.doctorId, type: 'TEST_RESULTS_SUBMITTED' } })).toBe(1);
    expect((await http().get(`${api}/doctors/me/consultations/summary`).set(auth(s.doctorToken))).body.needsReview).toBe(1);

    // Doctor views the file (audited) and reviews.
    const file = await http().get(`${D(s.id)}/documents/${doc.id}`).set(auth(s.doctorToken)).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect(await prisma.auditLog.count({ where: { action: 'DOCTOR_VIEWED_PATIENT_DOCUMENT', actorId: s.doctorId } })).toBe(1);
    await http().post(`${D(s.id)}/test-requests/${rid}/review`).set(auth(s.doctorToken)).expect(200).expect((r) => expect(r.body.status).toBe('REVIEWED'));

    // Close.
    const closed = (await http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type: 'END', reason: 'Advice given' }).expect(200)).body;
    expect(closed).toMatchObject({ status: 'CLOSED_DOCTOR', cancelledTestRequests: 0 });
    expect(await prisma.notification.count({ where: { recipientId: s.patientId, type: 'CONSULTATION_CLOSED' } })).toBe(1);
    const pd = (await http().get(P(s.id)).set(auth(s.token)).expect(200)).body;
    expect(pd).toMatchObject({ status: 'CLOSED_DOCTOR', closure: { type: 'CLOSED_DOCTOR', reason: 'Advice given', closedBy: 'DOCTOR' }, payment: { status: 'PAID', amountPaise: 10100 }, actions: { filesAvailable: false } });

    const timeline = (await http().get(`${P(s.id)}/timeline`).set(auth(s.token)).expect(200)).body;
    expect(timeline.map((e: { type: string; toStatus: string | null }) => e.toStatus ? `${e.type}:${e.toStatus}` : e.type)).toEqual([
      'STATUS_CHANGED:ACTIVE', 'SUBMISSION_CREATED', 'SUBMISSION_UPDATED', 'DOCUMENT_UPLOADED', 'TEST_REQUESTED', 'STATUS_CHANGED:AWAITING_RESULTS',
      'DOCUMENT_UPLOADED', 'TEST_RESULTS_SUBMITTED', 'STATUS_CHANGED:ACTIVE', 'TEST_RESULTS_REVIEWED', 'STATUS_CHANGED:CLOSED_DOCTOR',
    ]);
  });

  // ==================================================================================================== closed is terminal
  it('a closed consultation cannot be reactivated or changed by anyone', async () => {
    const s = await setup();
    await http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type: 'NO_ACTION' }).expect(200);
    expect(await status(s.id)).toBe('CLOSED_NO_ACTION');
    for (const r of [
      await http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type: 'END' }),
      await requestTests(s),
      await http().put(`${P(s.id)}/submission`).set(auth(s.token)).send({ problem: 'Late addition' }),
      await upload(s.token, `${P(s.id)}/documents`, makePdf()),
    ]) {
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('CONSULTATION_CLOSED');
    }
    // A late payment callback cannot reopen it either (payment suite covers the review flag).
    await http().post(`${api}/payments/consultations/${s.id}/checkout`).set(auth(s.token)).expect(409);
    expect(await status(s.id)).toBe('CLOSED_NO_ACTION');
  });

  it('closing with pending tests cancels them (D4)', async () => {
    const s = await setup();
    await requestTests(s).expect(201);
    const r = (await http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type: 'END' }).expect(200)).body;
    expect(r.cancelledTestRequests).toBe(1);
    const reqs = await prisma.testRequest.findMany({ where: { consultationId: s.id } });
    expect(reqs.map((x) => [x.status, x.cancelReason])).toEqual([['CANCELLED', 'CONSULTATION_CLOSED']]);
  });

  it('cancelling the last open request returns the consultation to ACTIVE; an earlier one keeps it waiting', async () => {
    const s = await setup();
    const a = (await requestTests(s).expect(201)).body.testRequest.id;
    const b = (await requestTests(s).expect(201)).body.testRequest.id;
    expect((await http().post(`${D(s.id)}/test-requests/${a}/cancel`).set(auth(s.doctorToken)).send({}).expect(200)).body.consultationStatus).toBe('AWAITING_RESULTS');
    expect((await http().post(`${D(s.id)}/test-requests/${b}/cancel`).set(auth(s.doctorToken)).send({ reason: 'not needed' }).expect(200)).body.consultationStatus).toBe('ACTIVE');
    expect((await http().post(`${D(s.id)}/test-requests/${b}/cancel`).set(auth(s.doctorToken)).send({}).expect(409)).body.code).toBe('TEST_REQUEST_NOT_OPEN');
  });

  it('the doctor list is newest first by creation date, can be reversed, and keeps that order across pages', async () => {
    const s = await setup();
    const later = await prisma.consultation.findUniqueOrThrow({ where: { id: s.id } });
    await prisma.consultation.create({
      data: { publicId: `MAD-SORT${Date.now() % 100000}`, doctorId: later.doctorId, patientId: later.patientId, referralId: later.referralId, status: 'ACTIVE', activatedAt: new Date(), createdAt: new Date(later.createdAt.getTime() - 86_400_000) },
    });
    const ids = async (query: string) =>
      ((await http().get(`${api}/doctors/me/consultations${query}`).set(auth(s.doctorToken)).expect(200)).body.items as { id: string }[]).map((i) => i.id);
    const newest = await ids('');
    expect(newest[0]).toBe(s.id);
    expect(await ids('?sort=oldest')).toEqual([...newest].reverse());
    expect(await ids('?sort=oldest&pageSize=1&page=2')).toEqual([s.id]);
    await http().get(`${api}/doctors/me/consultations?sort=random`).set(auth(s.doctorToken)).expect(400);
  });

  it('test orders: catalogue search, catalogue vs custom items, duplicates refused, no expiry, other doctors blocked', async () => {
    const s = await setup();
    const other = await setup();
    const cat = (await http().get(`${api}/doctors/me/consultations/test-catalog?q=blood`).set(auth(s.doctorToken)).expect(200)).body as { id: string; name: string }[];
    expect(cat.length).toBeGreaterThan(0);
    expect(cat.every((c) => c.name.toLowerCase().includes('blood'))).toBe(true);
    await http().get(`${api}/doctors/me/consultations/test-catalog`).set(auth(s.token)).expect(403);
    const cbc = (await http().get(`${api}/doctors/me/consultations/test-catalog?q=CBC`).set(auth(s.doctorToken)).expect(200)).body[0] as { id: string; name: string };

    const order = (token: string, id: string, body: object) => http().post(`${D(id)}/test-requests`).set(auth(token)).send(body);
    // Duplicates (same catalogue test twice, or a typed name that repeats a catalogue name) and unknown ids are refused.
    expect((await order(s.doctorToken, s.id, { items: [{ catalogItemId: cbc.id, name: 'x' }, { catalogItemId: cbc.id, name: 'y' }] }).expect(400)).body.code).toBe('DUPLICATE_TEST');
    expect((await order(s.doctorToken, s.id, { items: [{ catalogItemId: cbc.id, name: 'x' }, { name: cbc.name.toUpperCase() }] }).expect(400)).body.code).toBe('DUPLICATE_TEST');
    expect((await order(s.doctorToken, s.id, { items: [{ catalogItemId: '00000000-0000-4000-8000-000000000000', name: 'x' }] }).expect(400)).body.code).toBe('TEST_NOT_IN_CATALOG');
    await order(s.doctorToken, s.id, { items: [] }).expect(400);
    expect(await status(s.id)).toBe('ACTIVE');
    // Another doctor cannot order against this consultation.
    await order(other.doctorToken, s.id, { items: [{ name: 'CBC' }] }).expect(404);

    const ok = (await order(s.doctorToken, s.id, { instructions: 'Fasting for 8 hours', items: [{ catalogItemId: cbc.id, name: 'renamed by client' }, { name: '  Custom ankle scan ', notes: 'left side' }] }).expect(201)).body;
    expect(ok.consultationStatus).toBe('AWAITING_RESULTS');
    expect(ok.testRequest.instructions).toBe('Fasting for 8 hours');
    expect(ok.testRequest.items).toEqual([
      { position: 1, name: cbc.name, notes: null, custom: false },
      { position: 2, name: 'Custom ankle scan', notes: 'left side', custom: true },
    ]);
    // Visible in the consultation, and the consultation stays open however long it waits.
    const detail = (await http().get(D(s.id)).set(auth(s.doctorToken)).expect(200)).body;
    expect(detail.testRequests).toHaveLength(1);
    await prisma.testRequest.updateMany({ where: { consultationId: s.id }, data: { dueAt: new Date(Date.now() - 30 * DAY) } });
    expect(await status(s.id)).toBe('AWAITING_RESULTS');
  });

  it('results cannot be submitted without a file, and are reviewed only once submitted', async () => {
    const s = await setup();
    const rid = (await requestTests(s).expect(201)).body.testRequest.id;
    expect((await http().post(`${P(s.id)}/test-requests/${rid}/submit`).set(auth(s.token)).expect(409)).body.code).toBe('RESULTS_REQUIRED');
    expect((await http().post(`${D(s.id)}/test-requests/${rid}/review`).set(auth(s.doctorToken)).expect(409)).body.code).toBe('RESULTS_NOT_SUBMITTED');
    expect(await status(s.id)).toBe('AWAITING_RESULTS');
  });

  // ==================================================================================================== authorisation
  describe('authorisation and IDOR', () => {
    it('another patient gets 404 on every consultation endpoint', async () => {
      const a = await setup();
      const b = await setup();
      const rid = (await requestTests(a).expect(201)).body.testRequest.id;
      const doc = (await upload(a.token, `${P(a.id)}/test-requests/${rid}/results`, makePdf()).expect(201)).body;
      const calls = [
        http().get(P(a.id)).set(auth(b.token)),
        http().get(`${P(a.id)}/timeline`).set(auth(b.token)),
        http().get(`${P(a.id)}/test-requests`).set(auth(b.token)),
        http().get(`${P(a.id)}/documents/${doc.id}`).set(auth(b.token)),
        http().put(`${P(a.id)}/submission`).set(auth(b.token)).send({ problem: 'Injected text' }),
        upload(b.token, `${P(a.id)}/documents`, makePdf()),
        upload(b.token, `${P(a.id)}/test-requests/${rid}/results`, makePdf()),
        http().post(`${P(a.id)}/test-requests/${rid}/submit`).set(auth(b.token)),
        http().post(`${P(a.id)}/documents/${doc.id}/confirm-relevance`).set(auth(b.token)),
      ];
      for (const r of await Promise.all(calls)) {
        expect(r.status).toBe(404);
        expect(r.body.code).toBe('CONSULTATION_NOT_FOUND');
      }
      // A document of A cannot be fetched through B's own consultation either.
      expect((await http().get(`${P(b.id)}/documents/${doc.id}`).set(auth(b.token)).expect(404)).body.code).toBe('DOCUMENT_NOT_FOUND');
      // B's result submission for A's request through B's own consultation id fails too.
      expect((await http().post(`${P(b.id)}/test-requests/${rid}/submit`).set(auth(b.token)).expect(404)).body.code).toBe('TEST_REQUEST_NOT_FOUND');
      expect(await status(a.id)).toBe('AWAITING_RESULTS');
    });

    it('another doctor gets 404 and cannot act on the consultation', async () => {
      const a = await setup();
      const other = await newDoctor();
      const rid = (await requestTests(a).expect(201)).body.testRequest.id;
      const doc = (await upload(a.token, `${P(a.id)}/test-requests/${rid}/results`, makePdf()).expect(201)).body;
      for (const r of await Promise.all([
        http().get(D(a.id)).set(auth(other.doctorToken)),
        http().get(`${D(a.id)}/timeline`).set(auth(other.doctorToken)),
        http().get(`${D(a.id)}/documents/${doc.id}`).set(auth(other.doctorToken)),
        http().post(`${D(a.id)}/test-requests`).set(auth(other.doctorToken)).send({ items: [{ name: 'X-ray' }] }),
        http().post(`${D(a.id)}/test-requests/${rid}/cancel`).set(auth(other.doctorToken)).send({}),
        http().post(`${D(a.id)}/test-requests/${rid}/review`).set(auth(other.doctorToken)),
        http().post(`${D(a.id)}/close`).set(auth(other.doctorToken)).send({ type: 'END' }),
      ])) expect(r.status).toBe(404);
      expect(await status(a.id)).toBe('AWAITING_RESULTS');
      expect(await prisma.testRequest.count({ where: { consultationId: a.id } })).toBe(1);
    });

    it('patients cannot use doctor endpoints, doctors cannot use patient endpoints, anonymous users nothing', async () => {
      const s = await setup();
      await requestTests({ ...s, doctorToken: s.token }).expect(403);
      await http().post(`${D(s.id)}/close`).set(auth(s.token)).send({ type: 'END' }).expect(403);
      await http().get(`${api}/doctors/me/consultations`).set(auth(s.token)).expect(403);
      await http().put(`${P(s.id)}/submission`).set(auth(s.doctorToken)).send({ problem: 'Doctor text' }).expect(403);
      await http().get(D(s.id)).expect(401);
      await http().get(`${P(s.id)}/timeline`).expect(401);
      expect(await status(s.id)).toBe('ACTIVE');
    });

    it('clients can never send a status', async () => {
      const s = await setup();
      const r = await http().put(`${P(s.id)}/submission`).set(auth(s.token)).send({ problem: 'Fever', status: 'CLOSED_DOCTOR' }).expect(400);
      expect(JSON.stringify(r.body)).toMatch(/status/);
      await http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type: 'CLOSED_AUTO' }).expect(400);
      expect(await status(s.id)).toBe('ACTIVE');
    });
  });

  // ==================================================================================================== files
  describe('patient documents', () => {
    it('validates files and enforces the per-consultation limit', async () => {
      const s = await setup();
      expect((await upload(s.token, `${P(s.id)}/documents`, EXE_BYTES, 'virus.pdf').expect(400)).body.code).toBe('UNSUPPORTED_FILE_TYPE');
      expect((await upload(s.token, `${P(s.id)}/documents`, makeScriptedPdf()).expect(400)).body.code).toBe('ACTIVE_CONTENT_NOT_ALLOWED');
      expect((await upload(s.token, `${P(s.id)}/documents`, makePdf(), 'scan.png', 'image/png').expect(400)).body.code).toBe('FILE_TYPE_MISMATCH');
      await http().post(`${P(s.id)}/documents`).set(auth(s.token)).expect(400).expect((r) => expect(r.body.code).toBe('FILE_REQUIRED'));
      for (let i = 0; i < 5; i++) await upload(s.token, `${P(s.id)}/documents`, makePdf(`page ${i}`)).expect(201);
      expect((await upload(s.token, `${P(s.id)}/documents`, makePdf()).expect(409)).body.code).toBe('DOCUMENT_LIMIT_REACHED');
      expect(await prisma.storedFile.count({ where: { patientId: s.patientId } })).toBe(5);
      const own = (await http().get(P(s.id)).set(auth(s.token))).body.documents[0];
      const got = await http().get(`${P(s.id)}/documents/${own.id}`).set(auth(s.token)).expect(200);
      expect(got.headers['content-type']).toBe('application/pdf');
    });

    it('a flagged file is hidden from the doctor until the patient confirms it (UPL-03)', async () => {
      const s = await setup();
      const rid = (await requestTests(s).expect(201)).body.testRequest.id;
      checker.verdict = 'FLAGGED';
      const doc = (await upload(s.token, `${P(s.id)}/test-requests/${rid}/results`, makePng(), 'photo.png', 'image/png').expect(201)).body;
      expect(doc).toMatchObject({ contentCheck: 'FLAGGED', needsRelevanceConfirmation: true });
      expect((await http().get(D(s.id)).set(auth(s.doctorToken))).body.testRequests[0].documents).toHaveLength(0);
      await http().get(`${D(s.id)}/documents/${doc.id}`).set(auth(s.doctorToken)).expect(404);
      expect((await http().post(`${P(s.id)}/test-requests/${rid}/submit`).set(auth(s.token)).expect(409)).body.code).toBe('RESULTS_REQUIRED');

      await http().post(`${P(s.id)}/documents/${doc.id}/confirm-relevance`).set(auth(s.token)).expect(200)
        .expect((r) => expect(r.body.needsRelevanceConfirmation).toBe(false));
      expect((await http().get(D(s.id)).set(auth(s.doctorToken))).body.testRequests[0].documents).toHaveLength(1);
      await http().get(`${D(s.id)}/documents/${doc.id}`).set(auth(s.doctorToken)).expect(200);
      await http().post(`${P(s.id)}/test-requests/${rid}/submit`).set(auth(s.token)).expect(200);
    });

    it('after closure the patient loses file access; the doctor keeps it for the visibility window only', async () => {
      const s = await setup();
      const doc = (await upload(s.token, `${P(s.id)}/documents`, makePdf()).expect(201)).body;
      await http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type: 'END' }).expect(200);
      expect((await http().get(`${P(s.id)}/documents/${doc.id}`).set(auth(s.token)).expect(409)).body.code).toBe('CONSULTATION_CLOSED');
      await http().get(`${D(s.id)}/documents/${doc.id}`).set(auth(s.doctorToken)).expect(200);

      await prisma.consultation.update({ where: { id: s.id }, data: { closedAt: new Date(Date.now() - 8 * DAY) } });
      await http().get(`${D(s.id)}/documents/${doc.id}`).set(auth(s.doctorToken)).expect(404);
      await http().get(D(s.id)).set(auth(s.doctorToken)).expect(404);
      const closedList = (await http().get(`${api}/doctors/me/consultations?state=closed`).set(auth(s.doctorToken))).body;
      expect(closedList.items.map((c: { id: string }) => c.id)).not.toContain(s.id);
      // The patient's history keeps it.
      const mine = (await http().get(`${api}/patients/me/consultations?state=closed`).set(auth(s.token)).expect(200)).body;
      expect(mine.items.map((c: { id: string }) => c.id)).toContain(s.id);
    });
  });

  // ==================================================================================================== concurrency
  describe('concurrency', () => {
    it('simultaneous closes: exactly one wins, one status change is recorded', async () => {
      const s = await setup();
      const results = await Promise.all(
        ['END', 'NO_ACTION', 'END', 'NO_ACTION', 'END'].map((type) => http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type })),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      results.filter((r) => r.status !== 200).forEach((r) => expect([409]).toContain(r.status));
      const closes = await prisma.consultationEvent.count({ where: { consultationId: s.id, toStatus: { in: ['CLOSED_DOCTOR', 'CLOSED_NO_ACTION'] } } });
      expect(closes).toBe(1);
      expect(await prisma.notification.count({ where: { recipientId: s.patientId, type: 'CONSULTATION_CLOSED' } })).toBe(1);
    });

    it('duplicate result submissions: one succeeds, the rest are refused', async () => {
      const s = await setup();
      const rid = (await requestTests(s).expect(201)).body.testRequest.id;
      await upload(s.token, `${P(s.id)}/test-requests/${rid}/results`, makePdf()).expect(201);
      const results = await Promise.all([0, 1, 2, 3].map(() => http().post(`${P(s.id)}/test-requests/${rid}/submit`).set(auth(s.token))));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      results.filter((r) => r.status !== 200).forEach((r) => expect(r.body.code).toBe('TEST_REQUEST_NOT_OPEN'));
      expect(await prisma.consultationEvent.count({ where: { consultationId: s.id, type: 'TEST_RESULTS_SUBMITTED' } })).toBe(1);
      expect(await prisma.notification.count({ where: { recipientId: s.doctorId, type: 'TEST_RESULTS_SUBMITTED' } })).toBe(1);
    });

    it('close racing a result submission leaves a consistent state', async () => {
      const s = await setup();
      const rid = (await requestTests(s).expect(201)).body.testRequest.id;
      await upload(s.token, `${P(s.id)}/test-requests/${rid}/results`, makePdf()).expect(201);
      const [sub, close] = await Promise.all([
        http().post(`${P(s.id)}/test-requests/${rid}/submit`).set(auth(s.token)),
        http().post(`${D(s.id)}/close`).set(auth(s.doctorToken)).send({ type: 'END' }),
      ]);
      expect(close.status).toBe(200); // closing is always possible while open
      expect(await status(s.id)).toBe('CLOSED_DOCTOR');
      const tr = await prisma.testRequest.findUniqueOrThrow({ where: { id: rid } });
      if (sub.status === 200) expect(tr.status).toBe('RESULTS_SUBMITTED');
      else expect([tr.status, sub.body.code]).toEqual(['CANCELLED', 'CONSULTATION_CLOSED']);
    });
  });

  // ==================================================================================================== auto-close
  describe('auto-close (BR-19)', () => {
    it('closes consultations whose open requests all passed their window, and only those', async () => {
      const expired = await setup();
      const stillWaiting = await setup();
      const mixed = await setup();
      const r1 = (await requestTests(expired).expect(201)).body.testRequest.id;
      await requestTests(stillWaiting).expect(201);
      const m1 = (await requestTests(mixed).expect(201)).body.testRequest.id;
      await requestTests(mixed).expect(201); // a second, newer request still in its window
      const past = new Date(Date.now() - 60_000);
      await prisma.testRequest.updateMany({ where: { id: { in: [r1, m1] } }, data: { dueAt: past } });

      // Too late to upload results for an expired request.
      expect((await upload(expired.token, `${P(expired.id)}/test-requests/${r1}/results`, makePdf()).expect(409)).body.code).toBe('RESULTS_WINDOW_EXPIRED');

      const closed = await workflow.autoCloseExpired();
      expect(closed).toContain(expired.id);
      expect(closed).not.toContain(stillWaiting.id);
      expect(closed).not.toContain(mixed.id);
      const c = await prisma.consultation.findUniqueOrThrow({ where: { id: expired.id }, include: { testRequests: true } });
      expect(c).toMatchObject({ status: 'CLOSED_AUTO', closedByRole: 'SYSTEM', closureReason: 'NO_RESULTS_WITHIN_WINDOW' });
      expect(c.testRequests.map((t) => [t.status, t.cancelReason])).toEqual([['CANCELLED', 'NO_RESULTS_WITHIN_WINDOW']]);
      expect(await prisma.notification.count({ where: { recipientId: expired.patientId, type: 'CONSULTATION_AUTO_CLOSED' } })).toBe(1);
      expect(await status(stillWaiting.id)).toBe('AWAITING_RESULTS');
      expect(await status(mixed.id)).toBe('AWAITING_RESULTS');

      // Running again changes nothing (idempotent).
      expect(await workflow.autoCloseExpired()).not.toContain(expired.id);
      const tl = (await http().get(`${P(expired.id)}/timeline`).set(auth(expired.token))).body;
      expect(tl.filter((e: { toStatus: string }) => e.toStatus === 'CLOSED_AUTO')).toHaveLength(1);
      expect(tl.at(-1)).toMatchObject({ actor: 'SYSTEM', reason: 'NO_RESULTS_WITHIN_WINDOW' });
    });
  });

  // ==================================================================================================== history
  it('the timeline is append-only at the database level', async () => {
    const s = await setup();
    await expect(prisma.$executeRaw`UPDATE consultation_events SET reason = 'tampered' WHERE consultation_id = ${s.id}::uuid`).rejects.toThrow();
    await expect(prisma.$executeRaw`DELETE FROM consultation_events WHERE consultation_id = ${s.id}::uuid`).rejects.toThrow();
    expect(await prisma.consultationEvent.count({ where: { consultationId: s.id } })).toBe(1);
  });

  it('patient list filters by state', async () => {
    const d = await newDoctor();
    const active = await setup({ doctor: d });
    const pending = await setup({ paid: false });
    expect((await http().get(`${api}/patients/me/consultations?state=active`).set(auth(active.token))).body.items.map((c: { id: string }) => c.id)).toEqual([active.id]);
    expect((await http().get(`${api}/patients/me/consultations?state=pending`).set(auth(active.token))).body.total).toBe(0);
    expect((await http().get(`${api}/patients/me/consultations?state=pending`).set(auth(pending.token))).body.items.map((c: { id: string }) => c.id)).toEqual([pending.id]);
    await http().get(`${api}/patients/me/consultations?state=bogus`).set(auth(active.token)).expect(400);
  });
});
