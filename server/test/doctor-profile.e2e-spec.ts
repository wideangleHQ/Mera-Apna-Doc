import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { rmSync } from 'node:fs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import { makePdf } from './fixtures/pdf';
import { makePng } from './fixtures/images';

const api = '/api/v1';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
let n = 0;

describe('Doctor profile (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const newDoctor = async () => {
    const mobile = `8${block}${String(++n).padStart(4, '0')}`;
    const res = await http().post(`${api}/auth/doctor/register`).send({
      name: 'Profile Doc', department: 'Orthopaedics', mobile, email: 'profile@example.com',
      registrationNumber: `PF-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    return { id: res.body.doctor.id as string, token: res.body.tokens.accessToken as string, mobile: res.body.doctor.mobile as string };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    await app.close();
    rmSync(process.env.STORAGE_LOCAL_DIR!, { recursive: true, force: true });
  });

  it('reads and updates only the permitted fields, validates them, and audits names only', async () => {
    const d = await newDoctor();
    const before = (await http().get(`${api}/doctors/me/profile`).set(auth(d.token)).expect(200)).body;
    expect(before).toMatchObject({ name: 'Profile Doc', dateOfBirth: null, gender: null, qualifications: null, registrationCertificate: null });

    const patch = { department: 'Joint Replacement', email: 'New@Example.com', dateOfBirth: '1980-04-23', gender: 'MALE', qualifications: 'MBBS, MS', clinicName: 'Apollo Ortho', clinicAddress: '123 Health Lane', clinicPhone: '+91 9437000000' };
    const after = (await http().patch(`${api}/doctors/me/profile`).set(auth(d.token)).send(patch).expect(200)).body;
    expect(after).toMatchObject({ department: 'Joint Replacement', email: 'new@example.com', dateOfBirth: '1980-04-23', gender: 'MALE', qualifications: 'MBBS, MS', clinicName: 'Apollo Ortho' });
    // Identity fields are untouched, and an empty string clears an optional field.
    expect(after).toMatchObject({ name: before.name, mobile: d.mobile, registrationNumber: before.registrationNumber, registrationAuthority: 'Test Council' });
    expect((await http().patch(`${api}/doctors/me/profile`).set(auth(d.token)).send({ clinicName: '  ' }).expect(200)).body.clinicName).toBeNull();

    // Read-only fields are refused, not silently ignored; bad values get 400.
    for (const body of [{ mobile: '+919999999999' }, { name: 'Other' }, { registrationNumber: 'X' }, { registrationAuthority: 'X' }, { nmcStatus: 'VERIFIED' }, { code: 'ABC' }]) {
      await http().patch(`${api}/doctors/me/profile`).set(auth(d.token)).send(body).expect(400);
    }
    await http().patch(`${api}/doctors/me/profile`).set(auth(d.token)).send({ email: 'nope' }).expect(400);
    await http().patch(`${api}/doctors/me/profile`).set(auth(d.token)).send({ gender: 'ROBOT' }).expect(400);
    await http().patch(`${api}/doctors/me/profile`).set(auth(d.token)).send({ clinicPhone: 'call me' }).expect(400);
    expect((await http().patch(`${api}/doctors/me/profile`).set(auth(d.token)).send({ dateOfBirth: '2999-01-01' }).expect(400)).body.code).toBe('INVALID_DATE_OF_BIRTH');
    const row = await prisma.doctor.findUniqueOrThrow({ where: { id: d.id } });
    expect([row.name, row.mobile, row.nmcStatus]).toEqual(['Profile Doc', d.mobile, 'PENDING']);

    const logs = await prisma.auditLog.findMany({ where: { action: 'DOCTOR_PROFILE_UPDATED', actorId: d.id } });
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs.map((l) => l.metadata))).not.toContain('Apollo');
    await http().patch(`${api}/doctors/me/profile`).send({}).expect(401);
  });

  it('registration certificate: private, validated, replaceable, removable; only the owner can read it', async () => {
    const d = await newDoctor();
    const other = await newDoctor();
    const url = `${api}/doctors/me/registration-certificate`;
    await http().get(url).set(auth(d.token)).expect(404);
    const pdf = makePdf();
    const up = (await http().put(url).set(auth(d.token)).attach('file', pdf, { filename: 'cert.pdf', contentType: 'application/pdf' }).expect(200)).body;
    expect(up).toMatchObject({ kind: 'certificate', mimeType: 'application/pdf', replaced: false });
    const got = await http().get(url).set(auth(d.token)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(got.headers['cache-control']).toBe('private, no-store');
    expect(got.headers['content-type']).toMatch(/pdf/);
    // Another doctor has their own (empty) slot: nothing of d's is reachable.
    await http().get(url).set(auth(other.token)).expect(404);
    // Wrong type or content is refused; a replace swaps the pointer; the profile shows metadata only.
    await http().put(url).set(auth(d.token)).attach('file', Buffer.from('MZ-not-a-document'), { filename: 'x.pdf', contentType: 'application/pdf' }).expect(400);
    expect((await http().put(url).set(auth(d.token)).attach('file', makePng(40, 20), { filename: 'c.png', contentType: 'image/png' }).expect(200)).body.replaced).toBe(true);
    const profile = (await http().get(`${api}/doctors/me/profile`).set(auth(d.token)).expect(200)).body;
    expect(profile.registrationCertificate).toMatchObject({ kind: 'certificate', mimeType: 'image/png' });
    expect(JSON.stringify(profile)).not.toMatch(/storageKey|https?:\/\//);
    await http().delete(url).set(auth(d.token)).expect(204);
    await http().get(url).set(auth(d.token)).expect(404);
    await http().get(url).expect(401);
  });

  it('subscription history: status comes from the stored period, onboarding is never a plan, open checkouts are listed', async () => {
    const d = await newDoctor();
    const day = 86_400_000;
    const plan = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { code: 'QUARTERLY' } });
    const mk = async (feeType: 'ONBOARDING' | 'PLAN', purpose: 'ONBOARDING' | 'SUBSCRIPTION_PURCHASE', startOff: number, months: number, ref: string) => {
      const pay = await prisma.doctorPayment.create({ data: { reference: ref, doctorId: d.id, purpose, feeType, amountPaise: 200000, gateway: 'razorpay', status: 'CAPTURED', paidAt: new Date(), ...(feeType === 'PLAN' ? { planId: plan.id, planCode: 'QUARTERLY', durationMonths: months } : {}) } });
      await prisma.doctorSubscription.create({
        data: {
          doctorId: d.id, feeType, doctorPaymentId: pay.id, amountPaise: 200000, currency: 'INR', paidAt: new Date(),
          ...(feeType === 'PLAN' ? { planId: plan.id, planCode: 'QUARTERLY', planName: 'Quarterly', durationMonths: months, periodStart: new Date(Date.now() + startOff * day), periodEnd: new Date(Date.now() + (startOff + months * 30) * day) } : {}),
        },
      });
    };
    await mk('ONBOARDING', 'ONBOARDING', 0, 0, `dp_${run}_a`);
    await mk('PLAN', 'SUBSCRIPTION_PURCHASE', -200, 3, `dp_${run}_b`); // ended
    await mk('PLAN', 'SUBSCRIPTION_PURCHASE', -10, 3, `dp_${run}_c`); // running
    await prisma.doctorPayment.create({ data: { reference: `dp_${run}_d`, doctorId: d.id, purpose: 'SUBSCRIPTION_PURCHASE', feeType: 'PLAN', planId: plan.id, planCode: 'QUARTERLY', durationMonths: 3, amountPaise: 1, gateway: 'razorpay', status: 'AUTHORIZED' } });
    const h = (await http().get(`${api}/doctors/me/subscription/history`).set(auth(d.token)).expect(200)).body;
    const by = Object.fromEntries(h.charges.map((c: { paymentReference: string; status: string }) => [c.paymentReference, c.status]));
    expect(by).toEqual({ [`dp_${run}_a`]: 'PAID', [`dp_${run}_b`]: 'EXPIRED', [`dp_${run}_c`]: 'ACTIVE' });
    expect(h.pending.map((x: { paymentReference: string }) => x.paymentReference)).toEqual([`dp_${run}_d`]);
    const other = await newDoctor();
    const oh = (await http().get(`${api}/doctors/me/subscription/history`).set(auth(other.token)).expect(200)).body;
    expect(oh.charges).toEqual([]);
    expect(oh.pending).toEqual([]);
  });

  it('needs clinic or personal details, takes one extra language, and edits bank details without exposing them', async () => {
    const d = await newDoctor();
    const patch = (body: object) => http().patch(`${api}/doctors/me/profile`).set(auth(d.token)).send(body);
    // Neither category: refused and nothing saved. Half a category does not count; either whole one does.
    expect((await patch({ department: 'Cardiology' }).expect(400)).body.code).toBe('CLINIC_OR_PERSONAL_REQUIRED');
    await patch({ clinicName: 'Only a name', gender: 'MALE', clinicAddress: '   ' }).expect(400);
    expect((await prisma.doctor.findUniqueOrThrow({ where: { id: d.id } })).department).toBe('Orthopaedics');
    await patch({ dateOfBirth: '1980-01-01', gender: 'MALE' }).expect(200);
    await patch({ clinicName: 'C', clinicAddress: 'A', dateOfBirth: null, gender: null }).expect(200);
    await patch({ clinicName: null }).expect(400);

    expect((await patch({ additionalLanguage: 'or' }).expect(200)).body.additionalLanguage).toBe('or');
    for (const bad of ['en', 'xx', ['hi', 'or']]) await patch({ additionalLanguage: bad }).expect(400);
    expect((await patch({ additionalLanguage: null }).expect(200)).body.additionalLanguage).toBeNull();

    const bank = (body: object) => http().put(`${api}/doctors/me/profile/bank-details`).set(auth(d.token)).send(body);
    const base = { accountHolderName: 'Profile Doc', ifsc: 'hdfc0001234' };
    expect((await bank(base).expect(400)).body.code).toBe('ACCOUNT_NUMBER_REQUIRED');
    await bank({ ...base, accountNumber: '12' }).expect(400);
    await bank({ ...base, ifsc: 'bad', accountNumber: '123456789012' }).expect(400);
    const saved = (await bank({ ...base, accountNumber: '123456789012' }).expect(200)).body;
    expect(saved.bankDetails).toMatchObject({ accountNumberLast4: '9012', ifsc: 'HDFC0001234' });
    expect(JSON.stringify(saved)).not.toContain('123456789012');
    // Leaving the number out keeps it.
    expect((await bank({ ...base, bankName: 'HDFC' }).expect(200)).body.bankDetails).toMatchObject({ accountNumberLast4: '9012', bankName: 'HDFC' });
    await bank({ ...base, upiId: 'not-a-upi' }).expect(400);
    expect((await bank({ ...base, upiId: ' Asha.V@OkHdfcBank ' }).expect(200)).body.bankDetails.upiId).toBe('asha.v@okhdfcbank');
    expect((await bank({ ...base, upiId: '' }).expect(200)).body.bankDetails.upiId).toBeNull();
    const row = await prisma.doctorBankDetails.findUniqueOrThrow({ where: { doctorId: d.id } });
    expect(row.accountNumberEncrypted).not.toContain('123456789012');
    const logs = await prisma.auditLog.findMany({ where: { action: 'DOCTOR_BANK_DETAILS_UPDATED', actorId: d.id } });
    expect(JSON.stringify(logs.map((l) => l.metadata))).not.toContain('9012');
    await http().put(`${api}/doctors/me/profile/bank-details`).send(base).expect(401);
  });
});
