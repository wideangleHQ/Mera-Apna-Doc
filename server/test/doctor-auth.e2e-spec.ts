import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as argon2 from '@node-rs/argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';

const api = '/api/v1';
const DAY_MS = 24 * 60 * 60 * 1000;

// Unique valid Indian mobile per test *and per run*, so tests never depend on each other
// and the test database never needs wiping. 6xxxxxxxxx + random run block + counter.
const runBlock = Math.floor(Math.random() * 90_000) + 10_000; // 5 digits
let mobileCounter = 0;
const nextMobile = () => `6${runBlock}${String(++mobileCounter).padStart(4, '0')}`;

const validRegistration = (overrides: Record<string, unknown> = {}) => ({
  name: 'Asha Verma',
  department: 'General Medicine',
  mobile: nextMobile(),
  email: 'asha.verma@example.com',
  registrationNumber: 'MMC/2015/12345',
  registrationAuthority: 'Maharashtra Medical Council',
  password: 'Str0ngPass1',
  confirmPassword: 'Str0ngPass1',
  ...overrides,
});

describe('Doctor authentication (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  const register = (body: Record<string, unknown>) => http().post(`${api}/auth/doctor/register`).send(body);
  const login = (mobile: string, password = 'Str0ngPass1') =>
    http().post(`${api}/auth/doctor/login`).send({ mobile, password });
  const me = (accessToken: string) => http().get(`${api}/auth/doctor/me`).set('Authorization', `Bearer ${accessToken}`);
  const refresh = (refreshToken: string) => http().post(`${api}/auth/refresh`).send({ refreshToken });

  describe('POST /auth/doctor/register', () => {
    it('creates the doctor, starts the trial, signs them in (REG-01, REG-05, SUB-01)', async () => {
      const mobile = nextMobile();
      const body = validRegistration({
        name: 'Dr. Asha Verma', // prefix typed by mistake is removed
        mobile: `+91 ${mobile.slice(0, 5)} ${mobile.slice(5)}`, // formatted input is normalised
        email: '  Asha.Verma@Example.COM ',
        bankDetails: { accountHolderName: 'Asha Verma', accountNumber: '1234 5678 9012', ifsc: 'hdfc0001234' },
      });
      const res = await register(body).expect(201);

      const { doctor, tokens } = res.body;
      expect(doctor).toMatchObject({
        name: 'Asha Verma',
        displayName: 'Dr. Asha Verma',
        mobile: `+91${mobile}`,
        email: 'asha.verma@example.com',
        nmcStatus: 'PENDING',
        nmcRejectionReason: null,
        bankDetailsProvided: true,
        bankDetails: { accountHolderName: 'Asha Verma', accountNumberLast4: '9012', ifsc: 'HDFC0001234', bankName: null, upiId: null },
        pendingProfileItems: ['signature', 'photo'],
      });
      expect(doctor).not.toHaveProperty('passwordHash');
      const trialMs = Date.parse(doctor.trialEndsAt) - Date.parse(doctor.trialStartedAt);
      expect(trialMs).toBe(30 * DAY_MS);
      expect(tokens).toMatchObject({ tokenType: 'Bearer', accessTokenExpiresIn: 900 });
      expect(typeof tokens.accessToken).toBe('string');
      expect(typeof tokens.refreshToken).toBe('string');

      // Usable immediately — no admin approval.
      await me(tokens.accessToken).expect(200);

      // Stored safely.
      const row = await prisma.doctor.findUniqueOrThrow({ where: { id: doctor.id }, include: { bankDetails: true } });
      expect(row.passwordHash).toMatch(/^\$argon2id\$v=19\$m=65536,t=4,p=1\$/);
      expect(row.bankDetails!.accountNumberEncrypted).not.toContain('123456789012');
      expect(row.bankDetails!.accountNumberEncrypted.startsWith('v1:')).toBe(true);

      // Audited (NFR-07).
      const audit = await prisma.auditLog.findFirst({ where: { action: 'DOCTOR_REGISTERED', targetId: doctor.id } });
      expect(audit).not.toBeNull();
    });

    it('accepts registration without bank details and flags them as pending (REG-04)', async () => {
      const res = await register(validRegistration()).expect(201);
      expect(res.body.doctor.bankDetailsProvided).toBe(false);
      expect(res.body.doctor.bankDetails).toBeNull();
      expect(res.body.doctor.pendingProfileItems).toEqual(['signature', 'photo', 'bankDetails']);
    });

    it('rejects a mobile number that is already registered, whatever its format', async () => {
      const mobile = nextMobile();
      await register(validRegistration({ mobile })).expect(201);
      const res = await register(validRegistration({ mobile: `+91-${mobile}` })).expect(409);
      expect(res.body.message).toBe('A doctor account with this mobile number already exists');
    });

    it.each(['registrationNumber', 'registrationAuthority'])('requires %s (REG-02)', async (field) => {
      const res = await register(validRegistration({ [field]: '' })).expect(400);
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain(field);
    });

    it('rejects mismatched password confirmation', async () => {
      const res = await register(validRegistration({ confirmPassword: 'Different1' })).expect(400);
      expect(res.body.details).toEqual([{ field: 'confirmPassword', errors: ['confirmPassword must match password'] }]);
    });

    it('rejects weak passwords, invalid mobiles, bad IFSC and unknown fields', async () => {
      const res = await register(
        validRegistration({
          password: 'password',
          confirmPassword: 'password',
          mobile: '12345',
          bankDetails: { accountHolderName: 'A', accountNumber: '12', ifsc: 'BAD' },
          isAdmin: true,
        }),
      ).expect(400);
      const fields = res.body.details.map((d: { field: string }) => d.field);
      expect(fields).toEqual(
        expect.arrayContaining(['password', 'mobile', 'bankDetails.accountNumber', 'bankDetails.ifsc', 'isAdmin']),
      );
      expect(res.body).toMatchObject({ statusCode: 400, error: 'Bad Request', message: 'Validation failed' });
    });
  });

  describe('POST /auth/doctor/login', () => {
    it('signs in with mobile number and password in any common format (REG-10)', async () => {
      const mobile = nextMobile();
      await register(validRegistration({ mobile })).expect(201);
      const res = await login(`0${mobile}`).expect(200);
      expect(res.body.doctor.mobile).toBe(`+91${mobile}`);
      await me(res.body.tokens.accessToken).expect(200);
    });

    it('upgrades a password hashed with older, weaker settings on the next successful login', async () => {
      const mobile = nextMobile();
      const { body } = await register(validRegistration({ mobile })).expect(201);
      const weak = await argon2.hash('Str0ngPass1', {
        algorithm: argon2.Algorithm.Argon2id,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
      });
      await prisma.doctor.update({ where: { id: body.doctor.id }, data: { passwordHash: weak } });

      await login(mobile, 'WrongPass1').expect(401); // a failed login never touches the hash
      expect((await prisma.doctor.findUniqueOrThrow({ where: { id: body.doctor.id } })).passwordHash).toBe(weak);

      await login(mobile).expect(200);
      const upgraded = (await prisma.doctor.findUniqueOrThrow({ where: { id: body.doctor.id } })).passwordHash;
      expect(upgraded).toMatch(/^\$argon2id\$v=19\$m=65536,t=4,p=1\$/);
      await login(mobile).expect(200); // still the same password
    });

    it('gives the same answer for a wrong password and an unknown number', async () => {
      const mobile = nextMobile();
      await register(validRegistration({ mobile })).expect(201);
      const wrongPassword = await login(mobile, 'WrongPass1').expect(401);
      const unknownNumber = await login(nextMobile()).expect(401);
      expect(wrongPassword.body.message).toBe('Invalid mobile number or password');
      expect(unknownNumber.body.message).toBe(wrongPassword.body.message);

      const failures = await prisma.auditLog.count({ where: { action: 'DOCTOR_LOGIN_FAILED' } });
      expect(failures).toBeGreaterThanOrEqual(2);
    });

    it('refuses a deleted doctor and cuts off their existing sessions (REG-08)', async () => {
      const mobile = nextMobile();
      const { body } = await register(validRegistration({ mobile })).expect(201);
      await prisma.doctor.update({ where: { id: body.doctor.id }, data: { deletedAt: new Date() } });

      await login(mobile).expect(401);
      await refresh(body.tokens.refreshToken).expect(401);
    });
  });

  describe('GET /auth/doctor/me', () => {
    it('requires a valid access token', async () => {
      await http().get(`${api}/auth/doctor/me`).expect(401);
      await me('not-a-jwt').expect(401);
      await http().get(`${api}/auth/doctor/me`).set('Authorization', 'Basic abc').expect(401);
    });
  });

  describe('POST /auth/refresh', () => {
    it('rotates the refresh token and detects reuse of an old one', async () => {
      const { body } = await register(validRegistration()).expect(201);
      const first = body.tokens;

      const second = (await refresh(first.refreshToken).expect(200)).body;
      expect(second.refreshToken).not.toBe(first.refreshToken);
      await me(second.accessToken).expect(200);

      // Replaying the rotated token = likely theft → whole login family is revoked.
      await refresh(first.refreshToken).expect(401);
      await refresh(second.refreshToken).expect(401);
      await me(second.accessToken).expect(401);

      const reuse = await prisma.auditLog.findFirst({
        where: { action: 'REFRESH_TOKEN_REUSE_DETECTED', actorId: body.doctor.id },
      });
      expect(reuse).not.toBeNull();
    });

    it('rejects unknown refresh tokens', async () => {
      await refresh('x'.repeat(64)).expect(401);
      await http().post(`${api}/auth/refresh`).send({}).expect(400);
    });
  });

  describe('POST /auth/logout', () => {
    it('ends only the current session, immediately', async () => {
      const mobile = nextMobile();
      const { body } = await register(validRegistration({ mobile })).expect(201);
      const other = (await login(mobile).expect(200)).body.tokens; // second device

      await http().post(`${api}/auth/logout`).set('Authorization', `Bearer ${body.tokens.accessToken}`).expect(204);

      await me(body.tokens.accessToken).expect(401);
      await refresh(body.tokens.refreshToken).expect(401);
      await me(other.accessToken).expect(200);
    });
  });

  describe('GET /health', () => {
    it('is public and checks the database', async () => {
      await http().get(`${api}/health`).expect(200, { status: 'ok', database: 'up' });
    });
  });
});
