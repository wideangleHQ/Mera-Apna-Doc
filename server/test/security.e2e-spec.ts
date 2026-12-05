// Rate limiting is OFF in every other suite (test-env.ts). This suite turns it back on to prove it works.
process.env.RATE_LIMIT_ENABLED = 'true';
process.env.CORS_ORIGINS = 'https://app.meraapnadoc.test';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PasswordService } from '../src/auth/password.service';
import { PAYMENT_GATEWAY } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { SimulatedRazorpay } from './fixtures/simulated-razorpay';

/**
 * Phase 15 — cross-cutting security checks (OWASP-aligned) that no single feature suite owns:
 * rate limiting, session revocation, security headers, CORS, mass assignment, injection-shaped input, body limits,
 * error-leak checks, and notification isolation (the only routes open to every role).
 */
describe('Security (e2e)', () => {
  let app: INestApplication;
  let server: http.Server;
  let base: string;
  let prisma: PrismaService;
  const api = '/api/v1';
  const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const block = Math.floor(Math.random() * 90_000) + 10_000;
  let n = 0;
  const req = () => request(base);
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let ownerToken: string;
  const staffEmail = `sec-owner-${run}@test.local`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PAYMENT_GATEWAY).useValue(new SimulatedRazorpay()).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    server = http.createServer(app.getHttpAdapter().getInstance());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);
    const hash = await new PasswordService().hash('Staff-Passw0rd-123');
    await prisma.staffUser.create({ data: { role: 'OWNER', name: 'Sec Owner', email: staffEmail, passwordHash: hash } });
    ownerToken = (await req().post(`${api}/auth/staff/login`).send({ email: staffEmail, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await app.close();
  });

  /** A doctor + session created directly (registration itself is limited to 5/min and has its own suite). */
  const doctorSession = async () => {
    const { TokenService } = await import('../src/auth/token.service');
    const d = await prisma.doctor.create({ data: {
      name: `Sec Doctor ${run}`, department: 'General Medicine', mobile: `6${block}${String(++n).padStart(4, '0')}`, email: `secd${run}${n}@example.com`,
      registrationNumber: `SECD-${run}-${n}`, registrationAuthority: 'Test Council', passwordHash: 'not-used', trialStartedAt: new Date(), trialEndsAt: new Date(Date.now() + 30 * 86_400_000), onboardingDueAt: new Date(Date.now() + 60 * 86_400_000),
    } as never });
    const t = await app.get(TokenService).createSession('DOCTOR', d.id, { ipAddress: '127.0.0.1', userAgent: 'sec' });
    return { body: { doctor: { id: d.id }, tokens: t } };
  };
  const newDoctor = async (extra: object = {}) =>
    req().post(`${api}/auth/doctor/register`).send({
      name: `Sec Doctor ${run}`, department: 'General Medicine', mobile: `6${block}${String(++n).padStart(4, '0')}`, email: `sec${run}${n}@example.com`,
      registrationNumber: `SEC-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1', ...extra,
    });

  // ------------------------------------------------------------------------------------------- sessions
  it('logout revokes the access token immediately (not only at expiry), and the refresh token with it', async () => {
    const { accessToken, refreshToken } = (await doctorSession()).body.tokens;
    await req().get(`${api}/auth/doctor/me`).set(auth(accessToken)).expect(200);
    await req().post(`${api}/auth/logout`).set(auth(accessToken)).expect((r) => expect([200, 204]).toContain(r.status));
    await req().get(`${api}/auth/doctor/me`).set(auth(accessToken)).expect(401);
    await req().post(`${api}/auth/refresh`).send({ refreshToken }).expect(401);
  });

  it('a token signed with a different secret, or with alg "none", is refused', async () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const claims = { sub: '00000000-0000-4000-8000-000000000000', role: 'OWNER', iat: now, exp: now + 600, iss: 'meraapnadoc-api', aud: 'meraapnadoc' };
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`;
    const { createHmac } = await import('node:crypto');
    const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}`;
    const wrongKey = `${head}.${createHmac('sha256', 'x'.repeat(40)).update(head).digest('base64url')}`;
    for (const t of [none, wrongKey]) await req().get(`${api}/admin/jobs`).set(auth(t)).expect(401);
  });

  // ------------------------------------------------------------------------------------------- transport / headers
  it('sends security headers and hides the framework', async () => {
    const res = await req().get(`${api}/health`);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('CORS: only the configured origin is allowed', async () => {
    const ok = await req().options(`${api}/auth/doctor/login`).set('Origin', 'https://app.meraapnadoc.test').set('Access-Control-Request-Method', 'POST');
    expect(ok.headers['access-control-allow-origin']).toBe('https://app.meraapnadoc.test');
    const evil = await req().options(`${api}/auth/doctor/login`).set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('a spoofed X-Request-Id cannot inject into logs or headers', async () => {
    // (CR/LF cannot even be sent — Node refuses them client-side; these are the sendable hostile shapes.)
    for (const bad of ['<script>alert(1)</script>', 'x'.repeat(500), 'a b c d e f g h', 'abc']) {
      const res = await req().get(`${api}/health`).set('X-Request-Id', bad);
      expect(res.headers['x-request-id']).not.toBe(bad);
      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    }
    const good = await req().get(`${api}/health`).set('X-Request-Id', 'frontend-trace-123');
    expect(good.headers['x-request-id']).toBe('frontend-trace-123');
  });

  // ------------------------------------------------------------------------------------------- input
  it('mass assignment: a client cannot set server-owned fields (NMC status, trial, role)', async () => {
    for (const extra of [{ nmcStatus: 'VERIFIED' }, { trialEndsAt: '2099-01-01T00:00:00Z' }, { role: 'OWNER' }, { id: '00000000-0000-4000-8000-000000000000' }]) {
      const res = await newDoctor(extra);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Validation failed');
    }
  });

  it('injection-shaped input is rejected or treated as data — never a 500', async () => {
    const probes = ["' OR 1=1--", '"; DROP TABLE doctors; --', '../../etc/passwd', '%00', '{"$ne":null}'];
    for (const p of probes) {
      const enc = encodeURIComponent(p);
      for (const path of [`/admin/jobs?status=${enc}`, `/admin/jobs?type=${enc}`, `/admin/audit-logs?action=${enc}`, `/admin/doctors?search=${enc}`, `/admin/monthly-reports?period=${enc}`, `/admin/jobs/${enc}`]) {
        const res = await req().get(`${api}${path}`).set(auth(ownerToken));
        expect({ path, status: res.status }).toEqual({ path, status: expect.any(Number) });
        expect(res.status).toBeLessThan(500);
      }
      const login = await req().post(`${api}/auth/staff/login`).send({ email: p, password: p });
      expect(login.status).toBeLessThan(500);
    }
    expect(await prisma.doctor.count()).toBeGreaterThan(0); // the table is still there
  });

  it('oversized JSON bodies are refused (413), not parsed', async () => {
    const res = await req().post(`${api}/auth/doctor/register`).set('Content-Type', 'application/json').send(JSON.stringify({ name: 'x'.repeat(2 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({ statusCode: 413, code: 'BODY_TOO_LARGE' });
  });

  it('malformed JSON is a 400 with the standard body, not a 500', async () => {
    const res = await req().post(`${api}/auth/staff/login`).set('Content-Type', 'application/json').send('{"email": "a@b.c", ');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'MALFORMED_BODY', message: 'The request body could not be read.' });
    expect(JSON.stringify(res.body)).not.toMatch(/Unexpected|position|JSON\.parse/);
  });

  it('page sizes are bounded', async () => {
    const res = await req().get(`${api}/admin/jobs?pageSize=100000`).set(auth(ownerToken));
    expect(res.status).toBe(400);
  });

  it('500s are generic: no stack, SQL or file paths reach the client', async () => {
    const res = await req().get(`${api}/admin/jobs/not-a-uuid`).set(auth(ownerToken));
    expect(res.status).toBeLessThan(500);
    expect(JSON.stringify(res.body)).not.toMatch(/prisma|SELECT |node_modules|\.ts:\d+|at \w+ \(/i);
  });

  // ------------------------------------------------------------------------------------------- notifications (any-role routes)
  it('notifications are isolated per recipient: another user’s notification is 404, never readable or markable', async () => {
    const a = await doctorSession();
    const b = await doctorSession();
    const note = await prisma.notification.create({ data: { recipientRole: 'DOCTOR', recipientId: b.body.doctor.id, type: 'MONTHLY_ZIP_READY', title: 'private', body: 'private body' } });
    await req().get(`${api}/notifications/${note.id}`).set(auth(a.body.tokens.accessToken)).expect(404);
    await req().post(`${api}/notifications/${note.id}/read`).set(auth(a.body.tokens.accessToken)).expect(404);
    await req().get(`${api}/notifications/${note.id}`).set(auth(ownerToken)).expect(404); // not even the owner, via this route
    const list = await req().get(`${api}/notifications`).set(auth(a.body.tokens.accessToken)).expect(200);
    expect(JSON.stringify(list.body)).not.toContain('private body');
    await req().post(`${api}/notifications/read`).set(auth(a.body.tokens.accessToken)).send({ ids: [note.id] }).expect((r) => expect(r.status).toBeLessThan(300));
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: note.id } })).readAt).toBeNull();
    await req().get(`${api}/notifications/${note.id}`).set(auth(b.body.tokens.accessToken)).expect(200);
  });

  it('responses never carry password hashes, refresh-token hashes or storage keys', async () => {
    const d = await doctorSession();
    const me = await req().get(`${api}/auth/doctor/me`).set(auth(d.body.tokens.accessToken)).expect(200);
    const staff = await req().get(`${api}/auth/staff/me`).set(auth(ownerToken)).expect(200);
    const admin = await req().get(`${api}/admin/doctors/${d.body.doctor.id}`).set(auth(ownerToken)).expect(200);
    for (const body of [d.body, me.body, staff.body, admin.body]) expect(JSON.stringify(body)).not.toMatch(/passwordHash|refreshTokenHash|storageKey|\$argon2/);
  });
  // Last: these exhaust the per-route buckets.
  // ------------------------------------------------------------------------------------------- rate limiting
  describe('rate limiting', () => {
    it('doctor login: the 11th attempt in a minute is refused with the standard 429 body', async () => {
      const codes: number[] = [];
      for (let i = 0; i < 10; i++) codes.push((await req().post(`${api}/auth/doctor/login`).send({ mobile: '+919999900000', password: 'wrong-Passw0rd' })).status);
      expect(codes.every((c) => c !== 429)).toBe(true);
      const blocked = await req().post(`${api}/auth/doctor/login`).send({ mobile: '+919999900000', password: 'wrong-Passw0rd' });
      expect(blocked.status).toBe(429);
      expect(blocked.body).toMatchObject({ statusCode: 429, message: expect.stringMatching(/Too many requests/) });
    });

    it('doctor registration: limited to 5 a minute', async () => {
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await req().post(`${api}/auth/doctor/register`).send({})).status);
      expect(codes[5]).toBe(429);
    });

    it('staff login: limited to 10 a minute', async () => {
      const codes: number[] = [];
      for (let i = 0; i < 11; i++) codes.push((await req().post(`${api}/auth/staff/login`).send({ email: `nobody-${run}@test.local`, password: 'wrong-Passw0rd' })).status);
      // (earlier tests in this file already used part of this minute's allowance)
      expect(codes[0]).toBe(401);
      expect(codes[10]).toBe(429);
    });

    it('patient invitation sign-in (passcode guessing): limited to 10 a minute', async () => {
      const codes: number[] = [];
      for (let i = 0; i < 11; i++) codes.push((await req().post(`${api}/auth/patient/login`).send({ invitationCode: 'ABCDEFGH', passcode: 'abc1234', mobile: '+919999900001' })).status);
      expect(codes[10]).toBe(429);
    });

    it('the payment webhook is never throttled (Razorpay retries), and unsigned calls are refused before any work', async () => {
      const codes: number[] = [];
      for (let i = 0; i < 25; i++) codes.push((await req().post(`${api}/payments/webhooks/razorpay`).set('Content-Type', 'application/json').send('{"event":"payment.captured"}')).status);
      expect(codes.includes(429)).toBe(false);
      expect(new Set(codes).size).toBe(1);
      expect(codes[0]).toBeGreaterThanOrEqual(400);
      expect(codes[0]).toBeLessThan(500);
    });
  });

});
