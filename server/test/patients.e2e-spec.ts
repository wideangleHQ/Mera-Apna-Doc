import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readdirSync, rmSync } from 'node:fs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PasswordService } from '../src/auth/password.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { makePng } from './fixtures/images';

const api = '/api/v1';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
let n = 0;
const nextMobile = () => `6${block}${String(++n).padStart(4, '0')}`;

describe('Referrals & patients (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  /** referral (doctor) code -> that doctor's access token, so tests can create invitations. */
  const doctorTokens = new Map<string, string>();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  // ---------- helpers ----------
  const newDoctor = async (name = 'Kavya Rao') => {
    const res = await http()
      .post(`${api}/auth/doctor/register`)
      .send({
        name,
        department: 'Dermatology',
        mobile: `9${block}${String(++n).padStart(4, '0')}`,
        email: 'kavya@example.com',
        registrationNumber: `P5-${run}-${n}`,
        registrationAuthority: 'Kerala Medical Council',
        password: 'Doct0rPass1',
        confirmPassword: 'Doct0rPass1',
      })
      .expect(201);
    const token = res.body.tokens.accessToken as string;
    const ref = await http().post(`${api}/doctors/me/referral`).set(auth(token)).send({ languages: ['hi'] }).expect(201);
    doctorTokens.set(ref.body.code, token);
    return { id: res.body.doctor.id as string, token, code: ref.body.code as string };
  };

  /** What the patient app does: invitation code + passcode from the link, mobile typed by the patient. */
  const signIn = (mobile: string, invitationCode: string, passcode: string) =>
    http().post(`${api}/auth/patient/login`).send({ invitationCode, passcode, mobile });

  /** A signed-in patient: the doctor behind `referralCode` invites a fresh number, the patient opens the link. */
  const newPatient = async (referralCode: string) => {
    const mobile = nextMobile();
    const inv = await http()
      .post(`${api}/doctors/me/invitations`)
      .set(auth(doctorTokens.get(referralCode)!))
      .send({ patientName: 'Test Patient', mobile })
      .expect(201);
    const v = await signIn(mobile, inv.body.code, inv.body.passcode).expect(200);
    return {
      id: v.body.patient.id as string,
      token: v.body.tokens.accessToken as string,
      refreshToken: v.body.tokens.refreshToken as string,
      mobile,
      invitationCode: inv.body.code as string,
    };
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
    const dir = process.env.STORAGE_LOCAL_DIR!;
    try {
      if (readdirSync(dir).length >= 0) rmSync(dir, { recursive: true, force: true });
    } catch {
      /* nothing stored */
    }
  });

  // ======================================================================================================
  describe('doctor referral link (REF-01, REF-06)', () => {
    it('creates a link with languages and a manual WhatsApp share URL', async () => {
      const reg = await http()
        .post(`${api}/auth/doctor/register`)
        .send({
          name: 'Arjun Nair', department: 'ENT', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: 'a@example.com',
          registrationNumber: `P5-${run}-${n}`, registrationAuthority: 'TN Medical Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
        })
        .expect(201);
      const token = reg.body.tokens.accessToken;

      const none = await http().get(`${api}/doctors/me/referral`).set(auth(token)).expect(404);
      expect(none.body.code).toBe('REFERRAL_NOT_CREATED');

      const bad = await http().post(`${api}/doctors/me/referral`).set(auth(token)).send({ languages: ['hi', 'xx'] }).expect(400);
      expect(bad.body.details[0].field).toBe('languages');

      const res = await http().post(`${api}/doctors/me/referral`).set(auth(token)).send({ languages: ['mr', 'hi'] }).expect(201);
      expect(res.body.code).toMatch(/^[A-Z2-9]{8}$/);
      expect(res.body.link).toBe(`http://localhost:5173/r/${res.body.code}`);
      expect(res.body).not.toHaveProperty('passcode'); // passcodes now belong to personal patient invitations
      expect(res.body.languages.map((l: { code: string }) => l.code)).toEqual(['en', 'hi', 'mr']);
      expect(res.body.shareText).toContain('Dr. Arjun Nair');
      expect(res.body.whatsappShareUrl).toBe(`https://wa.me/?text=${encodeURIComponent(res.body.shareText)}`);

      // Change languages: same code.
      const upd = await http().patch(`${api}/doctors/me/referral/languages`).set(auth(token)).send({ languages: ['ta'] }).expect(200);
      expect(upd.body.code).toBe(res.body.code);
      expect(upd.body.languages.map((l: { code: string }) => l.code)).toEqual(['en', 'ta']);

      // New link: old code stops working, but stays tied to the same doctor on record.
      const fresh = await http().post(`${api}/doctors/me/referral`).set(auth(token)).send({}).expect(201);
      expect(fresh.body.code).not.toBe(res.body.code);
      await http().get(`${api}/referrals/${res.body.code}`).expect(404);
      await http().get(`${api}/referrals/${fresh.body.code}`).expect(200);
      const old = await prisma.doctorReferral.findUniqueOrThrow({ where: { code: res.body.code } });
      expect(old).toMatchObject({ active: false, doctorId: reg.body.doctor.id });
    });

    it('is doctor-only', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      await http().get(`${api}/doctors/me/referral`).expect(401);
      await http().get(`${api}/doctors/me/referral`).set(auth(p.token)).expect(403);
      await http().post(`${api}/doctors/me/referral`).set(auth(p.token)).send({}).expect(403);
    });
  });

  // ======================================================================================================
  describe('referral resolution (public)', () => {
    it('shows only the doctor’s name, department and availability — never the full profile', async () => {
      const d = await newDoctor('Ishaan Gupta');
      const res = await http().get(`${api}/referrals/${d.code.toLowerCase().replace(/(.{4})/, '$1-')}`).expect(200);
      expect(res.body).toEqual({
        code: d.code,
        doctor: { displayName: 'Dr. Ishaan Gupta', department: 'Dermatology', hasPhoto: false },
        languages: [{ code: 'en', name: 'English' }, { code: 'hi', name: 'Hindi (हिन्दी)' }],
        acceptingNewConsultations: true,
        unavailableMessage: null,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/mobile|email|registration|\+91/i);
    });

    it.each([
      ['malformed', 'abc'],
      ['wrong characters', 'K7MQ2XP0'],
      ['unknown', 'ZZZZZZZZ'],
      ['path-like', '..%2F..%2Fetc'],
    ])('invalid code (%s) → 404 REFERRAL_NOT_FOUND', async (_n, code) => {
      const res = await http().get(`${api}/referrals/${code}`).expect(404);
      expect(res.body).toMatchObject({ code: 'REFERRAL_NOT_FOUND', statusCode: 404 });
    });

    it('a deleted (NMC-rejected) doctor’s link is invalid, with the same answer', async () => {
      const d = await newDoctor();
      const staff = await prisma.staffUser.create({
        data: { role: 'VERIFIER', name: 'V', email: `p5-v-${run}-${n}@test.local`, passwordHash: await new PasswordService().hash('Staff-Passw0rd-123') },
      });
      const st = (await http().post(`${api}/auth/staff/login`).send({ email: staff.email, password: 'Staff-Passw0rd-123' })).body.tokens.accessToken;
      await http().post(`${api}/admin/doctors/${d.id}/nmc/reject`).set(auth(st)).send({ reason: 'Not on the NMC register at all.' }).expect(200);
      const res = await http().get(`${api}/referrals/${d.code}`).expect(404);
      expect(res.body.code).toBe('REFERRAL_NOT_FOUND');
    });

    it('a paused doctor shows "Currently Unavailable"', async () => {
      const d = await newDoctor();
      await prisma.doctor.update({ where: { id: d.id }, data: { serviceStatus: 'HARD_PAUSED' } });
      const res = await http().get(`${api}/referrals/${d.code}`).expect(200);
      expect(res.body).toMatchObject({ acceptingNewConsultations: false, unavailableMessage: 'Currently Unavailable' });
    });

    it('serves the doctor’s photo to link holders', async () => {
      const d = await newDoctor();
      await http().get(`${api}/referrals/${d.code}/doctor-photo`).expect(404);
      await http()
        .put(`${api}/doctors/me/photo`)
        .set(auth(d.token))
        .attach('file', makePng(10, 10), { filename: 'p.png', contentType: 'image/png' })
        .expect(200);
      await http().get(`${api}/referrals/${d.code}/doctor-photo`).expect(200).expect('content-type', 'image/png');
    });
  });

  // ======================================================================================================
  describe('patient invitations: doctor enters name + mobile; patient signs in with the link + mobile', () => {
    const invite = (doctorToken: string, patientName: string, mobile: string) =>
      http().post(`${api}/doctors/me/invitations`).set(auth(doctorToken)).send({ patientName, mobile });

    it("creates a personal link whose passcode is the patient's first 3 letters + last 4 digits", async () => {
      const d = await newDoctor('Kavya Rao');
      const mobile = nextMobile();
      const res = await invite(d.token, '  Ravi   Kumar ', `+91 ${mobile}`).expect(201);
      expect(res.body).toMatchObject({
        patientName: 'Ravi Kumar',
        mobile: `+91${mobile}`,
        passcode: `RAV${mobile.slice(-4)}`,
        status: 'ACTIVE',
        firstUsedAt: null,
      });
      expect(res.body.link).toBe(`http://localhost:5173/i/${res.body.code}?passcode=RAV${mobile.slice(-4)}`);
      expect(res.body.whatsappShareUrl).toBe(`https://wa.me/91${mobile}?text=${encodeURIComponent(res.body.shareText)}`);
      expect(res.body.shareText).toContain('Hello Ravi, Dr. Kavya Rao has invited you');

      const list = await http().get(`${api}/doctors/me/invitations`).set(auth(d.token)).expect(200);
      expect(list.body[0].id).toBe(res.body.id);

      // What the link opens: first name and doctor only — never the mobile number or passcode.
      const pub = await http().get(`${api}/invitations/${res.body.code}`).expect(200);
      expect(pub.body).toMatchObject({
        patientFirstName: 'Ravi',
        doctor: { displayName: 'Dr. Kavya Rao', department: 'Dermatology' },
        acceptingNewConsultations: true,
      });
      expect(JSON.stringify(pub.body)).not.toMatch(new RegExp(`${mobile}|${res.body.passcode}`));
    });

    it('rejects bad invitation input', async () => {
      const d = await newDoctor();
      await invite(d.token, '', nextMobile()).expect(400);
      await invite(d.token, '1234', nextMobile()).expect(400);
      await invite(d.token, 'Ravi', '12345').expect(400);
    });

    it('a new number gets an account (with the name the doctor entered); the same number later reuses it', async () => {
      const d = await newDoctor();
      const mobile = nextMobile();
      const inv = (await invite(d.token, 'Sunita Devi', mobile).expect(201)).body;

      const first = await signIn(mobile, inv.code, inv.passcode).expect(200);
      expect(first.body).toMatchObject({ isNewPatient: true, patient: { mobile: `+91${mobile}`, name: 'Sunita Devi', preferredLanguage: { code: 'hi' } } });
      const again = await signIn(` 0${mobile} `, inv.code, inv.passcode.toLowerCase()).expect(200);
      expect(again.body).toMatchObject({ isNewPatient: false, patient: { id: first.body.patient.id } });

      const listed = (await http().get(`${api}/doctors/me/invitations`).set(auth(d.token))).body.find((i: { id: string }) => i.id === inv.id);
      expect(listed.firstUsedAt).not.toBeNull();
    });

    it('a patient invited by a second doctor continues with the same account and sees both in history', async () => {
      const d1 = await newDoctor('Doc One');
      const d2 = await newDoctor('Doc Two');
      const mobile = nextMobile();
      const inv1 = (await invite(d1.token, 'Mohan Lal', mobile)).body;
      const inv2 = (await invite(d2.token, 'Mohan', mobile)).body; // second doctor types the name differently
      const first = await signIn(mobile, inv1.code, inv1.passcode).expect(200);
      const second = await signIn(mobile, inv2.code, inv2.passcode).expect(200);
      expect(second.body).toMatchObject({ isNewPatient: false, patient: { id: first.body.patient.id, name: 'Mohan Lal' } });
      expect(await prisma.patient.count({ where: { mobile: `+91${mobile}` } })).toBe(1);

      const t = second.body.tokens.accessToken;
      await http().post(`${api}/patients/me/consultations`).set(auth(t)).send({ invitationCode: inv1.code }).expect(201);
      await http().post(`${api}/patients/me/consultations`).set(auth(t)).send({ invitationCode: inv2.code }).expect(201);
      const history = (await http().get(`${api}/patients/me/consultations`).set(auth(t))).body;
      expect(history.items.map((c: { doctor: { displayName: string } }) => c.doctor.displayName).sort()).toEqual(['Dr. Doc One', 'Dr. Doc Two']);
    });

    it('simultaneous first logins with one number create exactly one account', async () => {
      const d = await newDoctor();
      const mobile = nextMobile();
      const inv = (await invite(d.token, 'Asha', mobile)).body;
      const results = await Promise.all([0, 1, 2, 3].map(() => signIn(mobile, inv.code, inv.passcode)));
      results.forEach((r) => expect(r.status).toBe(200));
      expect(new Set(results.map((r) => r.body.patient.id)).size).toBe(1);
      expect(results.filter((r) => r.body.isNewPatient)).toHaveLength(1);
    });

    it('a forwarded link is useless: only the invited number can sign in', async () => {
      const d = await newDoctor();
      const mobile = nextMobile();
      const inv = (await invite(d.token, 'Ravi', mobile)).body;
      const stranger = nextMobile();
      const res = await signIn(stranger, inv.code, inv.passcode).expect(401);
      expect(res.body.code).toBe('MOBILE_MISMATCH');
      expect(await prisma.patient.findUnique({ where: { mobile: `+91${stranger}` } })).toBeNull();
    });

    it('rejects a wrong passcode', async () => {
      const d = await newDoctor();
      const mobile = nextMobile();
      const inv = (await invite(d.token, 'Ravi', mobile)).body;
      const res = await signIn(mobile, inv.code, 'ABC0000').expect(401);
      expect(res.body.code).toBe('PASSCODE_INVALID');
      expect(await prisma.auditLog.count({ where: { action: 'PATIENT_LOGIN_FAILED', targetId: inv.id } })).toBe(1);
    });

    it.each([
      ['unknown', 'ZZZZZZZZ'],
      ['malformed', 'abc'],
    ])('rejects an invalid invitation code (%s) → 404 INVITATION_NOT_FOUND', async (_n, code) => {
      const res = await signIn(nextMobile(), code, 'RAV1234').expect(404);
      expect(res.body.code).toBe('INVITATION_NOT_FOUND');
      await http().get(`${api}/invitations/${code}`).expect(404);
    });

    it('revoked and replaced invitations stop working', async () => {
      const d = await newDoctor();
      const mobile = nextMobile();
      const a = (await invite(d.token, 'Ravi', mobile)).body;
      const b = (await invite(d.token, 'Ravindra', mobile)).body; // replaces a
      await signIn(mobile, a.code, a.passcode).expect(404);
      await signIn(mobile, b.code, b.passcode).expect(200);
      await http().delete(`${api}/doctors/me/invitations/${b.id}`).set(auth(d.token)).expect(204);
      await signIn(mobile, b.code, b.passcode).expect(404);
      // Another doctor cannot revoke this doctor's invitations.
      const other = await newDoctor();
      const c = (await invite(d.token, 'Ravi', nextMobile())).body;
      await http().delete(`${api}/doctors/me/invitations/${c.id}`).set(auth(other.token)).expect(404);
    });

    it('rejects invalid mobile numbers and missing fields', async () => {
      const d = await newDoctor();
      const inv = (await invite(d.token, 'Ravi', nextMobile())).body;
      await signIn('12345', inv.code, inv.passcode).expect(400);
      await http().post(`${api}/auth/patient/login`).send({ mobile: nextMobile() }).expect(400);
    });

    it("a paused doctor's invitation still signs the patient in but cannot start a consultation", async () => {
      const d = await newDoctor();
      const mobile = nextMobile();
      const inv = (await invite(d.token, 'Ravi', mobile)).body;
      await prisma.doctor.update({ where: { id: d.id }, data: { serviceStatus: 'HARD_PAUSED' } });
      expect((await http().get(`${api}/invitations/${inv.code}`)).body).toMatchObject({
        acceptingNewConsultations: false,
        unavailableMessage: 'Currently Unavailable',
      });
      const res = await signIn(mobile, inv.code, inv.passcode).expect(200);
      const c = await http().post(`${api}/patients/me/consultations`).set(auth(res.body.tokens.accessToken)).send({ invitationCode: inv.code }).expect(409);
      expect(c.body.code).toBe('DOCTOR_UNAVAILABLE');
    });

    it("another patient's invitation cannot be used to start a consultation", async () => {
      const d = await newDoctor();
      const a = await newPatient(d.code);
      const bMobile = nextMobile();
      const bInv = (await invite(d.token, 'Bina', bMobile)).body;
      const res = await http().post(`${api}/patients/me/consultations`).set(auth(a.token)).send({ invitationCode: bInv.code }).expect(404);
      expect(res.body.code).toBe('INVITATION_NOT_FOUND');
      await http().post(`${api}/patients/me/consultations`).set(auth(a.token)).send({}).expect(400);
      await http().post(`${api}/patients/me/consultations`).set(auth(a.token)).send({ invitationCode: bInv.code, referralCode: d.code }).expect(400);
    });

    it('invitations are doctor-only; OTP endpoints do not exist', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      await http().post(`${api}/doctors/me/invitations`).send({ patientName: 'X', mobile: nextMobile() }).expect(401);
      await http().post(`${api}/doctors/me/invitations`).set(auth(p.token)).send({ patientName: 'X', mobile: nextMobile() }).expect(403);
      await http().post(`${api}/auth/patient/otp/request`).send({}).expect(404);
    });

    it("patient sessions refresh like everyone else's", async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      const row = await prisma.authSession.findFirstOrThrow({ where: { subjectId: p.id }, orderBy: { createdAt: 'desc' } });
      expect(row.role).toBe('PATIENT');
      await http().get(`${api}/patients/me`).set(auth(p.token)).expect(200);
      await http().post(`${api}/auth/refresh`).send({ refreshToken: p.refreshToken }).expect(200);
    });
  });

  // ======================================================================================================
  describe('patient profile', () => {
    it('account creation time is stored in UTC whatever the database session time zone', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      const me = (await http().get(`${api}/patients/me`).set(auth(p.token)).expect(200)).body;
      expect(Math.abs(new Date(me.createdAt).getTime() - Date.now())).toBeLessThan(60_000);
    });

    it('reads and updates name and language', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      const upd = await http().patch(`${api}/patients/me`).set(auth(p.token)).send({ name: '  Ravi Kumar ', preferredLanguage: 'ta' }).expect(200);
      expect(upd.body).toMatchObject({ name: 'Ravi Kumar', preferredLanguage: { code: 'ta', name: 'Tamil (தமிழ்)' } });
      await http().patch(`${api}/patients/me`).set(auth(p.token)).send({ preferredLanguage: 'fr' }).expect(400);
      await http().patch(`${api}/patients/me`).set(auth(p.token)).send({ mobile: '9999999999' }).expect(400); // not editable
    });
  });

  // ======================================================================================================
  describe('family members (PRO-02) and ownership', () => {
    it('full CRUD for your own family members', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      const add = await http()
        .post(`${api}/patients/me/family-members`)
        .set(auth(p.token))
        .send({ name: 'Meena', relationship: 'CHILD', dateOfBirth: '2015-06-21', gender: 'FEMALE' })
        .expect(201);
      expect(add.body).toMatchObject({ name: 'Meena', relationship: 'CHILD', dateOfBirth: '2015-06-21', gender: 'FEMALE' });
      const id = add.body.id;

      await http().patch(`${api}/patients/me/family-members/${id}`).set(auth(p.token)).send({ name: 'Meena K', dateOfBirth: null }).expect(200)
        .expect((r) => expect(r.body).toMatchObject({ name: 'Meena K', dateOfBirth: null, relationship: 'CHILD' }));
      expect((await http().get(`${api}/patients/me/family-members`).set(auth(p.token))).body).toHaveLength(1);

      await http().delete(`${api}/patients/me/family-members/${id}`).set(auth(p.token)).expect(204);
      await http().get(`${api}/patients/me/family-members/${id}`).set(auth(p.token)).expect(404);
      expect((await http().get(`${api}/patients/me/family-members`).set(auth(p.token))).body).toHaveLength(0);

      await http().post(`${api}/patients/me/family-members`).set(auth(p.token))
        .send({ name: 'X', relationship: 'COUSIN' }).expect(400);
      await http().post(`${api}/patients/me/family-members`).set(auth(p.token))
        .send({ name: 'X', relationship: 'CHILD', dateOfBirth: '2999-01-01' }).expect(400);
    });

    it('another patient can never read, change, remove or consult for your family member', async () => {
      const d = await newDoctor();
      const a = await newPatient(d.code);
      const b = await newPatient(d.code);
      const member = (await http().post(`${api}/patients/me/family-members`).set(auth(a.token)).send({ name: 'Asha', relationship: 'PARENT' }).expect(201)).body;

      for (const req of [
        http().get(`${api}/patients/me/family-members/${member.id}`),
        http().patch(`${api}/patients/me/family-members/${member.id}`).send({ name: 'Hacked' }),
        http().delete(`${api}/patients/me/family-members/${member.id}`),
      ]) {
        const res = await req.set(auth(b.token)).expect(404);
        expect(res.body.code).toBe('FAMILY_MEMBER_NOT_FOUND');
      }
      const consult = await http().post(`${api}/patients/me/consultations`).set(auth(b.token))
        .send({ referralCode: d.code, familyMemberId: member.id }).expect(404);
      expect(consult.body.code).toBe('FAMILY_MEMBER_NOT_FOUND');
      expect((await http().get(`${api}/patients/me/family-members`).set(auth(b.token))).body).toHaveLength(0);

      // A's record is untouched.
      const row = await prisma.familyMember.findUniqueOrThrow({ where: { id: member.id } });
      expect(row).toMatchObject({ name: 'Asha', patientId: a.id, deletedAt: null });
    });

    it('family members are not accounts: they cannot sign in and are not patients', async () => {
      const d = await newDoctor();
      const a = await newPatient(d.code);
      await http().post(`${api}/patients/me/family-members`).set(auth(a.token)).send({ name: 'Raju', relationship: 'SIBLING' }).expect(201);
      expect(await prisma.patient.count({ where: { name: 'Raju' } })).toBe(0);
    });
  });

  // ======================================================================================================
  describe('consultations: start, history, Consult Again', () => {
    it('starts a consultation for self or a family member; always records the initiating patient', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      const member = (await http().post(`${api}/patients/me/family-members`).set(auth(p.token)).send({ name: 'Meena', relationship: 'CHILD' })).body;

      const self = await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d.code }).expect(201);
      expect(self.body).toMatchObject({
        status: 'NOT_ACTIVATED',
        consultationId: null,
        reused: false,
        person: { type: 'SELF', familyMemberId: null },
        doctor: { displayName: 'Dr. Kavya Rao', department: 'Dermatology' },
      });
      expect(JSON.stringify(self.body.doctor)).not.toMatch(/mobile|email|registration/i);

      const fam = await http().post(`${api}/patients/me/consultations`).set(auth(p.token))
        .send({ referralCode: d.code, familyMemberId: member.id }).expect(201);
      expect(fam.body.person).toEqual({ type: 'FAMILY_MEMBER', familyMemberId: member.id, name: 'Meena' });
      expect(fam.body.id).not.toBe(self.body.id); // one consultation per person

      const rows = await prisma.consultation.findMany({ where: { id: { in: [self.body.id, fam.body.id] } } });
      rows.forEach((r) => expect(r.patientId).toBe(p.id));
    });

    it('does not create duplicates on repeated taps (reuses the unpaid one)', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      const results = await Promise.all(
        [0, 1, 2].map(() => http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d.code })),
      );
      const ids = new Set(results.map((r) => r.body.id));
      expect(ids.size).toBe(1);
      expect(await prisma.consultation.count({ where: { patientId: p.id } })).toBe(1);
    });

    it('a paused doctor cannot receive new consultations ("Currently Unavailable")', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      for (const status of ['BUFFER', 'HARD_PAUSED'] as const) {
        await prisma.doctor.update({ where: { id: d.id }, data: { serviceStatus: status } });
        const res = await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d.code }).expect(409);
        expect(res.body).toMatchObject({ code: 'DOCTOR_UNAVAILABLE', message: 'Currently Unavailable' });
      }
      expect(await prisma.consultation.count({ where: { patientId: p.id } })).toBe(0);
      await prisma.doctor.update({ where: { id: d.id }, data: { serviceStatus: 'ACTIVE' } });
      await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d.code }).expect(201);
    });

    it('cannot start with an invalid referral code or for a removed family member', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      const bad = await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: 'ZZZZZZZZ' }).expect(404);
      expect(bad.body.code).toBe('REFERRAL_NOT_FOUND');

      const member = (await http().post(`${api}/patients/me/family-members`).set(auth(p.token)).send({ name: 'Old', relationship: 'OTHER' })).body;
      await http().delete(`${api}/patients/me/family-members/${member.id}`).set(auth(p.token)).expect(204);
      await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d.code, familyMemberId: member.id }).expect(404);
    });

    it('history shows your consultations only, with filters', async () => {
      const d1 = await newDoctor('Doc One');
      const d2 = await newDoctor('Doc Two');
      const p = await newPatient(d1.code);
      const other = await newPatient(d1.code);
      const member = (await http().post(`${api}/patients/me/family-members`).set(auth(p.token)).send({ name: 'Kid', relationship: 'CHILD' })).body;

      await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d1.code }).expect(201);
      await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d2.code }).expect(201); // several doctors (PRO-03)
      const famC = await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d1.code, familyMemberId: member.id }).expect(201);
      const otherC = await http().post(`${api}/patients/me/consultations`).set(auth(other.token)).send({ referralCode: d1.code }).expect(201);

      const all = (await http().get(`${api}/patients/me/consultations`).set(auth(p.token)).expect(200)).body;
      expect(all.total).toBe(3);
      expect(all.items.map((c: { doctor: { displayName: string } }) => c.doctor.displayName).sort()).toEqual(['Dr. Doc One', 'Dr. Doc One', 'Dr. Doc Two']);
      expect((await http().get(`${api}/patients/me/consultations?self=true`).set(auth(p.token))).body.total).toBe(2);
      expect((await http().get(`${api}/patients/me/consultations?familyMemberId=${member.id}`).set(auth(p.token))).body.items.map((c: { id: string }) => c.id)).toEqual([famC.body.id]);

      // Unauthorised access to someone else's consultation → 404, not 403 (existence is not revealed).
      const res = await http().get(`${api}/patients/me/consultations/${otherC.body.id}`).set(auth(p.token)).expect(404);
      expect(res.body.code).toBe('CONSULTATION_NOT_FOUND');
      await http().post(`${api}/patients/me/consultations/${otherC.body.id}/consult-again`).set(auth(p.token)).expect(404);
      await http().get(`${api}/patients/me/consultations/${otherC.body.id}/doctor-photo`).set(auth(p.token)).expect(404);
    });

    it('Consult Again creates a new consultation and never modifies the old one', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      const member = (await http().post(`${api}/patients/me/family-members`).set(auth(p.token)).send({ name: 'Meena', relationship: 'CHILD' })).body;
      const first = (await http().post(`${api}/patients/me/consultations`).set(auth(p.token)).send({ referralCode: d.code, familyMemberId: member.id })).body;

      const early = await http().post(`${api}/patients/me/consultations/${first.id}/consult-again`).set(auth(p.token)).expect(409);
      expect(early.body.code).toBe('CONSULTATION_NOT_STARTED');

      // Simulate the first consultation having run and closed (Phase 6+ will do this for real).
      await prisma.consultation.update({ where: { id: first.id }, data: { status: 'CLOSED_DOCTOR', publicId: `MAD-${run}`, activatedAt: new Date(), closedAt: new Date() } });
      const before = await prisma.consultation.findUniqueOrThrow({ where: { id: first.id } });

      // Works even after the doctor replaced their link — the consultation stays with the original doctor.
      await http().post(`${api}/doctors/me/referral`).set(auth(d.token)).send({}).expect(201);

      const again = await http().post(`${api}/patients/me/consultations/${first.id}/consult-again`).set(auth(p.token)).expect(201);
      expect(again.body).toMatchObject({
        status: 'NOT_ACTIVATED',
        consultationId: null,
        consultAgainOf: first.id,
        person: { type: 'FAMILY_MEMBER', familyMemberId: member.id },
        reused: false,
      });
      expect(again.body.id).not.toBe(first.id);

      const after = await prisma.consultation.findUniqueOrThrow({ where: { id: first.id } });
      expect(after).toEqual(before);
      const created = await prisma.consultation.findUniqueOrThrow({ where: { id: again.body.id } });
      expect(created).toMatchObject({ doctorId: d.id, patientId: p.id, familyMemberId: member.id });

      // Paused doctor → no Consult Again either.
      await prisma.doctor.update({ where: { id: d.id }, data: { serviceStatus: 'BUFFER' } });
      await http().post(`${api}/patients/me/consultations/${first.id}/consult-again`).set(auth(p.token)).expect(409);
    });
  });

  // ======================================================================================================
  describe('role isolation', () => {
    it('patients, doctors and staff stay in their own areas', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.code);
      await http().get(`${api}/patients/me`).expect(401);
      await http().get(`${api}/patients/me`).set(auth(d.token)).expect(403);
      await http().get(`${api}/patients/me/consultations`).set(auth(d.token)).expect(403);
      await http().get(`${api}/admin/doctors`).set(auth(p.token)).expect(403);
      await http().get(`${api}/auth/doctor/me`).set(auth(p.token)).expect(403);
      await http().get(`${api}/doctors/me/photo`).set(auth(p.token)).expect(403);
    });
  });
});
