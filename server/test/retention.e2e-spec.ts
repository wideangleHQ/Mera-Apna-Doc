// RET-03 must be switched on for this suite only (jest gives each test file its own copy of process.env).
process.env.RETENTION_MEDIA_DELETION_ENABLED = 'true';
process.env.RETENTION_DOCTOR_DOCUMENT_DELETION_ENABLED = 'true';
process.env.RETENTION_SCAN_BATCH = '5000';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FileCategory, RetentionDeletionStatus, StoredFile } from '@prisma/client';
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
import { AUDIT_PRUNE_JOB, AuditRetentionService } from '../src/retention/audit-retention.service';
import { RETENTION_SCAN_JOB, RetentionExecutionService } from '../src/retention/retention-execution.service';
import { RetentionPolicyService } from '../src/retention/retention-policy.service';
import { SimulatedRazorpay } from './fixtures/simulated-razorpay';

const api = '/api/v1';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
const DAY = 86_400_000;
let n = 0;

describe('Data retention & deletion (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let queue: JobQueueService;
  let worker: JobWorkerService;
  let storage: FileStorageService;
  let retention: RetentionExecutionService;
  let policies: RetentionPolicyService;
  const req = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let ownerToken: string;
  let verifierToken: string;
  let doctorToken: string;
  let doctorId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PAYMENT_GATEWAY).useValue(new SimulatedRazorpay()).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    queue = app.get(JobQueueService);
    worker = app.get(JobWorkerService);
    storage = app.get(FileStorageService);
    retention = app.get(RetentionExecutionService);
    policies = app.get(RetentionPolicyService);

    const hash = await new PasswordService().hash('Staff-Passw0rd-123');
    const owner = await prisma.staffUser.create({ data: { role: 'ADMIN', name: 'Ret Owner', email: `ret-owner-${run}@test.local`, passwordHash: hash } });
    const verifier = await prisma.staffUser.create({ data: { role: 'VERIFIER', name: 'Ret Verifier', email: `ret-verifier-${run}@test.local`, passwordHash: hash } });
    ownerToken = (await req().post(`${api}/auth/staff/login`).send({ email: owner.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
    verifierToken = (await req().post(`${api}/auth/staff/login`).send({ email: verifier.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
    const doc = await req().post(`${api}/auth/doctor/register`).send({
      name: `Ret Doctor ${run}`, department: 'General Medicine', mobile: `8${block}${String(++n).padStart(4, '0')}`, email: 'rd@example.com',
      registrationNumber: `RET-${run}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    doctorToken = doc.body.tokens.accessToken;
    doctorId = doc.body.doctor.id;
  });
  afterAll(async () => app.close());

  // ------------------------------------------------------------------------------------------- fixtures
  const newPatient = () => prisma.patient.create({ data: { mobile: `7${block}${String(++n).padStart(4, '0')}`, name: 'Ret Patient' } });
  const newConsultation = async (patientId: string, closedDaysAgo: number | null) =>
    prisma.consultation.create({
      data: closedDaysAgo === null
        ? { doctorId, patientId, status: 'ACTIVE', activatedAt: new Date() }
        : { doctorId, patientId, status: 'CLOSED_DOCTOR', activatedAt: new Date(Date.now() - (closedDaysAgo + 1) * DAY), closedAt: new Date(Date.now() - closedDaysAgo * DAY) },
    });
  const newFile = async (patientId: string, category: FileCategory = FileCategory.PATIENT_SUPPORTING_DOCUMENT): Promise<StoredFile> => {
    const key = await storage.putObject(category, Buffer.from(`media ${run} ${++n}`), 'pdf', 'application/pdf');
    return prisma.storedFile.create({ data: { category, storageProvider: storage.providerName, storageKey: key, mimeType: 'application/pdf', sizeBytes: 20, sha256: 'x'.repeat(64), patientId } });
  };
  const attach = (consultationId: string, fileId: string, patientId: string, libraryVersionId?: string) =>
    prisma.consultationDocument.create({ data: { consultationId, storedFileId: fileId, kind: 'SUPPORTING', uploadedById: patientId, contentCheck: 'NOT_CHECKED', libraryVersionId } });
  /** A closed consultation with one media file, closed `days` ago. */
  const media = async (days: number | null = 10) => {
    const p = await newPatient();
    const c = await newConsultation(p.id, days);
    const f = await newFile(p.id);
    await attach(c.id, f.id, p.id);
    return { patient: p, consultation: c, file: f };
  };
  /** A doctor-generated document (prescription PDF) with versions generated `versionsDaysAgo`, in a consultation closed `closedDaysAgo`. */
  const generated = async (closedDaysAgo: number | null, versionsDaysAgo: number[]) => {
    const p = await newPatient();
    const c = await newConsultation(p.id, closedDaysAgo);
    const doc = await prisma.patientDocument.create({ data: { patientId: p.id, consultationId: c.id, source: 'DOCTOR_GENERATED', category: 'PRESCRIPTION_DOCUMENT', title: 'Prescription', createdByRole: 'DOCTOR', createdById: doctorId } });
    const files: StoredFile[] = [];
    let no = 0;
    for (const d of versionsDaysAgo) {
      const f = await newFile(p.id, FileCategory.DOCTOR_GENERATED_DOCUMENT);
      await prisma.patientDocumentVersion.create({ data: { documentId: doc.id, versionNo: ++no, storedFileId: f.id, uploadedByRole: 'DOCTOR', uploadedById: doctorId, createdAt: new Date(Date.now() - d * DAY) } });
      files.push(f);
    }
    return { patient: p, consultation: c, files };
  };
  const recordFor = (fileId: string, policyId: string) => prisma.retentionDeletion.findUnique({ where: { storedFileId_policyId: { storedFileId: fileId, policyId } } });
  const record = (fileId: string) => prisma.retentionDeletion.findUnique({ where: { storedFileId_policyId: { storedFileId: fileId, policyId: 'RET-03' } } });
  const file = (id: string) => prisma.storedFile.findUniqueOrThrow({ where: { id } });
  /** Run due retention-delete jobs until the one for `fileId` has run. */
  const runDeletion = async (fileId: string) => {
    for (let i = 0; i < 500; i++) {
      const job = await queue.claimNext(worker.workerId, [JobType.FILES_RETENTION_DELETE]);
      if (!job) throw new Error(`no deletion job for ${fileId}`);
      await worker.execute(job);
      if ((job.payload as { fileId: string }).fileId === fileId) return prisma.backgroundJob.findUniqueOrThrow({ where: { id: job.id } });
    }
    throw new Error('deletion job not reached');
  };
  const ctx = (attempt = 1, maxAttempts = 5) => ({ jobId: '00000000-0000-0000-0000-000000000000', attempt, maxAttempts, correlationId: 't', signal: new AbortController().signal });

  // ------------------------------------------------------------------------------------------- policy & config
  it('RET-03 and RET-04 delete files, RET-11 prunes audit; the hourly scan and daily prune are scheduled', async () => {
    expect(policies.activeDeletionPolicies().map((p) => p.id)).toEqual(['RET-03', 'RET-04']);
    const res = await req().get(`${api}/admin/retention/policies`).set(auth(ownerToken)).expect(200);
    expect(res.body.items.filter((p: { deletionEnabled: boolean }) => p.deletionEnabled).map((p: { id: string }) => p.id).sort()).toEqual(['RET-03', 'RET-04', 'RET-11']);
    const schedules = await req().get(`${api}/admin/jobs/schedules`).set(auth(ownerToken)).expect(200);
    expect(JSON.stringify(schedules.body)).toContain(RETENTION_SCAN_JOB);
    expect(JSON.stringify(schedules.body)).toContain(AUDIT_PRUNE_JOB);
  });

  it('owner-only: verifier and doctor are refused on every retention endpoint', async () => {
    for (const t of [verifierToken, doctorToken]) {
      await req().get(`${api}/admin/retention/policies`).set(auth(t)).expect(403);
      await req().get(`${api}/admin/retention/deletions`).set(auth(t)).expect(403);
      await req().post(`${api}/admin/retention/holds`).set(auth(t)).send({ targetType: 'PATIENT', targetId: doctorId, reason: 'should never be accepted' }).expect(403);
    }
    await req().get(`${api}/admin/retention/policies`).expect(401);
  });

  // ------------------------------------------------------------------------------------------- happy path
  it('deletes an eligible file: scan → job → object removed → tombstone → download 410, all audited', async () => {
    const { file: f, consultation } = await media(10);
    const scan = await retention.scan();
    expect(scan.policies).toEqual(['RET-03', 'RET-04']);
    const rec = await record(f.id);
    expect(rec).toMatchObject({ status: 'SCHEDULED', policyVersion: 1, round: 1 });
    expect(rec!.context).toMatchObject({ consultationIds: [consultation.id] });

    const job = await runDeletion(f.id);
    expect(job.status).toBe('COMPLETED');
    expect(await record(f.id)).toMatchObject({ status: 'COMPLETED' });
    const after = await file(f.id);
    expect(after.status).toBe('DELETED');
    expect(after.deletedAt).not.toBeNull();
    expect(await storage.objectExists(f)).toBe(false);
    expect(() => storage.openObject(after)).toThrow(expect.objectContaining({ status: 410 }) as unknown as Error);
    // database records stay (CON-01): the consultation document link is kept
    expect(await prisma.consultationDocument.count({ where: { storedFileId: f.id } })).toBe(1);

    const actions = (await prisma.auditLog.findMany({ where: { targetId: f.id }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['RETENTION_DELETION_SCHEDULED', 'RETENTION_DELETION_STARTED', 'FILE_RETENTION_DELETED']));

    // owner views expose ids and states only — never the storage key
    const view = await req().get(`${api}/admin/retention/deletions/${rec!.id}`).set(auth(ownerToken)).expect(200);
    expect(view.body.status).toBe('COMPLETED');
    expect(JSON.stringify(view.body)).not.toContain(f.storageKey);
  });

  it('a second scan and a duplicate job do not delete twice', async () => {
    const { file: f } = await media(10);
    await retention.scan();
    await retention.scan(); // already decided: no second record / job
    expect(await prisma.backgroundJob.count({ where: { type: JobType.FILES_RETENTION_DELETE, payload: { path: ['fileId'], equals: f.id } } })).toBe(1);
    await runDeletion(f.id);
    const again = await retention.execute(f.id, 'RET_03', ctx());
    expect(again.outcome).toBe('ALREADY_DONE');
    expect(await prisma.auditLog.count({ where: { targetId: f.id, action: 'FILE_RETENTION_DELETED' } })).toBe(1);
  });

  it('concurrent executions of the same deletion finish once', async () => {
    const { file: f } = await media(10);
    const results = await Promise.all([retention.execute(f.id, 'RET_03', ctx()), retention.execute(f.id, 'RET_03', ctx())]);
    expect(results.map((r) => r.outcome).sort()).toEqual(['ALREADY_DONE', 'DONE']);
    expect(await prisma.auditLog.count({ where: { targetId: f.id, action: 'FILE_RETENTION_DELETED' } })).toBe(1);
  });

  // ------------------------------------------------------------------------------------------- not eligible
  it('never deletes files that are not yet due, from open consultations, or outside the policy', async () => {
    const recent = await media(2); // closed 2 days ago — doctor can still see it
    const open = await media(null);
    const p = await newPatient();
    const c = await newConsultation(p.id, 30);
    const doctorDoc = await newFile(p.id, FileCategory.DOCTOR_GENERATED_DOCUMENT);
    await attach(c.id, doctorDoc.id, p.id);
    await retention.scan();
    for (const id of [recent.file.id, open.file.id, doctorDoc.id]) {
      expect(await record(id)).toBeNull();
      expect((await file(id)).status).toBe('ACTIVE');
    }
    expect((await retention.execute(recent.file.id, 'RET_03', ctx())).summary).toMatchObject({ blocked: 'NOT_YET_DUE' });
    expect((await retention.execute(open.file.id, 'RET_03', ctx())).summary).toMatchObject({ blocked: 'CONSULTATION_OPEN' });
    expect((await retention.execute(doctorDoc.id, 'RET_03', ctx())).summary).toMatchObject({ blocked: 'CATEGORY_NOT_COVERED' });
    expect(await storage.objectExists(recent.file)).toBe(true);
  });

  it('a file used by two consultations waits for the latest closure and every consultation to be closed', async () => {
    const { file: f, patient } = await media(10);
    const c2 = await newConsultation(patient.id, null);
    await attach(c2.id, f.id, patient.id);
    expect((await retention.execute(f.id, 'RET_03', ctx())).summary).toMatchObject({ blocked: 'CONSULTATION_OPEN' });
    await prisma.consultation.update({ where: { id: c2.id }, data: { status: 'CLOSED_AUTO', closedAt: new Date(Date.now() - 1 * DAY) } });
    const res = await req().get(`${api}/admin/retention/files/${f.id}/eligibility?policyId=RET-03`).set(auth(ownerToken)).expect(200);
    expect(res.body).toMatchObject({ eligible: false, reason: 'NOT_YET_DUE', policyEnabled: true });
    expect((await file(f.id)).status).toBe('ACTIVE');
  });

  it('protects a library document shared into a consultation (same physical file)', async () => {
    const p = await newPatient();
    const c = await newConsultation(p.id, 30);
    const f = await newFile(p.id);
    const docRow = await prisma.patientDocument.create({ data: { patientId: p.id, category: 'LAB_REPORT', title: 'Blood report', createdByRole: 'PATIENT', createdById: p.id } });
    const v = await prisma.patientDocumentVersion.create({ data: { documentId: docRow.id, versionNo: 1, storedFileId: f.id, uploadedByRole: 'PATIENT', uploadedById: p.id } });
    await attach(c.id, f.id, p.id, v.id);
    await retention.scan();
    expect(await record(f.id)).toBeNull(); // not even a candidate
    expect((await retention.execute(f.id, 'RET_03', ctx())).summary).toMatchObject({ blocked: 'PROTECTED_LIBRARY_DOCUMENT' });
    expect((await file(f.id)).status).toBe('ACTIVE');
    expect(await storage.objectExists(f)).toBe(true);
  });

  // ------------------------------------------------------------------------------------------- legal holds
  it('a legal hold blocks deletion; after release the owner can retry and it is deleted', async () => {
    const { file: f, patient } = await media(10);
    const hold = await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'PATIENT', targetId: patient.id, reason: 'Complaint under review — preserve' }).expect(201);
    await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'PATIENT', targetId: patient.id, reason: 'A second hold on the same patient' }).expect(409);
    await retention.scan();
    const rec = await record(f.id);
    expect(rec).toMatchObject({ status: 'BLOCKED', blockedReason: 'LEGAL_HOLD' });
    expect((await file(f.id)).status).toBe('ACTIVE');
    expect(await prisma.auditLog.count({ where: { targetId: f.id, action: 'RETENTION_DELETION_BLOCKED' } })).toBe(1);

    // retrying while held is allowed, but the job re-checks and blocks again
    await req().post(`${api}/admin/retention/deletions/${rec!.id}/retry`).set(auth(ownerToken)).expect(200);
    await runDeletion(f.id);
    expect(await record(f.id)).toMatchObject({ status: 'BLOCKED', blockedReason: 'LEGAL_HOLD' });

    await req().post(`${api}/admin/retention/holds/${hold.body.id}/release`).set(auth(ownerToken)).send({ reason: 'Complaint resolved, no action' }).expect(200);
    await req().post(`${api}/admin/retention/holds/${hold.body.id}/release`).set(auth(ownerToken)).send({ reason: 'Complaint resolved, no action' }).expect(409);
    const retried = await req().post(`${api}/admin/retention/deletions/${rec!.id}/retry`).set(auth(ownerToken)).expect(200);
    expect(retried.body.round).toBe(3);
    await runDeletion(f.id);
    expect(await record(f.id)).toMatchObject({ status: 'COMPLETED' });
    expect((await file(f.id)).status).toBe('DELETED');
    const audit = await prisma.auditLog.findMany({ where: { targetId: hold.body.id } });
    expect(audit.map((a) => a.action).sort()).toEqual(['LEGAL_HOLD_APPLIED', 'LEGAL_HOLD_RELEASED']);
  });

  it('a hold placed after scheduling stops the deletion at execution time', async () => {
    const { file: f } = await media(10);
    await retention.scan();
    expect(await record(f.id)).toMatchObject({ status: 'SCHEDULED' });
    await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'STORED_FILE', targetId: f.id, reason: 'Late hold on this specific file' }).expect(201);
    const job = await runDeletion(f.id);
    expect(job.status).toBe('COMPLETED'); // the job ran and decided not to delete
    expect(await record(f.id)).toMatchObject({ status: 'BLOCKED', blockedReason: 'LEGAL_HOLD' });
    expect(await storage.objectExists(f)).toBe(true);
  });

  it('holds are append-only: the database refuses deletes and edits other than one release', async () => {
    const { consultation } = await media(10);
    const hold = await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'CONSULTATION', targetId: consultation.id, reason: 'Trigger test hold reason' }).expect(201);
    await expect(prisma.legalHold.delete({ where: { id: hold.body.id } })).rejects.toThrow();
    await expect(prisma.legalHold.update({ where: { id: hold.body.id }, data: { reason: 'rewritten reason text' } })).rejects.toThrow();
    await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'DOCTOR', targetId: '00000000-0000-4000-8000-000000000001', reason: 'Nobody has this id at all' }).expect(404);
    await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'PATIENT', targetId: consultation.patientId, reason: 'short' }).expect(400);
    const list = await req().get(`${api}/admin/retention/holds?active=true&targetType=CONSULTATION`).set(auth(ownerToken)).expect(200);
    expect(list.body.items.some((h: { id: string }) => h.id === hold.body.id)).toBe(true);
  });

  it('deletion records cannot be deleted', async () => {
    const { file: f } = await media(10);
    await retention.scan();
    const rec = await record(f.id);
    await expect(prisma.retentionDeletion.delete({ where: { id: rec!.id } })).rejects.toThrow();
  });

  // ------------------------------------------------------------------------------------------- failures & recovery
  it('storage failure: retried with backoff, FAILED on the last attempt, owner retry then succeeds', async () => {
    const { file: f } = await media(10);
    const spy = jest.spyOn(storage, 'removeObjectKeepRecord').mockRejectedValue(new Error('bucket unavailable'));
    await expect(retention.execute(f.id, 'RET_03', ctx(1, 2))).rejects.toThrow('bucket unavailable');
    expect(await record(f.id)).toMatchObject({ status: 'PROCESSING', lastError: 'Error: bucket unavailable' });
    await expect(retention.execute(f.id, 'RET_03', ctx(2, 2))).rejects.toThrow('bucket unavailable');
    const failed = await record(f.id);
    expect(failed!.status).toBe('FAILED');
    expect((await file(f.id)).status).toBe('ACTIVE');
    expect(await prisma.auditLog.count({ where: { targetId: f.id, action: 'RETENTION_DELETION_FAILED' } })).toBe(1);
    const listed = await req().get(`${api}/admin/retention/deletions?status=FAILED&policyId=RET-03&pageSize=100`).set(auth(ownerToken)).expect(200);
    expect(listed.body.items.some((r: { id: string }) => r.id === failed!.id)).toBe(true);
    spy.mockRestore();

    await req().post(`${api}/admin/retention/deletions/${failed!.id}/retry`).set(auth(ownerToken)).expect(200);
    await req().post(`${api}/admin/retention/deletions/${failed!.id}/retry`).set(auth(ownerToken)).expect(409); // already SCHEDULED
    await runDeletion(f.id);
    expect(await record(f.id)).toMatchObject({ status: 'COMPLETED', lastError: null });
    expect(await prisma.auditLog.count({ where: { targetId: f.id, action: 'RETENTION_DELETION_RETRY_REQUESTED' } })).toBe(1);
  });

  it('recovery: storage deleted but the database update failed → the next attempt only finalizes', async () => {
    const { file: f } = await media(10);
    // Case A: intent recorded (PROCESSING), object removed, then the process died before the tombstone.
    const original = prisma.$transaction.bind(prisma) as (...a: unknown[]) => Promise<unknown>;
    let calls = 0;
    const tx = jest.spyOn(prisma, '$transaction').mockImplementation(((...args: unknown[]) => (++calls === 2 ? Promise.reject(new Error('connection lost')) : original(...args))) as never);
    await expect(retention.execute(f.id, 'RET_03', ctx())).rejects.toThrow('connection lost');
    tx.mockRestore();
    expect(await record(f.id)).toMatchObject({ status: 'PROCESSING' });
    expect(await storage.objectExists(f)).toBe(false);
    expect((await file(f.id)).status).toBe('ACTIVE');

    // even a hold placed in between cannot bring the object back — reality wins, the record is finalized
    await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'STORED_FILE', targetId: f.id, reason: 'Hold placed after the object was removed' }).expect(201);
    const r = await retention.execute(f.id, 'RET_03', ctx(2));
    expect(r).toMatchObject({ outcome: 'DONE', summary: { recovered: true } });
    expect((await file(f.id)).status).toBe('DELETED');
    const a = await prisma.auditLog.findFirstOrThrow({ where: { targetId: f.id, action: 'FILE_RETENTION_DELETED' } });
    expect(a.metadata).toMatchObject({ recovered: true });
  });

  it('an object already missing from storage is treated as deleted (idempotent)', async () => {
    const { file: f } = await media(10);
    await storage.removeObjectKeepRecord(f); // someone removed it out of band
    const r = await retention.execute(f.id, 'RET_03', ctx());
    expect(r.outcome).toBe('DONE');
    expect((await file(f.id)).status).toBe('DELETED');
  });

  it('refuses an unknown policy permanently and a disabled policy at execution time', async () => {
    const { file: f } = await media(10);
    await expect(retention.execute(f.id, 'NOPE_99', ctx())).rejects.toMatchObject({ code: 'UNKNOWN_RETENTION_POLICY' });
    const media03 = policies.get('RET-03');
    media03.deletionEnabled = false; // simulate a release that switched RET-03 off after jobs were queued
    try {
      expect((await retention.execute(f.id, 'RET_03', ctx())).summary).toMatchObject({ blocked: 'POLICY_DISABLED' });
      const rec = await record(f.id);
      await req().post(`${api}/admin/retention/deletions/${rec!.id}/retry`).set(auth(ownerToken)).expect(409);
    } finally {
      media03.deletionEnabled = true;
    }
    expect((await file(f.id)).status).toBe('ACTIVE');
  });

  // ------------------------------------------------------------------------------------------- preview & admin
  it('preview is read-only and reports due, held and decided counts', async () => {
    const { file: f } = await media(10);
    const before = await prisma.retentionDeletion.count();
    const res = await req().get(`${api}/admin/retention/policies/RET-03/preview`).set(auth(ownerToken)).expect(200);
    expect(res.body).toMatchObject({ policy: 'RET-03', deletionEnabled: true, parameters: { afterDays: 7 } });
    expect(res.body.dueNow.files).toBeGreaterThanOrEqual(1);
    expect(await prisma.retentionDeletion.count()).toBe(before);
    expect((await file(f.id)).status).toBe('ACTIVE');
    const other = await req().get(`${api}/admin/retention/policies/RET-06/preview`).set(auth(ownerToken)).expect(200);
    expect(other.body).toMatchObject({ destructive: false });
    await req().get(`${api}/admin/retention/policies/NOPE-1/preview`).set(auth(ownerToken)).expect(404);
  });

  it('the scan runs as a Phase 12 job', async () => {
    await media(10);
    const { job } = await queue.enqueue({ type: RETENTION_SCAN_JOB, payload: {}, idempotencyKey: `scan:${run}` });
    let ran;
    for (let i = 0; i < 20 && !ran; i++) {
      const j = await queue.claimNext(worker.workerId, [RETENTION_SCAN_JOB]);
      if (!j) break;
      await worker.execute(j);
      if (j.id === job.id) ran = await prisma.backgroundJob.findUniqueOrThrow({ where: { id: job.id } });
    }
    expect(ran!.status).toBe('COMPLETED');
    expect(await prisma.auditLog.count({ where: { action: 'RETENTION_SCAN_RUN', createdAt: { gte: job.createdAt } } })).toBeGreaterThanOrEqual(1);
  });
  // ------------------------------------------------------------------------------------------- RET-04 doctor documents
  describe('RET-04: doctor-generated documents (90 calendar days from generation)', () => {
    it('deletes every PDF version once the patient window from the latest version is over', async () => {
      const { files } = await generated(95, [100, 96]);
      await retention.scan();
      for (const f of files) {
        expect(await recordFor(f.id, 'RET-04')).toMatchObject({ status: 'SCHEDULED' });
        await runDeletion(f.id);
        expect((await file(f.id)).status).toBe('DELETED');
        expect(await storage.objectExists(f)).toBe(false);
      }
      // media policy never touches them
      expect(await record(files[0].id)).toBeNull();
    });

    it('a newer version restarts the window (the document was generated again)', async () => {
      const { files } = await generated(95, [100, 10]);
      await retention.scan();
      for (const f of files) expect(await recordFor(f.id, 'RET-04')).toBeNull();
      expect((await retention.execute(files[0].id, 'RET_04', ctx())).summary).toMatchObject({ blocked: 'NOT_YET_DUE' });
      expect((await file(files[0].id)).status).toBe('ACTIVE');
    });

    it('never before the consultation is closed and the doctor\'s 7 days are over', async () => {
      const open = await generated(null, [120]);
      const recent = await generated(3, [120]);
      await retention.scan();
      expect((await retention.execute(open.files[0].id, 'RET_04', ctx())).summary).toMatchObject({ blocked: 'CONSULTATION_OPEN' });
      expect((await retention.execute(recent.files[0].id, 'RET_04', ctx())).summary).toMatchObject({ blocked: 'NOT_YET_DUE' });
      for (const f of [open.files[0], recent.files[0]]) expect((await file(f.id)).status).toBe('ACTIVE');
    });

    it('a legal hold on the patient protects their prescriptions', async () => {
      const { files, patient } = await generated(95, [100]);
      await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'PATIENT', targetId: patient.id, reason: 'Medico-legal enquiry pending' }).expect(201);
      await retention.scan();
      expect(await recordFor(files[0].id, 'RET-04')).toMatchObject({ status: 'BLOCKED', blockedReason: 'LEGAL_HOLD' });
      expect((await file(files[0].id)).status).toBe('ACTIVE');
    });
  });

  // ------------------------------------------------------------------------------------------- RET-11 audit log
  describe('RET-11: audit log retention (3 years, never under 1 year, holds respected)', () => {
    const insertAudit = async (daysAgo: number, targetId: string) => {
      const at = new Date(Date.now() - daysAgo * DAY).toISOString().replace('Z', '');
      const rows = await prisma.$queryRaw<{ id: bigint }[]>`
        INSERT INTO audit_logs (action, target_type, target_id, created_at) VALUES ('LEGAL_HOLD_APPLIED', 'Test', ${targetId}, ${at}::timestamp) RETURNING id`;
      return rows[0].id;
    };

    it('prunes entries past the period, keeps held and recent ones, and records the prune', async () => {
      const prune = app.get(AuditRetentionService);
      const { patient } = await media(10);
      const old = await insertAudit(1200, `old-${run}`);
      const held = await insertAudit(1200, patient.id);
      const recent = await insertAudit(400, `recent-${run}`);
      await req().post(`${api}/admin/retention/holds`).set(auth(ownerToken)).send({ targetType: 'PATIENT', targetId: patient.id, reason: 'Keep this patient\'s audit trail' }).expect(201);
      const r = await prune.prune();
      expect(r.retentionDays).toBe(1095);
      expect(r.deleted).toBeGreaterThanOrEqual(1);
      const left = await prisma.auditLog.findMany({ where: { id: { in: [old, held, recent] } }, select: { id: true } });
      expect(left.map((x) => x.id).sort()).toEqual([held, recent].sort());
      expect(await prisma.auditLog.count({ where: { action: 'AUDIT_LOG_PRUNED', createdAt: { gte: new Date(Date.now() - 60_000) } } })).toBeGreaterThanOrEqual(1);
    });

    it('the database refuses any other audit delete or edit — even inside the guarded transaction for young rows', async () => {
      const young = await insertAudit(200, `young-${run}`);
      const old = await insertAudit(2000, `unguarded-${run}`);
      await expect(prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${old}`).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRaw`UPDATE audit_logs SET action = 'X' WHERE id = ${old}`).rejects.toThrow(/append-only/);
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL app.audit_prune = 'on'`);
          await tx.$executeRaw`DELETE FROM audit_logs WHERE id = ${young}`;
        }),
      ).rejects.toThrow(/append-only/);
      expect(await prisma.auditLog.count({ where: { id: { in: [young, old] } } })).toBe(2);
    });
  });
});
