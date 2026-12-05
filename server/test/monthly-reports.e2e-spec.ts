// The Phase 14 trigger is on for this suite (RET-04 then waits for the monthly ZIP). Each test file has its own env copy.
process.env.MONTHLY_REPORT_TRIGGER_ENABLED = 'true';
process.env.RETENTION_DOCTOR_DOCUMENT_DELETION_ENABLED = 'true';

import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FileCategory, StoredFile } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PasswordService } from '../src/auth/password.service';
import { FileStorageService } from '../src/file-storage/file-storage.service';
import { JobType } from '../src/jobs/job-handlers';
import { JobQueueService } from '../src/jobs/job-queue.service';
import { JobWorkerService } from '../src/jobs/job-worker.service';
import { PAYMENT_GATEWAY } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { MonthlyReportService, REPORT_GENERATE_JOB, reportingWindow } from '../src/reports/monthly-report.service';
import { ZipEntry, readZip } from '../src/reports/zip-archive';
import { RetentionEligibilityService } from '../src/retention/retention-eligibility.service';
import { SimulatedRazorpay } from './fixtures/simulated-razorpay';

const api = '/api/v1';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
// A month of its own (2001–2020) so other suites' data never falls into it.
const PERIOD = `${2001 + Math.floor(Math.random() * 20)}-${String(1 + Math.floor(Math.random() * 12)).padStart(2, '0')}`;
const IST = 'Asia/Kolkata';
let n = 0;

