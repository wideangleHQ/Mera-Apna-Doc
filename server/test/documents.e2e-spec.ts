import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuditService } from '../src/audit/audit.service';
import { CONTENT_CHECKER, ContentCheckResult } from '../src/consultations/content-checker';
import { FileStorageService } from '../src/file-storage/file-storage.service';
import { STORAGE_PROVIDER, StorageProvider, StorageUnavailableError } from '../src/file-storage/storage-provider';
import { PAYMENT_GATEWAY } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { makePng } from './fixtures/images';
import { makePdf } from './fixtures/pdf';
import { SimulatedRazorpay, sign } from './fixtures/simulated-razorpay';

const api = '/api/v1';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
let n = 0;
const DAY = 24 * 60 * 60 * 1000;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const checker = { name: 'test', verdict: 'NOT_CHECKED' as ContentCheckResult, check() { return Promise.resolve(this.verdict); } };
/** Unique PDF per call, so duplicate detection never trips accidentally. */
const pdf = (label = '') => makePdf(`doc ${run} ${++n} ${label}`);

describe('Patient documents (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let provider: StorageProvider;
  let storage: FileStorageService;
  let audit: AuditService;
  const rzp = new SimulatedRazorpay();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const L = `${api}/patients/me/documents`;
  const D = (id: string) => `${api}/doctors/me/consultations/${id}`;

  const newDoctor = async () => {
    const res = await http().post(`${api}/auth/doctor/register`).send({
      name: 'Docs Doctor', department: 'General Medicine', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: 'dd@example.com',
      registrationNumber: `DOCS-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    return { doctorToken: res.body.tokens.accessToken as string, doctorId: res.body.doctor.id as string };
  };
  /** Patient with a paid consultation (with a fresh doctor). */
  const setup = async (opts: { paid?: boolean } = {}) => {
    const d = await newDoctor();
    const mobile = `7${block}${String(++n).padStart(4, '0')}`;
    const inv = (await http().post(`${api}/doctors/me/invitations`).set(auth(d.doctorToken)).send({ patientName: 'Docs Patient', mobile }).expect(201)).body;
    const login = await http().post(`${api}/auth/patient/login`).send({ invitationCode: inv.code, passcode: inv.passcode, mobile }).expect(200);
    const token = login.body.tokens.accessToken as string;
    const c = await http().post(`${api}/patients/me/consultations`).set(auth(token)).send({ invitationCode: inv.code }).expect(201);
    // Payment comes after onboarding; these tests start from a completed one.
    await prisma.consultation.update({ where: { id: c.body.id }, data: { termsAcceptedAt: new Date() } });
    if (opts.paid !== false) await pay(token, c.body.id);
    return { ...d, token, patientId: login.body.patient.id as string, consultationId: c.body.id as string, invitationCode: inv.code as string };
  };
  const pay = async (token: string, id: string) => {
    const co = (await http().post(`${api}/payments/consultations/${id}/checkout`).set(auth(token)).expect(201)).body;
    const pid = rzp.pay(co.orderId, 'captured');
    await http().post(`${api}/payments/${co.paymentReference}/verify`).set(auth(token))
      .send({ gatewayOrderId: co.orderId, gatewayPaymentId: pid, signature: sign(process.env.RAZORPAY_KEY_SECRET!, `${co.orderId}|${pid}`) }).expect(200);
  };
  const upload = (token: string, buf: Buffer, fields: Record<string, string> = { category: 'LAB_REPORT' }, name = 'report.pdf', type = 'application/pdf') => {
    const r = http().post(L).set(auth(token));
    for (const [k, v] of Object.entries(fields)) r.field(k, v);
    return r.attach('file', buf, { filename: name, contentType: type });
  };
  const replace = (token: string, id: string, buf: Buffer, expectedVersion?: number) => {
    const r = http().put(`${L}/${id}/file`).set(auth(token));
    if (expectedVersion !== undefined) r.field('expectedVersion', String(expectedVersion));
    return r.attach('file', buf, { filename: 'v2.pdf', contentType: 'application/pdf' });
  };
  const body = async (res: request.Response) => Buffer.from(res.body as Buffer);
  const binary = (r: request.Test) => r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_GATEWAY).useValue(rzp)
      .overrideProvider(CONTENT_CHECKER).useValue(checker)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    provider = app.get(STORAGE_PROVIDER);
    storage = app.get(FileStorageService);
    audit = app.get(AuditService);
  });
  afterEach(() => {
    checker.verdict = 'NOT_CHECKED';
    jest.restoreAllMocks();
  });
  afterAll(async () => app.close());

  // ============================================================================================ upload / read
  describe('upload, list, details, download', () => {
    it('uploads privately with generated keys and returns metadata only', async () => {
      const s = await setup();
      const file = pdf();
      const res = await upload(s.token, file, { category: 'LAB_REPORT', title: 'CBC March' }).expect(201);
      expect(res.body).toMatchObject({
        title: 'CBC March', category: 'LAB_REPORT', source: 'PATIENT_UPLOAD', status: 'ACTIVE', currentVersion: 1,
        fileName: 'report.pdf', mimeType: 'application/pdf', sizeBytes: file.length, person: { type: 'SELF' },
        versions: [{ versionNo: 1, uploadedBy: 'PATIENT', contentCheck: 'NOT_CHECKED' }], sharedWith: [],
      });
      expect(JSON.stringify(res.body)).not.toMatch(/storageKey|storage_key|patient-library\/|sha256|storageProvider/);
      const row = await prisma.patientDocumentVersion.findFirstOrThrow({ where: { documentId: res.body.id }, include: { storedFile: true } });
      expect(row.storedFile.storageKey).toMatch(/^patient-library\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/);
      expect(row.storedFile.patientId).toBe(s.patientId);

      const dl = await binary(http().get(`${L}/${res.body.id}/file`).set(auth(s.token))).expect(200);
      expect(sha(await body(dl))).toBe(sha(file));
      expect(dl.headers['cache-control']).toBe('private, no-store');
      expect(dl.headers['content-disposition']).toMatch(/^attachment; filename="document-[0-9a-f]{8}-v1\.pdf"$/);
      expect(await prisma.auditLog.count({ where: { action: 'PATIENT_DOCUMENT_UPLOADED', targetId: res.body.id } })).toBe(1);
    });

    it('title defaults to the sanitised file name; a path in the name is stripped', async () => {
      const s = await setup();
      const res = await upload(s.token, pdf(), { category: 'OTHER' }, '../../etc/passwd.pdf').expect(201);
      expect(res.body.title).toBe('passwd.pdf');
      const key = (await prisma.storedFile.findFirstOrThrow({ where: { patientId: s.patientId } })).storageKey;
      expect(key).not.toMatch(/passwd|\.\./);
    });

    it('filters, searches, sorts and paginates', async () => {
      const s = await setup();
      await upload(s.token, pdf(), { category: 'LAB_REPORT', title: 'Blood sugar' }).expect(201);
      await upload(s.token, pdf(), { category: 'DISCHARGE_SUMMARY', title: 'Hospital discharge' }).expect(201);
      await upload(s.token, makePng(9, 9), { category: 'MEDICAL_IMAGE', title: 'Rash photo' }, 'rash.png', 'image/png').expect(201);
      const get = async (qs: string) => (await http().get(`${L}?${qs}`).set(auth(s.token)).expect(200)).body;
      expect((await get('')).total).toBe(3);
      expect((await get('category=LAB_REPORT')).items.map((d: { title: string }) => d.title)).toEqual(['Blood sugar']);
      expect((await get('q=DISCH')).items.map((d: { title: string }) => d.title)).toEqual(['Hospital discharge']);
      expect((await get('sort=title_asc')).items.map((d: { title: string }) => d.title)).toEqual(['Blood sugar', 'Hospital discharge', 'Rash photo']);
      const p2 = await get('sort=title_asc&page=2&pageSize=2');
      expect([p2.total, p2.items.map((d: { title: string }) => d.title)]).toEqual([3, ['Rash photo']]);
      expect((await get(`from=${new Date(Date.now() + DAY).toISOString()}`)).total).toBe(0);
      expect((await get(`to=${new Date(Date.now() + DAY).toISOString()}`)).total).toBe(3);
      await http().get(`${L}?category=HACKED`).set(auth(s.token)).expect(400);
      await http().get(`${L}?sort=password`).set(auth(s.token)).expect(400);
    });

    it('rejects bad categories, spoofed types, oversize files and extra fields', async () => {
      const s = await setup();
      expect((await upload(s.token, pdf(), { category: 'HACKED' }).expect(400)).body.message).toBeDefined();
      await upload(s.token, pdf(), {}).expect(400); // category required
      expect((await upload(s.token, makePng(), { category: 'OTHER' }, 'fake.pdf', 'application/pdf').expect(400)).body.code).toBe('FILE_TYPE_MISMATCH'); // MIME spoof
      expect((await upload(s.token, pdf(), { category: 'OTHER' }, 'scan.png', 'image/png').expect(400)).body.code).toBe('FILE_TYPE_MISMATCH'); // extension spoof
      expect((await upload(s.token, Buffer.from('MZ' + 'A'.repeat(200)), { category: 'OTHER' }, 'x.pdf').expect(400)).body.code).toBe('UNSUPPORTED_FILE_TYPE');
      expect((await upload(s.token, makePng(4, 3, 400 * 1024), { category: 'OTHER' }, 'big.png', 'image/png').expect(413)).body.code).toBe('FILE_TOO_LARGE');
      await upload(s.token, pdf(), { category: 'OTHER', patientId: s.patientId }).expect(400); // no owner injection
      expect(await prisma.patientDocument.count({ where: { patientId: s.patientId } })).toBe(0);
      expect(await prisma.storedFile.count({ where: { patientId: s.patientId } })).toBe(0);
    });
  });

  // ============================================================================================ versions / delete
  describe('replacement, versions and deletion', () => {
    it('replacing keeps every earlier version downloadable', async () => {
      const s = await setup();
      const v1 = pdf('v1');
      const v2 = pdf('v2');
      const id = (await upload(s.token, v1).expect(201)).body.id;
      const r = (await replace(s.token, id, v2, 1).expect(200)).body;
      expect(r.currentVersion).toBe(2);
      expect(r.versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([2, 1]);
      expect(sha(await body(await binary(http().get(`${L}/${id}/file`).set(auth(s.token))).expect(200)))).toBe(sha(v2));
      expect(sha(await body(await binary(http().get(`${L}/${id}/versions/1/file`).set(auth(s.token))).expect(200)))).toBe(sha(v1));
      expect((await http().get(`${L}/${id}/versions/9/file`).set(auth(s.token)).expect(404)).body.code).toBe('DOCUMENT_VERSION_NOT_FOUND');
      expect((await replace(s.token, id, pdf(), 1).expect(409)).body).toMatchObject({ code: 'VERSION_CONFLICT', details: { currentVersion: 2 } });
      expect(await prisma.auditLog.count({ where: { action: 'PATIENT_DOCUMENT_REPLACED', targetId: id } })).toBe(1);
    });

    it('rename / recategorise', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      const r = (await http().patch(`${L}/${id}`).set(auth(s.token)).send({ title: 'Thyroid', category: 'DIAGNOSTIC_REPORT' }).expect(200)).body;
      expect(r).toMatchObject({ title: 'Thyroid', category: 'DIAGNOSTIC_REPORT' });
      await http().patch(`${L}/${id}`).set(auth(s.token)).send({ category: 'NOPE' }).expect(400);
    });

    it('delete is logical: hidden from the patient, files and versions kept for retention', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      await http().delete(`${L}/${id}`).set(auth(s.token)).expect(204);
      expect((await http().delete(`${L}/${id}`).set(auth(s.token)).expect(409)).body.code).toBe('DOCUMENT_ALREADY_DELETED');
      await http().get(`${L}/${id}`).set(auth(s.token)).expect(404);
      await http().get(`${L}/${id}/file`).set(auth(s.token)).expect(404);
      expect((await replace(s.token, id, pdf()).expect(409)).body.code).toBe('DOCUMENT_DELETED');
      expect((await http().get(L).set(auth(s.token))).body.total).toBe(0);
      const row = await prisma.patientDocument.findUniqueOrThrow({ where: { id }, include: { versions: { include: { storedFile: true } } } });
      expect(row).toMatchObject({ status: 'DELETED', deletedByRole: 'PATIENT', deletedById: s.patientId });
      expect(row.versions[0].storedFile.status).toBe('ACTIVE');
      expect(await provider.exists(row.versions[0].storedFile.storageKey)).toBe(true);
    });

    it('version history is append-only in the database', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      await expect(prisma.$executeRaw`UPDATE patient_document_versions SET version_no = 5 WHERE document_id = ${id}::uuid`).rejects.toThrow();
      await expect(prisma.$executeRaw`DELETE FROM patient_document_versions WHERE document_id = ${id}::uuid`).rejects.toThrow();
    });
  });

  // ============================================================================================ security
  describe('authorisation', () => {
    it('another patient gets 404 on every document route', async () => {
      const a = await setup();
      const b = await setup();
      const id = (await upload(a.token, pdf()).expect(201)).body.id;
      for (const r of await Promise.all([
        http().get(`${L}/${id}`).set(auth(b.token)),
        http().get(`${L}/${id}/file`).set(auth(b.token)),
        http().get(`${L}/${id}/versions/1/file`).set(auth(b.token)),
        replace(b.token, id, pdf()),
        http().patch(`${L}/${id}`).set(auth(b.token)).send({ title: 'mine now' }),
        http().delete(`${L}/${id}`).set(auth(b.token)),
        http().post(`${L}/${id}/share`).set(auth(b.token)).send({ consultationId: b.consultationId }),
      ])) {
        expect(r.status).toBe(404);
        expect(r.body.code).toBe('DOCUMENT_NOT_FOUND');
      }
      expect((await http().get(L).set(auth(b.token))).body.total).toBe(0);
      const doc = await prisma.patientDocument.findUniqueOrThrow({ where: { id } });
      expect(doc).toMatchObject({ status: 'ACTIVE', currentVersion: 1, title: 'report.pdf' });
    });

    it('doctors, staff-less and anonymous callers cannot use the library; storage keys are not addressable', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      const key = (await prisma.storedFile.findFirstOrThrow({ where: { patientId: s.patientId } })).storageKey;
      await http().get(L).set(auth(s.doctorToken)).expect(403);
      await http().get(`${L}/${id}/file`).set(auth(s.doctorToken)).expect(403);
      await http().get(`${L}/${id}/file`).expect(401);
      await http().get(`${L}/${encodeURIComponent(key)}/file`).set(auth(s.token)).expect(400); // not a document id
      await http().get(`${api}/${key}`).set(auth(s.token)).expect(404);
    });

    it('a guessed document id is indistinguishable from a missing one', async () => {
      const s = await setup();
      const r = await http().get(`${L}/00000000-0000-4000-8000-000000000000`).set(auth(s.token)).expect(404);
      expect(r.body.code).toBe('DOCUMENT_NOT_FOUND');
    });
  });

  // ============================================================================================ family members
  describe('family members', () => {
    it('documents can belong to a family member; ownership is checked everywhere', async () => {
      const a = await setup();
      const b = await setup();
      const fm = (await http().post(`${api}/patients/me/family-members`).set(auth(a.token)).send({ name: 'Asha', relationship: 'PARENT' }).expect(201)).body;
      const bfm = (await http().post(`${api}/patients/me/family-members`).set(auth(b.token)).send({ name: 'Ravi', relationship: 'CHILD' }).expect(201)).body;
      const mine = (await upload(a.token, pdf(), { category: 'LAB_REPORT' }).expect(201)).body;
      const hers = (await upload(a.token, pdf(), { category: 'LAB_REPORT', familyMemberId: fm.id }).expect(201)).body;
      expect(hers.person).toEqual({ type: 'FAMILY_MEMBER', familyMemberId: fm.id, name: 'Asha' });
      expect((await http().get(`${L}?familyMemberId=${fm.id}`).set(auth(a.token))).body.items.map((d: { id: string }) => d.id)).toEqual([hers.id]);
      expect((await http().get(`${L}?self=true`).set(auth(a.token))).body.items.map((d: { id: string }) => d.id)).toEqual([mine.id]);

      // Someone else's family member cannot be used.
      expect((await upload(a.token, pdf(), { category: 'OTHER', familyMemberId: bfm.id }).expect(404)).body.code).toBe('FAMILY_MEMBER_NOT_FOUND');
      // A family member's document cannot go into the account holder's own consultation (different person).
      expect((await http().post(`${L}/${hers.id}/share`).set(auth(a.token)).send({ consultationId: a.consultationId }).expect(409)).body.code).toBe('PERSON_MISMATCH');
      // A removed family member gets no new documents.
      await http().delete(`${api}/patients/me/family-members/${fm.id}`).set(auth(a.token)).expect(204);
      await upload(a.token, pdf(), { category: 'OTHER', familyMemberId: fm.id }).expect(404);
      expect((await http().get(`${L}/${hers.id}`).set(auth(a.token)).expect(200)).body.person.name).toBe('Asha'); // history kept
    });
  });

  // ============================================================================================ consultations + doctor
  describe('sharing into consultations and doctor access', () => {
    it('the doctor sees only what is shared into their consultation, from the same physical file', async () => {
      const s = await setup();
      const shared = (await upload(s.token, pdf('shared'), { category: 'LAB_REPORT', title: 'Lipids' }).expect(201)).body;
      await upload(s.token, pdf('private'), { category: 'PREVIOUS_MEDICAL_RECORD' }).expect(201); // never shared
      const sh = (await http().post(`${L}/${shared.id}/share`).set(auth(s.token)).send({ consultationId: s.consultationId }).expect(201)).body;
      expect(sh).toMatchObject({ consultationId: s.consultationId, versionNo: 1 });
      expect((await http().post(`${L}/${shared.id}/share`).set(auth(s.token)).send({ consultationId: s.consultationId }).expect(409)).body.code).toBe('ALREADY_SHARED');

      const list = (await http().get(`${D(s.consultationId)}/documents`).set(auth(s.doctorToken)).expect(200)).body;
      expect(list.accessExpiresAt).toBeNull();
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({ id: sh.consultationDocumentId, library: { documentId: shared.id, versionNo: 1, category: 'LAB_REPORT', title: 'Lipids' } });
      const cd = await prisma.consultationDocument.findUniqueOrThrow({ where: { id: sh.consultationDocumentId } });
      const v1 = await prisma.patientDocumentVersion.findFirstOrThrow({ where: { documentId: shared.id } });
      expect(cd.storedFileId).toBe(v1.storedFileId); // no copy
      await binary(http().get(`${D(s.consultationId)}/documents/${sh.consultationDocumentId}`).set(auth(s.doctorToken))).expect(200);
      expect((await http().get(`${L}/${shared.id}`).set(auth(s.token))).body.sharedWith).toHaveLength(1);
      expect((await http().get(`${L}?consultationId=${s.consultationId}`).set(auth(s.token))).body.items.map((d: { id: string }) => d.id)).toEqual([shared.id]);
    });

    it('upload straight into a consultation; one doctor notification per batch', async () => {
      const s = await setup();
      await upload(s.token, pdf(), { category: 'LAB_REPORT', consultationId: s.consultationId }).expect(201);
      await upload(s.token, pdf(), { category: 'LAB_REPORT', consultationId: s.consultationId }).expect(201);
      expect((await http().get(`${D(s.consultationId)}/documents`).set(auth(s.doctorToken))).body.items).toHaveLength(2);
      expect(await prisma.notification.count({ where: { recipientId: s.doctorId, type: 'CONSULTATION_DOCUMENTS_ADDED' } })).toBe(1);
    });

    it('cannot share into unpaid, closed or someone else’s consultations', async () => {
      const s = await setup();
      const other = await setup();
      const unpaid = await setup({ paid: false });
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      expect((await http().post(`${L}/${id}/share`).set(auth(s.token)).send({ consultationId: other.consultationId }).expect(404)).body.code).toBe('CONSULTATION_NOT_FOUND');
      const uid = (await upload(unpaid.token, pdf()).expect(201)).body.id;
      expect((await http().post(`${L}/${uid}/share`).set(auth(unpaid.token)).send({ consultationId: unpaid.consultationId }).expect(409)).body.code).toBe('CONSULTATION_NOT_ACTIVE');
      await http().post(`${D(s.consultationId)}/close`).set(auth(s.doctorToken)).send({ type: 'END' }).expect(200);
      expect((await http().post(`${L}/${id}/share`).set(auth(s.token)).send({ consultationId: s.consultationId }).expect(409)).body.code).toBe('CONSULTATION_CLOSED');
      expect((await upload(s.token, pdf(), { category: 'OTHER', consultationId: s.consultationId }).expect(409)).body.code).toBe('CONSULTATION_CLOSED');
    });

    it('replacing or deleting in the library does not change what the doctor received', async () => {
      const s = await setup();
      const v1 = pdf('orig');
      const id = (await upload(s.token, v1, { category: 'LAB_REPORT', consultationId: s.consultationId }).expect(201)).body.id;
      const cdId = (await http().get(`${D(s.consultationId)}/documents`).set(auth(s.doctorToken))).body.items[0].id;
      await replace(s.token, id, pdf('new')).expect(200);
      await http().delete(`${L}/${id}`).set(auth(s.token)).expect(204);
      const got = await binary(http().get(`${D(s.consultationId)}/documents/${cdId}`).set(auth(s.doctorToken))).expect(200);
      expect(sha(await body(got))).toBe(sha(v1));
    });

    it('a flagged library file stays hidden from the doctor when shared', async () => {
      const s = await setup();
      checker.verdict = 'FLAGGED';
      const doc = (await upload(s.token, makePng(7, 7), { category: 'MEDICAL_IMAGE', consultationId: s.consultationId }, 'img.png', 'image/png').expect(201)).body;
      expect(doc.needsRelevanceConfirmation).toBe(true);
      expect((await http().get(`${D(s.consultationId)}/documents`).set(auth(s.doctorToken))).body.items).toHaveLength(0);
    });

    it('another doctor cannot reach shared documents; refused and expired attempts are audited', async () => {
      const s = await setup();
      const other = await newDoctor();
      await upload(s.token, pdf(), { category: 'LAB_REPORT', consultationId: s.consultationId }).expect(201);
      const cdId = (await http().get(`${D(s.consultationId)}/documents`).set(auth(s.doctorToken))).body.items[0].id;
      await http().get(`${D(s.consultationId)}/documents`).set(auth(other.doctorToken)).expect(404);
      await http().get(`${D(s.consultationId)}/documents/${cdId}`).set(auth(other.doctorToken)).expect(404);
      expect(await prisma.auditLog.count({ where: { action: 'DOCUMENT_ACCESS_DENIED', actorId: other.doctorId } })).toBe(1);

      await http().post(`${D(s.consultationId)}/close`).set(auth(s.doctorToken)).send({ type: 'END' }).expect(200);
      const within = (await http().get(`${D(s.consultationId)}/documents`).set(auth(s.doctorToken)).expect(200)).body;
      expect(new Date(within.accessExpiresAt).getTime() - Date.now()).toBeGreaterThan(6.9 * DAY);
      await prisma.consultation.update({ where: { id: s.consultationId }, data: { closedAt: new Date(Date.now() - 8 * DAY) } });
      await http().get(`${D(s.consultationId)}/documents/${cdId}`).set(auth(s.doctorToken)).expect(404);
      expect(await prisma.auditLog.count({ where: { action: 'DOCUMENT_ACCESS_EXPIRED', actorId: s.doctorId } })).toBe(1);
      // The patient's own library copy is unaffected by the consultation closing.
      expect((await http().get(L).set(auth(s.token))).body.total).toBe(1);
    });
  });

  // ============================================================================================ failures
  describe('storage / database failures', () => {
    it('storage down on upload: 503, nothing recorded', async () => {
      const s = await setup();
      jest.spyOn(provider, 'put').mockRejectedValueOnce(new StorageUnavailableError('simulated outage'));
      expect((await upload(s.token, pdf()).expect(503)).body.code).toBe('STORAGE_UNAVAILABLE');
      expect(await prisma.patientDocument.count({ where: { patientId: s.patientId } })).toBe(0);
    });

    it('stored but the database write fails: the object is removed (no orphan)', async () => {
      const s = await setup();
      const put = jest.spyOn(provider, 'put');
      const discard = jest.spyOn(storage, 'discardObject');
      jest.spyOn(audit, 'record').mockRejectedValueOnce(new Error('simulated database failure'));
      await upload(s.token, pdf()).expect(500);
      const key = put.mock.calls[0][0];
      expect(discard).toHaveBeenCalledWith(key);
      expect(await provider.exists(key)).toBe(false);
      expect(await prisma.patientDocument.count({ where: { patientId: s.patientId } })).toBe(0);
      expect(await prisma.storedFile.count({ where: { storageKey: key } })).toBe(0);
    });

    it('replacement: storage failure or database failure leaves version 1 current and intact', async () => {
      const s = await setup();
      const v1 = pdf('keep');
      const id = (await upload(s.token, v1).expect(201)).body.id;
      jest.spyOn(provider, 'put').mockRejectedValueOnce(new StorageUnavailableError('down'));
      await replace(s.token, id, pdf()).expect(503);
      jest.restoreAllMocks();

      const put = jest.spyOn(provider, 'put');
      jest.spyOn(audit, 'record').mockRejectedValueOnce(new Error('simulated database failure'));
      await replace(s.token, id, pdf()).expect(500);
      expect(await provider.exists(put.mock.calls[0][0])).toBe(false);

      const doc = (await http().get(`${L}/${id}`).set(auth(s.token)).expect(200)).body;
      expect([doc.currentVersion, doc.versions.length]).toEqual([1, 1]);
      expect(sha(await body(await binary(http().get(`${L}/${id}/file`).set(auth(s.token))).expect(200)))).toBe(sha(v1));
    });

    it('a stored object missing from storage is reported as not found, not as a crash', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      const key = (await prisma.storedFile.findFirstOrThrow({ where: { patientId: s.patientId } })).storageKey;
      await provider.delete(key);
      await http().get(`${L}/${id}/file`).set(auth(s.token)).expect(404);
    });
  });

  // ============================================================================================ concurrency
  describe('concurrency', () => {
    it('concurrent replacements of the same version: exactly one wins', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      const results = await Promise.all([0, 1, 2, 3].map(() => replace(s.token, id, pdf(), 1)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      results.filter((r) => r.status !== 200).forEach((r) => expect(r.body.code).toBe('VERSION_CONFLICT'));
      expect(await prisma.patientDocumentVersion.count({ where: { documentId: id } })).toBe(2);
      // Losers' objects were discarded: only 2 stored files for this patient.
      expect(await prisma.storedFile.count({ where: { patientId: s.patientId } })).toBe(2);
    });

    it('replacements without a version check are serialised into consecutive versions', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      const results = await Promise.all([0, 1, 2].map(() => replace(s.token, id, pdf())));
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      const versions = await prisma.patientDocumentVersion.findMany({ where: { documentId: id }, orderBy: { versionNo: 'asc' } });
      expect(versions.map((v) => v.versionNo)).toEqual([1, 2, 3, 4]);
    });

    it('concurrent deletes: one succeeds, the rest report already deleted', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      const results = await Promise.all([0, 1, 2].map(() => http().delete(`${L}/${id}`).set(auth(s.token))));
      expect(results.filter((r) => r.status === 204)).toHaveLength(1);
      results.filter((r) => r.status !== 204).forEach((r) => expect(r.body.code).toBe('DOCUMENT_ALREADY_DELETED'));
      expect(await prisma.auditLog.count({ where: { action: 'PATIENT_DOCUMENT_DELETED', targetId: id } })).toBe(1);
    });

    it('duplicate uploads (double tap): one document, duplicates refused and their objects discarded', async () => {
      const s = await setup();
      const same = pdf('dup');
      const results = await Promise.all([0, 1, 2].map(() => upload(s.token, same)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      results.filter((r) => r.status !== 201).forEach((r) => expect(r.body.code).toBe('DUPLICATE_DOCUMENT'));
      expect(await prisma.patientDocument.count({ where: { patientId: s.patientId } })).toBe(1);
      expect(await prisma.storedFile.count({ where: { patientId: s.patientId } })).toBe(1);
    });

    it('concurrent shares of one version into one consultation: one share', async () => {
      const s = await setup();
      const id = (await upload(s.token, pdf()).expect(201)).body.id;
      const results = await Promise.all([0, 1, 2].map(() => http().post(`${L}/${id}/share`).set(auth(s.token)).send({ consultationId: s.consultationId })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await prisma.consultationDocument.count({ where: { consultationId: s.consultationId } })).toBe(1);
    });
  });
});
