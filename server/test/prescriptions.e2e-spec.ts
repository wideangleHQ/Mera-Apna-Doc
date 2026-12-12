import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuditService } from '../src/audit/audit.service';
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

/** All text drawn on the PDF's pages (content streams are Flate-compressed). */
function pdfText(pdf: Buffer): string {
  const s = pdf.toString('latin1');
  const re = /<< \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/g;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    out.push(inflateSync(pdf.subarray(start, start + Number(m[1]))).toString('latin1'));
  }
  return out.join('\n');
}

const CONTENT = {
  diagnosis: 'Acute viral fever',
  medicines: [
    { name: 'Paracetamol', strength: '650 mg', dosageForm: 'Tablet', dose: '1 tablet', frequency: 'Every 6 hours if fever', duration: '5 days', route: 'Oral' },
    { name: 'ORS', frequency: 'After each loose stool', duration: '3 days', instructions: '  ' },
  ],
  investigations: ['CBC', '  ', 'Dengue NS1'],
  advice: 'Fluids and rest',
  followUp: 'Review after 3 days',
};

describe('Prescriptions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let provider: StorageProvider;
  let storage: FileStorageService;
  let audit: AuditService;
  const rzp = new SimulatedRazorpay();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const D = (id: string) => `${api}/doctors/me/consultations/${id}/prescription`;
  const P = (id: string) => `${api}/patients/me/consultations/${id}/prescription`;
  const binary = (r: request.Test) =>
    r.buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

  const newDoctor = async (opts: { verified?: boolean; signature?: boolean } = {}) => {
    const res = await http().post(`${api}/auth/doctor/register`).send({
      name: 'Asha Rao', department: 'General Medicine', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: 'rx@example.com',
      registrationNumber: `RX-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    const doctorToken = res.body.tokens.accessToken as string;
    const doctorId = res.body.doctor.id as string;
    if (opts.verified !== false) await prisma.doctor.update({ where: { id: doctorId }, data: { nmcStatus: 'VERIFIED' } });
    if (opts.signature !== false) {
      await http().put(`${api}/doctors/me/signature`).set(auth(doctorToken)).attach('file', makePng(60, 20), { filename: 'sig.png', contentType: 'image/png' }).expect(200);
    }
    return { doctorToken, doctorId };
  };
  /** A paid (active) consultation between a fresh doctor and a fresh patient. */
  const setup = async (opts: { verified?: boolean; signature?: boolean; language?: string } = {}) => {
    const d = await newDoctor(opts);
    const mobile = `7${block}${String(++n).padStart(4, '0')}`;
    const inv = (await http().post(`${api}/doctors/me/invitations`).set(auth(d.doctorToken)).send({ patientName: 'Ravi Kumar', mobile }).expect(201)).body;
    const login = await http().post(`${api}/auth/patient/login`).send({ invitationCode: inv.code, passcode: inv.passcode, mobile }).expect(200);
    const token = login.body.tokens.accessToken as string;
    await http().patch(`${api}/patients/me`).set(auth(token)).send({ name: 'Ravi Kumar', ...(opts.language ? { preferredLanguage: opts.language } : {}) }).expect(200);
    const c = await http().post(`${api}/patients/me/consultations`).set(auth(token)).send({ invitationCode: inv.code }).expect(201);
    // Payment comes after onboarding; these tests start from a completed one.
    await prisma.consultation.update({ where: { id: c.body.id }, data: { termsAcceptedAt: new Date() } });
    const co = (await http().post(`${api}/payments/consultations/${c.body.id}/checkout`).set(auth(token)).expect(201)).body;
    const pid = rzp.pay(co.orderId, 'captured');
    await http().post(`${api}/payments/${co.paymentReference}/verify`).set(auth(token))
      .send({ gatewayOrderId: co.orderId, gatewayPaymentId: pid, signature: sign(process.env.RAZORPAY_KEY_SECRET!, `${co.orderId}|${pid}`) }).expect(200);
    const { publicId } = await prisma.consultation.findUniqueOrThrow({ where: { id: c.body.id }, select: { publicId: true } });
    return { ...d, token, patientId: login.body.patient.id as string, id: c.body.id as string, publicId: publicId! };
  };
  const draft = (s: { doctorToken: string; id: string }, content: object = CONTENT, expectedRevision?: number) =>
    http().put(`${D(s.id)}/draft`).set(auth(s.doctorToken)).send({ content, ...(expectedRevision !== undefined ? { expectedRevision } : {}) });
  const issue = (s: { doctorToken: string; id: string }, body: object = {}) => http().post(`${D(s.id)}/issue`).set(auth(s.doctorToken)).send(body);
  const pdfOf = async (url: string, token: string) => Buffer.from((await binary(http().get(url).set(auth(token))).expect(200)).body as Buffer);
  const prescriptionFiles = (patientId: string) => prisma.storedFile.count({ where: { patientId, category: 'DOCTOR_GENERATED_DOCUMENT' } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PAYMENT_GATEWAY).useValue(rzp).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    provider = app.get(STORAGE_PROVIDER);
    storage = app.get(FileStorageService);
    audit = app.get(AuditService);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => app.close());

  // ============================================================================================ draft
  describe('draft', () => {
    it('is private to the doctor, normalised, revisioned, and audited without clinical text', async () => {
      const s = await setup();
      const empty = (await http().get(D(s.id)).set(auth(s.doctorToken)).expect(200)).body;
      expect(empty).toMatchObject({ canEdit: true, draft: null, draftRevision: 0, currentVersion: 0, versions: [] });

      const saved = (await draft(s).expect(200)).body;
      expect(saved.draftRevision).toBe(1);
      expect(saved.draft.investigations).toEqual(['CBC', 'Dengue NS1']); // blanks dropped
      expect(saved.draft.medicines[1]).toEqual({ name: 'ORS', strength: null, dosageForm: null, dose: null, frequency: 'After each loose stool', duration: '3 days', route: null, instructions: null });

      // Not visible to the patient until issued.
      expect((await http().get(P(s.id)).set(auth(s.token)).expect(404)).body.code).toBe('PRESCRIPTION_NOT_FOUND');
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'PRESCRIPTION_DRAFT_SAVED', targetId: s.id } });
      expect(JSON.stringify(log.metadata)).not.toMatch(/Paracetamol|fever/i);

      expect((await http().get(`${api}/doctors/me/consultations/${s.id}`).set(auth(s.doctorToken)).expect(200)).body).toMatchObject({
        prescription: { currentVersion: 0, hasDraft: true },
        actions: { canPrescribe: true },
      });
    });

    it('optimistic revision check: a stale editor is told to reload', async () => {
      const s = await setup();
      await draft(s, CONTENT, 0).expect(200);
      await draft(s, { ...CONTENT, advice: 'Second tab' }, 1).expect(200);
      expect((await draft(s, { ...CONTENT, advice: 'Stale tab' }, 1).expect(409)).body).toMatchObject({ code: 'DRAFT_CHANGED', details: { draftRevision: 2 } });
      expect((await http().get(D(s.id)).set(auth(s.doctorToken))).body.draft.advice).toBe('Second tab');
    });

    it('discard', async () => {
      const s = await setup();
      expect((await http().delete(`${D(s.id)}/draft`).set(auth(s.doctorToken)).expect(404)).body.code).toBe('NO_DRAFT');
      await draft(s).expect(200);
      await http().delete(`${D(s.id)}/draft`).set(auth(s.doctorToken)).expect(204);
      expect((await http().get(D(s.id)).set(auth(s.doctorToken))).body).toMatchObject({ draft: null, draftRevision: 2 });
    });

    it('validates content strictly', async () => {
      const s = await setup();
      const bad = [
        { medicines: [{ name: '', frequency: 'OD', duration: '1 day' }] },
        { medicines: [{ name: 'X', duration: '1 day' }] }, // frequency required
        { medicines: [{ name: 'X', frequency: 'OD', duration: '1 day', price: 5 }] }, // unknown field
        { medicines: Array.from({ length: 31 }, () => ({ name: 'X', frequency: 'OD', duration: '1 day' })) },
        { medicines: [], advice: 'x'.repeat(2001) },
        { medicines: [], patientId: s.patientId },
      ];
      for (const content of bad) await draft(s, content).expect(400);
      await http().put(`${D(s.id)}/draft`).set(auth(s.doctorToken)).send({ content: CONTENT, doctorId: 'x' }).expect(400);
      expect(await prisma.prescription.count({ where: { consultationId: s.id } })).toBe(0);
    });
  });

  // ============================================================================================ issue
  describe('issue', () => {
    it('freezes the draft into version 1, files the PDF in the patient library and notifies the patient', async () => {
      const s = await setup();
      const rev = (await draft(s).expect(200)).body.draftRevision;
      const v1 = (await issue(s, { expectedRevision: rev }).expect(200)).body;
      expect(v1).toMatchObject({ versionNo: 1, amendmentReason: null, patientLanguage: 'en', translation: { status: 'NOT_NEEDED', note: null }, warnings: [] });
      expect(v1.contentSha256).toMatch(/^[0-9a-f]{64}$/);

      const doctorView = (await http().get(D(s.id)).set(auth(s.doctorToken)).expect(200)).body;
      expect(doctorView).toMatchObject({ draft: null, currentVersion: 1, versions: [{ versionNo: 1 }] });

      // Patient view + PDF.
      const pv = (await http().get(P(s.id)).set(auth(s.token)).expect(200)).body;
      expect(pv).toMatchObject({
        currentVersion: 1,
        latest: { versionNo: 1, content: { diagnosis: 'Acute viral fever' }, header: { doctor: { name: 'Asha Rao' }, patient: { name: 'Ravi Kumar' }, consultationPublicId: s.publicId } },
      });
      const res = await binary(http().get(`${P(s.id)}/versions/1/pdf`).set(auth(s.token))).expect(200);
      expect(res.headers['content-type']).toMatch(/^application\/pdf/);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.headers['content-disposition']).toBe(`attachment; filename="prescription-${s.publicId}-v1.pdf"`);
      const pdf = Buffer.from(res.body as Buffer);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      const text = pdfText(pdf);
      for (const t of ['Dr. Asha Rao', 'Ravi Kumar', s.publicId, 'Paracetamol', 'Dengue NS1', 'Review after 3 days', v1.contentSha256.slice(0, 16)]) expect(text).toContain(t);
      expect(pdf.toString('latin1')).toContain('/Subtype /Image'); // signature embedded
      expect(sha(await pdfOf(`${D(s.id)}/versions/1/pdf`, s.doctorToken))).toBe(sha(pdf));

      // Same file in the patient's library as a doctor-generated document.
      const lib = (await http().get(`${api}/patients/me/documents`).set(auth(s.token)).expect(200)).body;
      expect(lib.items).toHaveLength(1);
      expect(lib.items[0]).toMatchObject({ source: 'DOCTOR_GENERATED', category: 'PRESCRIPTION_DOCUMENT', currentVersion: 1, title: `Prescription ${s.publicId}` });
      expect(pv.documentId).toBe(lib.items[0].id);
      expect(sha(await pdfOf(`${api}/patients/me/documents/${pv.documentId}/file`, s.token))).toBe(sha(pdf));
      const stored = await prisma.storedFile.findFirstOrThrow({ where: { patientId: s.patientId, category: 'DOCTOR_GENERATED_DOCUMENT' } });
      expect(stored.sha256).toBe(sha(pdf));

      // Event, audit (hashes, not clinical text), notification.
      expect(await prisma.consultationEvent.count({ where: { consultationId: s.id, type: 'PRESCRIPTION_ISSUED' } })).toBe(1);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'PRESCRIPTION_ISSUED', targetId: s.id } });
      expect(log.metadata).toMatchObject({ versionNo: 1, contentSha256: v1.contentSha256, pdfSha256: sha(pdf) });
      expect(JSON.stringify(log.metadata)).not.toMatch(/Paracetamol/);
      const note = await prisma.notification.findFirstOrThrow({ where: { recipientId: s.patientId, type: 'PRESCRIPTION_ISSUED' } });
      expect(note.title).toBe('Your prescription is ready');
      expect((await http().get(`${api}/patients/me/consultations/${s.id}`).set(auth(s.token)).expect(200)).body.prescription).toEqual({ currentVersion: 1 });
    });

    it('amendment: reason required, new version, every earlier version kept', async () => {
      const s = await setup();
      await draft(s).expect(200);
      await issue(s).expect(200);
      expect((await issue(s, { amendmentReason: 'Second issue' }).expect(409)).body.code).toBe('NO_DRAFT'); // draft consumed by issue
      await draft(s, { ...CONTENT, medicines: [{ name: 'Paracetamol', strength: '500 mg', frequency: 'TDS', duration: '5 days' }] }).expect(200);
      expect((await issue(s).expect(400)).body.code).toBe('AMENDMENT_REASON_REQUIRED');
      await issue(s, { amendmentReason: 'ab' }).expect(400); // too short
      const v2 = (await issue(s, { amendmentReason: 'Dose corrected' }).expect(200)).body;
      expect(v2).toMatchObject({ versionNo: 2, amendmentReason: 'Dose corrected' });

      const pv = (await http().get(P(s.id)).set(auth(s.token)).expect(200)).body;
      expect(pv.currentVersion).toBe(2);
      expect(pv.versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([2, 1]);
      expect(pv.latest.content.medicines[0].strength).toBe('500 mg');
      const p1 = pdfText(await pdfOf(`${P(s.id)}/versions/1/pdf`, s.token));
      const p2 = pdfText(await pdfOf(`${P(s.id)}/versions/2/pdf`, s.token));
      expect(p1).toContain('650 mg');
      expect(p2).toContain('500 mg');
      expect(p2).toContain('supersedes version 1. Reason: Dose corrected');
      expect((await http().get(`${P(s.id)}/versions/3/pdf`).set(auth(s.token)).expect(404)).body.code).toBe('PRESCRIPTION_VERSION_NOT_FOUND');

      // One library document, two versions.
      const doc = (await http().get(`${api}/patients/me/documents/${pv.documentId}`).set(auth(s.token)).expect(200)).body;
      expect(doc.currentVersion).toBe(2);
      expect(doc.versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([2, 1]);
      expect(await prisma.consultationEvent.count({ where: { consultationId: s.id, type: 'PRESCRIPTION_AMENDED' } })).toBe(1);
      expect(await prisma.notification.count({ where: { recipientId: s.patientId, type: 'PRESCRIPTION_ISSUED' } })).toBe(2);
    });

    it('profile edits reach new prescriptions only; issued versions keep their header snapshot', async () => {
      const s = await setup();
      await draft(s).expect(200);
      await issue(s).expect(200);
      await http().patch(`${api}/doctors/me/profile`).set(auth(s.doctorToken)).send({ qualifications: 'MBBS, MD', clinicName: 'Sunrise Clinic', clinicAddress: '12 Park Road', clinicPhone: '0674 2500000' }).expect(200);
      await draft(s, { ...CONTENT, advice: 'Rest' }).expect(200);
      await issue(s, { amendmentReason: 'Added advice' }).expect(200);
      const pv = (await http().get(P(s.id)).set(auth(s.token)).expect(200)).body;
      const header = async (n: number) => (await prisma.prescriptionVersion.findFirstOrThrow({ where: { versionNo: n, prescription: { consultationId: s.id } } })).header as { doctor: Record<string, unknown> };
      expect((await header(1)).doctor.clinicName ?? null).toBeNull();
      expect((await header(2)).doctor).toMatchObject({ qualifications: 'MBBS, MD', clinicName: 'Sunrise Clinic', clinicAddress: '12 Park Road' });
      expect(pdfText(await pdfOf(`${P(s.id)}/versions/2/pdf`, s.token))).toContain('Sunrise Clinic');
      expect(pdfText(await pdfOf(`${P(s.id)}/versions/1/pdf`, s.token))).not.toContain('Sunrise Clinic');
      expect(pv.currentVersion).toBe(2);
    });

    it('letterhead: validated, own only, published copy frozen into new versions; earlier ones never change', async () => {
      const s = await setup();
      const other = await setup();
      const L = `${api}/doctors/me/profile/letterhead`;
      const put = (token: string, letterhead: object, publish?: boolean) => http().put(L).set(auth(token)).send({ letterhead, publish });
      const get = async (token: string) => (await http().get(L).set(auth(token)).expect(200)).body;
      const lh = {
        name: 'Dr. Asha Rao', specialization: 'General Medicine', qualifications: ['MD', ' ', 'MBBS'], positions: ['Senior Consultant'],
        fellowships: ['FRCP'], awards: ['Gold Medal'], registrationNumber: 'KMC-12345', email: '', location: 'Ward 2', phone1: '0674 2500000', phone2: '',
        signatureText: 'Asha', advice: 'Drink water', investigations: 'CBC', followUp: 'After 1 week', hidden: ['awards'],
        align: 'center', spacing: 'compact', dividers: true, logoSide: 'left', logoSize: 'small', signatureAlign: 'right', footerText: 'By appointment',
      };
      await http().get(L).expect(401);
      await http().get(L).set(auth(s.token)).expect(403);
      expect(await get(s.doctorToken)).toEqual({ saved: null, published: null });
      for (const bad of [{ name: ' ' }, { registrationNumber: '' }, { email: 'nope' }, { phone2: 'abc' }, { hidden: ['name'] }, { align: 'top' }, { qualifications: 'MBBS' }, { doctorId: 'x' }]) {
        await put(s.doctorToken, { ...lh, ...bad }).expect(400);
      }
      // Saving keeps a draft: nothing is published yet.
      const saved = (await put(s.doctorToken, lh).expect(200)).body;
      expect(saved.published).toBeNull();
      expect(saved.saved.qualifications).toEqual(['MD', 'MBBS']);
      await draft(s).expect(200);
      await issue(s).expect(200);
      await put(s.doctorToken, lh, true).expect(200);
      expect(await get(other.doctorToken)).toEqual({ saved: null, published: null });

      await draft(s).expect(200);
      await issue(s, { amendmentReason: 'New letterhead' }).expect(200);
      const stored = async () => (await prisma.prescriptionVersion.findMany({ where: { prescription: { consultationId: s.id } }, orderBy: { versionNo: 'asc' } })).map((v) => v.header);
      const [h1, h2] = (await stored()) as { letterhead?: unknown; consultationDate?: string; patient: { id?: string } }[];
      expect(h1.letterhead).toBeNull();
      expect(h2.letterhead).toMatchObject({ positions: ['Senior Consultant'], fellowships: ['FRCP'] });
      expect(JSON.stringify(h2)).not.toContain('Drink water');
      expect(h2.patient.id).toMatch(/^PT-[0-9A-F]{8}$/);
      const pdf = pdfText(await pdfOf(`${P(s.id)}/versions/2/pdf`, s.token));
      for (const text of ['Senior Consultant', 'FRCP', 'By appointment', 'Ward 2', 'Clinical Impression']) expect(pdf).toContain(text);
      expect(pdf).not.toContain('Gold Medal');
      expect(pdfText(await pdfOf(`${P(s.id)}/versions/1/pdf`, s.token))).not.toContain('Senior Consultant');

      const before = await stored();
      await put(s.doctorToken, { ...lh, positions: ['Changed'] }, true).expect(200);
      expect(await stored()).toEqual(before);
    });

    it('preconditions: draft, content, NMC verification, signature — and nothing is stored when refused', async () => {
      const s = await setup();
      expect((await issue(s).expect(409)).body.code).toBe('NO_DRAFT');
      await draft(s, { medicines: [], investigations: [], diagnosis: 'Only a diagnosis' }).expect(200);
      expect((await issue(s).expect(400)).body.code).toBe('EMPTY_PRESCRIPTION');

      const unverified = await setup({ verified: false });
      await draft(unverified).expect(200);
      expect((await issue(unverified).expect(403)).body.code).toBe('NMC_VERIFICATION_REQUIRED');

      const unsigned = await setup({ signature: false });
      await draft(unsigned).expect(200);
      expect((await issue(unsigned).expect(409)).body.code).toBe('SIGNATURE_REQUIRED');

      for (const x of [s, unverified, unsigned]) {
        expect(await prescriptionFiles(x.patientId)).toBe(0);
        expect(await prisma.prescriptionVersion.count({ where: { prescription: { consultationId: x.id } } })).toBe(0);
      }
    });

    it('a stale expectedRevision is refused', async () => {
      const s = await setup();
      await draft(s).expect(200);
      await draft(s, { ...CONTENT, advice: 'changed in another tab' }).expect(200);
      expect((await issue(s, { expectedRevision: 1 }).expect(409)).body).toMatchObject({ code: 'DRAFT_CHANGED', details: { draftRevision: 2 } });
    });

    it('double-click / concurrent issue: exactly one version, no orphaned PDF', async () => {
      const s = await setup();
      await draft(s).expect(200);
      const discard = jest.spyOn(storage, 'discardObject');
      const results = await Promise.all([issue(s), issue(s), issue(s)]);
      const codes = results.map((r) => r.status).sort();
      expect(codes.filter((c) => c === 200)).toHaveLength(1);
      for (const r of results.filter((x) => x.status !== 200)) expect(['DRAFT_CHANGED', 'NO_DRAFT']).toContain(r.body.code);
      expect(await prisma.prescriptionVersion.count({ where: { prescription: { consultationId: s.id } } })).toBe(1);
      expect(await prescriptionFiles(s.patientId)).toBe(1);
      // Every loser that had already stored a PDF removed it.
      for (const [key] of discard.mock.calls) expect(await provider.exists(key as string)).toBe(false);
    });

    it('records the patient language; no translation is invented when none is configured', async () => {
      const s = await setup({ language: 'hi' });
      await draft(s).expect(200);
      const v1 = (await issue(s).expect(200)).body;
      expect(v1).toMatchObject({ patientLanguage: 'hi', translation: { status: 'UNAVAILABLE' } });
      expect(v1.translation.note).toMatch(/English prescription is the valid one/);
      expect(await prescriptionFiles(s.patientId)).toBe(1); // only the English PDF
    });
  });

  // ============================================================================================ access
  describe('prescription history', () => {
    const H = `${api}/doctors/me/prescriptions`;
    it('lists issued versions for the own doctor only, with phone search, date ranges and sorting; snapshots are untouched', async () => {
      const s = await setup();
      const other = await setup();
      const rev = (await draft(s).expect(200)).body.draftRevision;
      await issue(s, { expectedRevision: rev }).expect(200);
      await draft(s).expect(200);
      await issue(s, { amendmentReason: 'dose fix' }).expect(200);
      await draft(other).expect(200);
      await issue(other).expect(200);
      const mobile = (await prisma.patient.findUniqueOrThrow({ where: { id: s.patientId } })).mobile;
      const before = await prisma.prescriptionVersion.findMany({ where: { prescription: { consultationId: s.id } }, orderBy: { versionNo: 'asc' } });

      const list = async (qs: string, token = s.doctorToken) => (await http().get(`${H}${qs}`).set(auth(token)).expect(200)).body;
      const all = await list('');
      expect(all.total).toBe(2);
      expect(all.items.map((i: { versionNo: number }) => i.versionNo)).toEqual([2, 1]); // newest first
      expect(all.items[0]).toMatchObject({ consultationId: s.id, publicId: s.publicId, patientName: 'Ravi Kumar', patientMobile: mobile });
      expect((await list('?sort=oldest')).items.map((i: { versionNo: number }) => i.versionNo)).toEqual([1, 2]);
      expect((await list(`?q=${mobile.slice(-6)}`)).total).toBe(2);
      expect((await list('?q=Ravi')).total).toBe(2);
      expect((await list('?q=0000000')).total).toBe(0);
      expect((await list('?range=3m')).total).toBe(2);
      const day = new Date().toISOString().slice(0, 10);
      expect((await list(`?range=custom&from=${day}&to=${day}`)).total).toBe(2);
      expect((await list('?range=custom&from=2020-01-01&to=2020-01-02')).total).toBe(0);
      await http().get(`${H}?range=custom&from=${day}`).set(auth(s.doctorToken)).expect(400);
      await http().get(`${H}?range=nonsense`).set(auth(s.doctorToken)).expect(400);
      // Backdate one version to prove the 3-month window really filters.
      await prisma.$executeRawUnsafe(`ALTER TABLE prescription_versions DISABLE TRIGGER USER`);
      await prisma.prescriptionVersion.update({ where: { id: before[0].id }, data: { issuedAt: new Date(Date.now() - 200 * DAY) } });
      await prisma.$executeRawUnsafe(`ALTER TABLE prescription_versions ENABLE TRIGGER USER`);
      expect((await list('?range=3m')).total).toBe(1);
      expect((await list('?range=6m')).total).toBe(1);
      expect((await list('?range=all')).total).toBe(2);
      // Another doctor sees only their own; the patient cannot call it.
      expect((await list(`?q=${mobile.slice(-6)}`, other.doctorToken)).total).toBe(0);
      expect((await list('', other.doctorToken)).total).toBe(1);
      await http().get(H).set(auth(s.token)).expect(403);
      await http().get(H).expect(401);
      // Reading history never rewrites an issued version.
      const after = await prisma.prescriptionVersion.findMany({ where: { prescription: { consultationId: s.id } }, orderBy: { versionNo: 'asc' } });
      expect(after.map((v) => [v.contentSha256, v.content, v.header])).toEqual(before.map((v) => [v.contentSha256, v.content, v.header]));
    });
  });

  describe('authorization and access windows', () => {
    it('other doctors and patients cannot read or act (IDOR)', async () => {
      const s = await setup();
      const other = await setup();
      await draft(s).expect(200);
      await issue(s).expect(200);
      await http().get(D(s.id)).set(auth(other.doctorToken)).expect(404);
      await draft({ doctorToken: other.doctorToken, id: s.id }).expect(404);
      await issue({ doctorToken: other.doctorToken, id: s.id }).expect(404);
      await http().get(`${D(s.id)}/versions/1/pdf`).set(auth(other.doctorToken)).expect(404);
      await http().get(P(s.id)).set(auth(other.token)).expect(404);
      await http().get(`${P(s.id)}/versions/1/pdf`).set(auth(other.token)).expect(404);
      await http().get(D(s.id)).set(auth(s.token)).expect(403); // patient on doctor route
      await http().get(P(s.id)).set(auth(s.doctorToken)).expect(403);
      await http().get(P(s.id)).expect(401);
      await http().get(`${api}/doctors/me/consultations/not-a-uuid/prescription`).set(auth(s.doctorToken)).expect(400);
    });

    it('closed consultation: read-only; patient keeps access 90 days from issue, doctor 7 days from closure', async () => {
      const s = await setup();
      await draft(s).expect(200);
      await issue(s).expect(200);
      await draft(s).expect(200); // leftover draft at closure
      await http().post(`${api}/doctors/me/consultations/${s.id}/close`).set(auth(s.doctorToken)).send({ type: 'END' }).expect(200);

      expect((await http().get(D(s.id)).set(auth(s.doctorToken)).expect(200)).body.canEdit).toBe(false);
      expect((await draft(s).expect(409)).body.code).toBe('CONSULTATION_CLOSED');
      expect((await issue(s, { amendmentReason: 'late change' }).expect(409)).body.code).toBe('CONSULTATION_CLOSED');
      expect((await http().delete(`${D(s.id)}/draft`).set(auth(s.doctorToken)).expect(409)).body.code).toBe('CONSULTATION_CLOSED');
      await http().get(P(s.id)).set(auth(s.token)).expect(200);
      await pdfOf(`${D(s.id)}/versions/1/pdf`, s.doctorToken);

      await prisma.consultation.update({ where: { id: s.id }, data: { closedAt: new Date(Date.now() - 8 * DAY) } });
      await http().get(`${D(s.id)}/versions/1/pdf`).set(auth(s.doctorToken)).expect(404); // doctor window over
      await http().get(`${P(s.id)}/versions/1/pdf`).set(auth(s.token)).expect(200); // patient still within 90 days

      // RET-05 (client decision): the patient's 90 calendar days run from GENERATION, not closure.
      await prisma.consultation.update({ where: { id: s.id }, data: { closedAt: new Date(Date.now() - 91 * DAY) } });
      await http().get(`${P(s.id)}/versions/1/pdf`).set(auth(s.token)).expect(200); // issued just now → still open
      // Age the issue date (test DB only: prescription versions are append-only, so the trigger is paused here).
      const issued = new Date(Date.now() - 92 * DAY);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('ALTER TABLE prescription_versions DISABLE TRIGGER prescription_versions_append_only');
        await tx.prescriptionVersion.updateMany({ where: { prescription: { consultationId: s.id } }, data: { issuedAt: issued } });
        await tx.$executeRawUnsafe('ALTER TABLE prescription_versions ENABLE TRIGGER prescription_versions_append_only');
      });
      expect((await http().get(P(s.id)).set(auth(s.token)).expect(409)).body.code).toBe('DOCUMENT_ACCESS_EXPIRED');
      expect((await http().get(`${P(s.id)}/versions/1/pdf`).set(auth(s.token)).expect(409)).body.code).toBe('DOCUMENT_ACCESS_EXPIRED');
    });

    it('the patient cannot delete or replace a prescription in their library', async () => {
      const s = await setup();
      await draft(s).expect(200);
      await issue(s).expect(200);
      const docId = (await http().get(P(s.id)).set(auth(s.token))).body.documentId;
      expect((await http().delete(`${api}/patients/me/documents/${docId}`).set(auth(s.token)).expect(409)).body.code).toBe('DOCUMENT_NOT_DELETABLE');
      const r = await http().put(`${api}/patients/me/documents/${docId}/file`).set(auth(s.token))
        .attach('file', makePdf(`forged ${run}`), { filename: 'forged.pdf', contentType: 'application/pdf' });
      expect([r.status, r.body.code]).toEqual([409, 'DOCUMENT_NOT_REPLACEABLE']);
      expect((await http().get(P(s.id)).set(auth(s.token))).body.currentVersion).toBe(1);
    });
  });

  // ============================================================================================ integrity
  describe('integrity and failures', () => {
    it('issued versions are immutable in the database', async () => {
      const s = await setup();
      await draft(s).expect(200);
      await issue(s).expect(200);
      const v = await prisma.prescriptionVersion.findFirstOrThrow({ where: { prescription: { consultationId: s.id } } });
      await expect(prisma.prescriptionVersion.update({ where: { id: v.id }, data: { amendmentReason: 'tampered' } })).rejects.toThrow(/append-only/i);
      await expect(prisma.prescriptionVersion.delete({ where: { id: v.id } })).rejects.toThrow(/append-only/i);
      await expect(prisma.$executeRawUnsafe(`UPDATE prescription_versions SET version_no = 0 WHERE id = '${v.id}'`)).rejects.toThrow();
    });

    it('storage down: 503, draft kept, nothing recorded', async () => {
      const s = await setup();
      await draft(s).expect(200);
      jest.spyOn(provider, 'put').mockRejectedValueOnce(new StorageUnavailableError('simulated outage'));
      expect((await issue(s).expect(503)).body.code).toBe('STORAGE_UNAVAILABLE');
      expect((await http().get(D(s.id)).set(auth(s.doctorToken))).body).toMatchObject({ currentVersion: 0, draftRevision: 1 });
      expect(await prescriptionFiles(s.patientId)).toBe(0);
    });

    it('PDF stored but the database write fails: the PDF is removed and the draft survives', async () => {
      const s = await setup();
      await draft(s).expect(200);
      const put = jest.spyOn(provider, 'put');
      jest.spyOn(audit, 'record').mockRejectedValueOnce(new Error('simulated database failure'));
      await issue(s).expect(500);
      const key = put.mock.calls[0][0];
      expect(await provider.exists(key)).toBe(false);
      expect(await prescriptionFiles(s.patientId)).toBe(0);
      expect(await prisma.patientDocument.count({ where: { patientId: s.patientId } })).toBe(0);
      expect((await http().get(D(s.id)).set(auth(s.doctorToken))).body).toMatchObject({ currentVersion: 0, draftRevision: 1 });
      await issue(s).expect(200); // and a retry works
    });
  });
});