describe('Monthly ZIP & reporting (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: FileStorageService;
  let queue: JobQueueService;
  let worker: JobWorkerService;
  let reports: MonthlyReportService;
  const req = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let ownerToken: string;
  let ownerId: string;
  let verifierToken: string;
  const win = reportingWindow(PERIOD, IST);
  const inMonth = (hoursAfterStart: number) => new Date(win.start.getTime() + hoursAfterStart * 3_600_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PAYMENT_GATEWAY).useValue(new SimulatedRazorpay()).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    storage = app.get(FileStorageService);
    queue = app.get(JobQueueService);
    worker = app.get(JobWorkerService);
    reports = app.get(MonthlyReportService);
    const hash = await new PasswordService().hash('Staff-Passw0rd-123');
    const owner = await prisma.staffUser.create({ data: { role: 'OWNER', name: 'Rpt Owner', email: `rpt-owner-${run}@test.local`, passwordHash: hash } });
    const verifier = await prisma.staffUser.create({ data: { role: 'VERIFIER', name: 'Rpt Verifier', email: `rpt-verifier-${run}@test.local`, passwordHash: hash } });
    ownerId = owner.id;
    ownerToken = (await req().post(`${api}/auth/staff/login`).send({ email: owner.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
    verifierToken = (await req().post(`${api}/auth/staff/login`).send({ email: verifier.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
  });
  afterAll(async () => app.close());

  // ------------------------------------------------------------------------------------------- fixtures
  const newDoctor = async () => {
    const res = await req().post(`${api}/auth/doctor/register`).send({
      name: `Report Doctor ${run}`, department: 'General Medicine', mobile: `6${block}${String(++n).padStart(4, '0')}`, email: `rd${n}@example.com`,
      registrationNumber: `RPT-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    return { token: res.body.tokens.accessToken as string, id: res.body.doctor.id as string };
  };
  const newPatient = () => prisma.patient.create({ data: { mobile: `5${block}${String(++n).padStart(4, '0')}`, name: 'Report Patient' } });
  const consultation = (doctorId: string, patientId: string, closedAt: Date | null) =>
    prisma.consultation.create({
      data: closedAt
        ? { doctorId, patientId, publicId: `RPT-${run}-${++n}`, status: 'CLOSED_DOCTOR', activatedAt: new Date(closedAt.getTime() - 86_400_000), closedAt }
        : { doctorId, patientId, publicId: `RPT-${run}-${++n}`, status: 'ACTIVE', activatedAt: inMonth(1) },
    });
  const storeFile = async (category: FileCategory, body: string, owner: { patientId?: string; doctorId?: string }): Promise<StoredFile> => {
    const data = Buffer.from(body);
    const key = await storage.putObject(category, data, 'pdf', 'application/pdf');
    return prisma.storedFile.create({ data: { category, storageProvider: storage.providerName, storageKey: key, mimeType: 'application/pdf', sizeBytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), ...owner } });
  };
  /** An issued prescription with `versions` versions; the last one with a Hindi copy when `translated`. */
  const prescribe = async (c: { id: string; doctorId: string; patientId: string }, versions: number, translated = false, generatedAt = new Date()) => {
    const doc = await prisma.patientDocument.create({ data: { patientId: c.patientId, consultationId: c.id, source: 'DOCTOR_GENERATED', category: 'PRESCRIPTION_DOCUMENT', title: 'Prescription', createdByRole: 'DOCTOR', createdById: c.doctorId } });
    const p = await prisma.prescription.create({ data: { consultationId: c.id, doctorId: c.doctorId, currentVersion: versions, documentId: doc.id } });
    const files: StoredFile[] = [];
    let docVersionNo = 0;
    for (let v = 1; v <= versions; v++) {
      const f = await storeFile('DOCTOR_GENERATED_DOCUMENT', `%PDF-1.4 rx ${c.id} v${v}`, { patientId: c.patientId });
      const dv = await prisma.patientDocumentVersion.create({ data: { documentId: doc.id, versionNo: ++docVersionNo, storedFileId: f.id, uploadedByRole: 'DOCTOR', uploadedById: c.doctorId, createdAt: generatedAt } });
      files.push(f);
      let translatedVersionId: string | null = null;
      if (translated && v === versions) {
        const tf = await storeFile('DOCTOR_GENERATED_DOCUMENT', `%PDF-1.4 rx hi ${c.id} v${v}`, { patientId: c.patientId });
        translatedVersionId = (await prisma.patientDocumentVersion.create({ data: { documentId: doc.id, versionNo: ++docVersionNo, storedFileId: tf.id, uploadedByRole: 'DOCTOR', uploadedById: c.doctorId, createdAt: generatedAt } })).id;
        files.push(tf);
      }
      await prisma.prescriptionVersion.create({
        data: {
          prescriptionId: p.id, versionNo: v, content: {}, contentSha256: 'x'.repeat(64), header: {}, amendmentReason: v > 1 ? 'dose change' : null, issuedById: c.doctorId,
          issuedAt: generatedAt, documentVersionId: dv.id, patientLanguage: translated ? 'hi' : 'en', translationStatus: translatedVersionId ? 'RENDERED' : 'NOT_NEEDED', translatedVersionId,
        },
      });
    }
    return files;
  };
  const pay = async (c: { id: string; doctorId: string; patientId: string; publicId: string | null }, paise: number, paidAt: Date) => {
    const p = await prisma.payment.create({
      data: { reference: `pay_${run}_${++n}`, consultationId: c.id, patientId: c.patientId, amountPaise: paise, status: 'CAPTURED', gateway: 'razorpay', gatewayOrderId: `order_${run}_${n}`, gatewayPaymentId: `pay_rzp_${run}_${n}`, paidAt },
    });
    await prisma.ledgerEntry.create({
      data: { consultationId: c.id, paymentId: p.id, consultationPublicId: c.publicId!, doctorId: c.doctorId, patientId: c.patientId, amountPaise: paise, currency: 'INR', gateway: 'razorpay', gatewayOrderId: p.gatewayOrderId!, gatewayPaymentId: p.gatewayPaymentId!, paidAt },
    });
    return p;
  };
  const reportOf = (doctorId: string) => prisma.monthlyReport.findUnique({ where: { doctorId_period: { doctorId, period: PERIOD } } });
  const ctx = (attempt = 1, maxAttempts = 5) => ({ jobId: '00000000-0000-0000-0000-000000000000', attempt, maxAttempts, correlationId: 't', signal: new AbortController().signal });
  /** Run queued generation jobs until the one for `reportId` has run. */
  const runJobFor = async (reportId: string) => {
    for (let i = 0; i < 500; i++) {
      // an earlier drain may already have run it (jobs are claimed in queue order)
      const ran = await prisma.backgroundJob.findFirst({ where: { type: REPORT_GENERATE_JOB, payload: { path: ['reportId'], equals: reportId }, status: { in: ['COMPLETED', 'DEAD_LETTER'] } }, orderBy: { createdAt: 'desc' } });
      if (ran) return ran;
      const job = await queue.claimNext(worker.workerId, [REPORT_GENERATE_JOB]);
      if (!job) throw new Error('no generation job');
      await worker.execute(job);
      if ((job.payload as { reportId: string }).reportId === reportId) return prisma.backgroundJob.findUniqueOrThrow({ where: { id: job.id } });
    }
    throw new Error('job not reached');
  };
  const download = async (path: string, token: string) => {
    const res = await req().get(path).set(auth(token)).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    return res;
  };
  const entries = (zip: Buffer) => new Map(readZip(zip).map((e: ZipEntry) => [e.name, e.data]));

  // ------------------------------------------------------------------------------------------- the scenario
  let A: { token: string; id: string };
  let B: { token: string; id: string };
  let idle: { token: string; id: string };
  let rejected: { token: string; id: string };
  let aFiles: StoredFile[];
  let aUpload: StoredFile;
  let aPaid: { reference: string };
  let aConsultationRef: string;

  beforeAll(async () => {
    [A, B, idle, rejected] = [await newDoctor(), await newDoctor(), await newDoctor(), await newDoctor()];
    await prisma.doctor.update({ where: { id: rejected.id }, data: { nmcStatus: 'REJECTED' } });
    const p = await newPatient();
    // Doctor A: two consultations closed in the month (one at the very end), one closed just after, one still active.
    const c1 = await consultation(A.id, p.id, inMonth(24 * 10));
    aConsultationRef = c1.publicId!;
    aFiles = await prescribe(c1, 2, true);
    aPaid = await pay(c1, 50_000, inMonth(24 * 9));
    aUpload = await storeFile('PATIENT_SUPPORTING_DOCUMENT', '%PDF-1.4 patient upload', { patientId: p.id });
    await prisma.consultationDocument.create({ data: { consultationId: c1.id, storedFileId: aUpload.id, kind: 'SUPPORTING', uploadedById: p.id, contentCheck: 'NOT_CHECKED' } });
    const c2 = await consultation(A.id, p.id, new Date(win.end.getTime() - 60_000)); // 23:59 on the last day
    await prescribe(c2, 1);
    await pay(c2, 75_050, inMonth(24 * 20));
    const after = await consultation(A.id, p.id, new Date(win.end.getTime() + 60_000)); // 00:01 next month
    await prescribe(after, 1);
    await pay(after, 99_900, inMonth(24 * 21));
    const before = await consultation(A.id, p.id, new Date(win.start.getTime() - 60_000));
    await prescribe(before, 1);
    await consultation(A.id, p.id, null);
    // Doctor B: one consultation in the month. The rejected doctor: one too (never reported).
    const b1 = await consultation(B.id, p.id, inMonth(48));
    await prescribe(b1, 1);
    await pay(b1, 30_000, inMonth(40));
    const r1 = await consultation(rejected.id, p.id, inMonth(48));
    await prescribe(r1, 1);
    // idle: only an active consultation
    await consultation(idle.id, p.id, null);
  });

  it('trigger: one report per eligible doctor; idle and rejected doctors get nothing; a re-run creates nothing new', async () => {
    const first = await reports.generate(PERIOD, ctx());
    expect(first.summary).toMatchObject({ period: PERIOD });
    expect(await reportOf(A.id)).toMatchObject({ status: 'PENDING', timezone: IST });
    expect(await reportOf(B.id)).toMatchObject({ status: 'PENDING' });
    expect(await reportOf(idle.id)).toBeNull();
    expect(await reportOf(rejected.id)).toBeNull();
    const jobsBefore = await prisma.backgroundJob.count({ where: { type: REPORT_GENERATE_JOB, idempotencyKey: { startsWith: `monthly-report:${(await reportOf(A.id))!.id}` } } });
    await reports.generate(PERIOD, ctx());
    expect(await prisma.monthlyReport.count({ where: { doctorId: A.id, period: PERIOD } })).toBe(1);
    expect(await prisma.backgroundJob.count({ where: { type: REPORT_GENERATE_JOB, idempotencyKey: { startsWith: `monthly-report:${(await reportOf(A.id))!.id}` } } })).toBe(jobsBefore);
    expect(jobsBefore).toBe(1);
    // a month that has not ended is refused
    await expect(reports.generate('2999-01', ctx())).rejects.toMatchObject({ code: 'PERIOD_NOT_CLOSED' });
  });

  it('builds a verified archive with only the doctor’s own documents and verified payments', async () => {
    const rep = (await reportOf(A.id))!;
    const job = await runJobFor(rep.id);
    expect(job.status).toBe('COMPLETED');
    const done = (await reportOf(A.id))!;
    expect(done).toMatchObject({ status: 'GENERATED', consultationCount: 2, documentCount: 4, missingDocumentCount: 0, paymentCount: 2, totalPaise: 125_050, deliveryStatus: 'QUEUED' });
    const file = await prisma.storedFile.findUniqueOrThrow({ where: { id: done.archiveFileId! } });
    expect(file).toMatchObject({ category: 'MONTHLY_REPORT_ARCHIVE', doctorId: A.id, status: 'ACTIVE', sha256: done.archiveSha256 });
    expect(done.archiveName).toBe(`MeraApnaDoc_Doctor_${A.id.replace(/-/g, '').slice(0, 10).toUpperCase()}_${PERIOD}.zip`);

    const res = await download(`${api}/doctors/me/monthly-reports/${done.id}/download`, A.token);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/zip');
    expect(res.headers['cache-control']).toContain('no-store');
    expect(createHash('sha256').update(res.body as Buffer).digest('hex')).toBe(done.archiveSha256);
    const z = entries(res.body as Buffer);
    const names = [...z.keys()];
    const folder = `Consultation_Reports/Consultation_${aConsultationRef}`;
    expect(names).toEqual(expect.arrayContaining(['README.pdf', 'Payment_Reports/Payment_Ledger.csv', 'Payment_Reports/Consultations.csv', 'Metadata/Report_Manifest.json', `${folder}/Prescription_v1.pdf`, `${folder}/Prescription_v2.pdf`, `${folder}/Prescription_v2_hi.pdf`]));
    expect(names).toHaveLength(8);
    expect(z.get(`${folder}/Prescription_v2_hi.pdf`)!.toString()).toContain('rx hi');
    // patient uploads never included; other doctors' and out-of-period consultations never included
    const all = Buffer.concat([...z.values()]).toString('latin1');
    expect(all).not.toContain('patient upload');
    const ledger = z.get('Payment_Reports/Payment_Ledger.csv')!.toString('utf8');
    expect(ledger).toContain(`${aPaid.reference},${aConsultationRef},`);
    expect(ledger).toContain('500.00');
    expect(ledger).toContain('750.50');
    expect(ledger).not.toContain('999.00'); // closed next month
    expect(ledger).toMatch(/TOTAL,,,1250\.50,,INR/);
    const manifest = JSON.parse(z.get('Metadata/Report_Manifest.json')!.toString());
    expect(manifest).toMatchObject({ schema: 'meraapnadoc.monthly-report/1', period: PERIOD, timezone: IST, counts: { consultations: 2, documents: 4, payments: 2, totalPaise: 125_050 } });
    for (const d of manifest.documents) expect(createHash('sha256').update(z.get(d.path)!).digest('hex')).toBe(d.sha256);
    expect(JSON.stringify(manifest)).not.toContain(aFiles[0].storageKey);
    expect(JSON.stringify(manifest)).not.toContain('Report Patient');

    // doctor B's archive has none of A's data
    await runJobFor((await reportOf(B.id))!.id);
    const b = (await reportOf(B.id))!;
    const bz = entries((await download(`${api}/doctors/me/monthly-reports/${b.id}/download`, B.token)).body as Buffer);
    expect([...bz.keys()].some((k) => k.includes(aConsultationRef))).toBe(false);
    expect(bz.get('Payment_Reports/Payment_Ledger.csv')!.toString()).not.toContain(aPaid.reference);
  });

  it('notifies the doctor and every active owner once; delivery follows the email outbox', async () => {
    const rep = (await reportOf(A.id))!;
    const deliveries = await prisma.monthlyReportDelivery.findMany({ where: { reportId: rep.id } });
    expect(deliveries.find((d) => d.recipientRole === 'DOCTOR' && d.recipientId === A.id)).toBeTruthy();
    expect(deliveries.find((d) => d.recipientRole === 'OWNER' && d.recipientId === ownerId)).toBeTruthy();
    const notes = await prisma.notification.findMany({ where: { type: 'MONTHLY_ZIP_READY', recipientId: A.id } });
    expect(notes).toHaveLength(1);
    expect(notes[0].body).not.toMatch(/Report Patient|prescription content/i);
    // re-running the job does nothing (no second archive, no second notification)
    expect((await reports.generateOne(rep.id, ctx())).outcome).toBe('ALREADY_DONE');
    expect(await prisma.notification.count({ where: { type: 'MONTHLY_ZIP_READY', recipientId: A.id } })).toBe(1);

    // EMAIL_PROVIDER=none in tests → emails are SKIPPED; simulate provider results to check the state machine.
    const ids = deliveries.map((d) => d.emailOutboxId!).filter(Boolean);
    expect(ids.length).toBe(deliveries.length);
    await prisma.emailOutbox.updateMany({ where: { id: { in: ids } }, data: { status: 'SENT', sentAt: new Date() } });
    const b = (await reportOf(B.id))!;
    const bIds = (await prisma.monthlyReportDelivery.findMany({ where: { reportId: b.id } })).map((d) => d.emailOutboxId!);
    await prisma.emailOutbox.updateMany({ where: { id: bIds[0] }, data: { status: 'FAILED' } });
    await prisma.emailOutbox.updateMany({ where: { id: { in: bIds.slice(1) } }, data: { status: 'SENT', sentAt: new Date() } });
    await reports.syncDeliveries(10_000);
    expect(await reportOf(A.id)).toMatchObject({ deliveryStatus: 'DELIVERED' });
    expect(await prisma.auditLog.count({ where: { targetId: rep.id, action: 'MONTHLY_REPORT_DELIVERED' } })).toBe(1);
    expect(await reportOf(B.id)).toMatchObject({ deliveryStatus: 'PARTIAL', status: 'GENERATED' }); // the archive is untouched
    expect(await prisma.auditLog.count({ where: { targetId: b.id, action: 'MONTHLY_REPORT_DELIVERY_FAILED' } })).toBe(1);
  });

  it('access control: own reports only; owner sees all; verifier and anonymous refused; downloads audited', async () => {
    const a = (await reportOf(A.id))!;
    const list = await req().get(`${api}/doctors/me/monthly-reports`).set(auth(A.token)).expect(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).toContain(a.id);
    expect(JSON.stringify(list.body)).not.toContain('storage');
    await req().get(`${api}/doctors/me/monthly-reports/${a.id}`).set(auth(B.token)).expect(404);
    await req().get(`${api}/doctors/me/monthly-reports/${a.id}/download`).set(auth(B.token)).expect(404);
    await req().get(`${api}/doctors/me/monthly-reports/${a.id}/download`).expect(401);
    await req().get(`${api}/admin/monthly-reports`).set(auth(verifierToken)).expect(403);
    await req().get(`${api}/admin/monthly-reports/${a.id}/download`).set(auth(verifierToken)).expect(403);
    await req().get(`${api}/admin/monthly-reports`).set(auth(A.token)).expect(403);

    const owned = await req().get(`${api}/admin/monthly-reports?period=${PERIOD}&pageSize=100`).set(auth(ownerToken)).expect(200);
    expect(owned.body.items.map((r: { doctorId: string }) => r.doctorId)).toEqual(expect.arrayContaining([A.id, B.id]));
    const detail = await req().get(`${api}/admin/monthly-reports/${a.id}`).set(auth(ownerToken)).expect(200);
    expect(detail.body.deliveries.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(detail.body)).not.toMatch(/storageKey|monthly-reports\/\d{4}/);
    const res = await download(`${api}/admin/monthly-reports/${a.id}/download`, ownerToken);
    expect(res.status).toBe(200);
    const audits = await prisma.auditLog.findMany({ where: { targetId: a.id, action: 'MONTHLY_REPORT_DOWNLOADED' } });
    expect(audits.map((x) => x.actorRole).sort()).toEqual(['DOCTOR', 'OWNER']);
  });

  it('missing, deleted and held documents are listed in the manifest, never silently dropped', async () => {
    const d = await newDoctor();
    const p = await newPatient();
    const c1 = await consultation(d.id, p.id, inMonth(30));
    const [f1] = await prescribe(c1, 1);
    const c2 = await consultation(d.id, p.id, inMonth(31));
    const [f2] = await prescribe(c2, 1);
    const c3 = await consultation(d.id, p.id, inMonth(32));
    await prescribe(c3, 1);
    await prisma.storedFile.update({ where: { id: f1.id }, data: { status: 'DELETED', deletedAt: new Date() } });
    await storage.removeObjectKeepRecord(f2); // object vanished out of band
    await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'CONSULTATION', targetId: c3.id, reason: 'Hold for the report test' }).expect(201);
    await reports.generate(PERIOD, ctx());
    const rep = (await reportOf(d.id))!;
    await reports.generateOne(rep.id, ctx());
    const done = (await reportOf(d.id))!;
    expect(done).toMatchObject({ status: 'GENERATED', consultationCount: 3, documentCount: 0, missingDocumentCount: 3 });
    const z = entries((await download(`${api}/doctors/me/monthly-reports/${done.id}/download`, d.token)).body as Buffer);
    const manifest = JSON.parse(z.get('Metadata/Report_Manifest.json')!.toString());
    expect(manifest.notIncluded.map((m: { reason: string }) => m.reason).sort()).toEqual(['DELETED', 'MISSING_OBJECT', 'WITHHELD_LEGAL_HOLD']);
  });

  it('crash after upload but before the database update: the next attempt cleans up and completes once', async () => {
    const d = await newDoctor();
    const p = await newPatient();
    await prescribe(await consultation(d.id, p.id, inMonth(50)), 1);
    await reports.generate(PERIOD, ctx());
    const rep = (await reportOf(d.id))!;
    const original = prisma.$transaction.bind(prisma) as (...a: unknown[]) => Promise<unknown>;
    let calls = 0;
    const spy = jest.spyOn(prisma, '$transaction').mockImplementation(((...args: unknown[]) => (++calls === 2 ? Promise.reject(new Error('connection lost')) : original(...args))) as never);
    await expect(reports.generateOne(rep.id, ctx(1))).rejects.toThrow('connection lost');
    spy.mockRestore();
    const failed = (await reportOf(d.id))!;
    expect(failed).toMatchObject({ status: 'PENDING', failureReason: 'Error: connection lost', pendingArchiveKey: null });
    expect((await reports.generateOne(rep.id, ctx(2))).outcome).toBe('DONE');
    expect(await prisma.storedFile.count({ where: { doctorId: d.id, category: 'MONTHLY_REPORT_ARCHIVE' } })).toBe(1);
    expect(await prisma.notification.count({ where: { type: 'MONTHLY_ZIP_READY', recipientId: d.id } })).toBe(1);
  });

  it('storage failure: retried, FAILED after the last attempt, owner regenerates, and it succeeds', async () => {
    const d = await newDoctor();
    const p = await newPatient();
    await prescribe(await consultation(d.id, p.id, inMonth(60)), 1);
    await reports.generate(PERIOD, ctx());
    const rep = (await reportOf(d.id))!;
    const spy = jest.spyOn(storage, 'putAt').mockRejectedValue(new Error('bucket unavailable'));
    await expect(reports.generateOne(rep.id, ctx(1, 2))).rejects.toThrow('bucket unavailable');
    expect(await reportOf(d.id)).toMatchObject({ status: 'PENDING' });
    await expect(reports.generateOne(rep.id, ctx(2, 2))).rejects.toThrow('bucket unavailable');
    expect(await reportOf(d.id)).toMatchObject({ status: 'FAILED', failureReason: 'Error: bucket unavailable' });
    expect(await prisma.auditLog.count({ where: { targetId: rep.id, action: 'MONTHLY_REPORT_GENERATION_FAILED' } })).toBe(2);
    spy.mockRestore();
    await req().get(`${api}/doctors/me/monthly-reports/${rep.id}/download`).set(auth(d.token)).expect(409);
    await req().post(`${api}/admin/monthly-reports/${rep.id}/regenerate`).set(auth(ownerToken)).expect(200);
    await req().post(`${api}/admin/monthly-reports/${rep.id}/regenerate`).set(auth(ownerToken)).expect(409);
    const job = await runJobFor(rep.id);
    expect(job.status).toBe('COMPLETED');
    expect(await reportOf(d.id)).toMatchObject({ status: 'GENERATED', failureReason: null });
  });

  it('two workers on the same report: one builds it, the other backs off', async () => {
    const d = await newDoctor();
    const p = await newPatient();
    await prescribe(await consultation(d.id, p.id, inMonth(70)), 1);
    await reports.generate(PERIOD, ctx());
    const rep = (await reportOf(d.id))!;
    const results = await Promise.allSettled([reports.generateOne(rep.id, ctx()), reports.generateOne(rep.id, ctx())]);
    expect(results.filter((r) => r.status === 'fulfilled' && r.value.outcome === 'DONE')).toHaveLength(1);
    expect(await prisma.storedFile.count({ where: { doctorId: d.id, category: 'MONTHLY_REPORT_ARCHIVE' } })).toBe(1);
    expect(await reportOf(d.id)).toMatchObject({ status: 'GENERATED' });
  });

  it('owner backfill runs through the Phase 12 trigger; a month that has not ended is refused', async () => {
    await req().post(`${api}/admin/monthly-reports/runs`).set(auth(ownerToken)).send({ period: '2999-01' }).expect(409);
    await req().post(`${api}/admin/monthly-reports/runs`).set(auth(ownerToken)).send({ period: 'nope' }).expect(400);
    await req().post(`${api}/admin/monthly-reports/runs`).set(auth(verifierToken)).send({ period: PERIOD }).expect(403);
    const res = await req().post(`${api}/admin/monthly-reports/runs`).set(auth(ownerToken)).send({ period: PERIOD }).expect(202);
    const job = await prisma.backgroundJob.findUniqueOrThrow({ where: { id: res.body.jobId } });
    expect(job).toMatchObject({ type: JobType.MONTHLY_REPORT_TRIGGER, payload: { period: PERIOD, timezone: IST } });
    expect(await prisma.auditLog.count({ where: { targetId: PERIOD, action: 'MONTHLY_REPORT_RUN_REQUESTED' } })).toBeGreaterThanOrEqual(1);
  });

  it('RET-04 waits until the doctor’s monthly ZIP for the closure month exists', async () => {
    const eligibility = app.get(RetentionEligibilityService);
    const d = await newDoctor();
    const p = await newPatient();
    const c = await consultation(d.id, p.id, inMonth(80));
    const [f] = await prescribe(c, 1, false, inMonth(79)); // generated long ago (the test month is years back)
    expect(await eligibility.evaluate(f.id, 'RET-04')).toMatchObject({ eligible: false, reason: 'AWAITING_MONTHLY_REPORT' });
    await reports.generate(PERIOD, ctx());
    await reports.generateOne((await reportOf(d.id))!.id, ctx());
    expect(await eligibility.evaluate(f.id, 'RET-04')).toMatchObject({ eligible: true, reason: 'ELIGIBLE' });
  });

  it('report and delivery history cannot be deleted', async () => {
    const a = (await reportOf(A.id))!;
    await expect(prisma.monthlyReport.delete({ where: { id: a.id } })).rejects.toThrow();
    await expect(prisma.monthlyReportDelivery.deleteMany({ where: { reportId: a.id } })).rejects.toThrow();
    await expect(prisma.$executeRaw`UPDATE monthly_reports SET status = 'GENERATED', archive_file_id = NULL WHERE id = ${a.id}::uuid`).rejects.toThrow();
  });
});
