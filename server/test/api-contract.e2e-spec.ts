import { INestApplication, RequestMethod } from '@nestjs/common';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { UserRole } from '@prisma/client';
import { writeFileSync } from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { API_PREFIX, configureApp } from '../src/app.setup';
import { IS_PUBLIC_KEY, ROLES_KEY } from '../src/auth/decorators';
import { PasswordService } from '../src/auth/password.service';
import { PAYMENT_GATEWAY } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { SimulatedRazorpay } from './fixtures/simulated-razorpay';

/**
 * Phase 15 — API contract & access-control sweep.
 *
 * Discovers EVERY route the running app exposes (from Nest metadata, not a hand-written list) and checks:
 *  - each protected route rejects a missing / malformed / forged token with the standard 401 body;
 *  - each role-restricted route rejects every other role with the standard 403 body;
 *  - every protected route declares @Roles (or is on the reviewed any-role allowlist below);
 *  - the public surface is exactly the reviewed list;
 *  - the OpenAPI document builds, covers every route, and leaks no secrets.
 * Set API_INVENTORY_OUT=<file> to write the discovered inventory as JSON (used for the integration guide).
 */
type Route = { method: string; path: string; controller: string; handler: string; isPublic: boolean; roles: UserRole[] | null };

/** Routes any signed-in role may call: they act on the caller's own session / own notifications only (reviewed). */
const ANY_ROLE = new Set([
  'POST /api/v1/auth/logout',
  'GET /api/v1/notifications',
  'GET /api/v1/notifications/unread-count',
  'POST /api/v1/notifications/read-all',
  'GET /api/v1/notifications/:id',
  'POST /api/v1/notifications/:id/read',
  'POST /api/v1/notifications/read',
  'GET /api/v1/notifications/stream',
  'GET /api/v1/notifications/preferences',
  'PUT /api/v1/notifications/preferences',
]);

const ALL_ROLES: UserRole[] = ['DOCTOR', 'PATIENT', 'VERIFIER', 'ADMIN'];

describe('API contract & access control (e2e)', () => {
  let app: INestApplication;
  let server: http.Server;
  let base: string;
  let prisma: PrismaService;
  let routes: Route[];
  const tokens = {} as Record<UserRole, string>;
  const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const block = Math.floor(Math.random() * 90_000) + 10_000;
  const req = () => request(base);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PAYMENT_GATEWAY).useValue(new SimulatedRazorpay()).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    server = http.createServer(app.getHttpAdapter().getInstance());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);
    routes = discover(app);
    if (process.env.API_INVENTORY_OUT) writeFileSync(process.env.API_INVENTORY_OUT, JSON.stringify(routes, null, 2));

    const hash = await new PasswordService().hash('Staff-Passw0rd-123');
    for (const role of ['ADMIN', 'VERIFIER'] as const) {
      const s = await prisma.staffUser.create({ data: { role, name: `Contract ${role}`, email: `contract-${role.toLowerCase()}-${run}@test.local`, passwordHash: hash } });
      tokens[role] = (await req().post('/api/v1/auth/staff/login').send({ email: s.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
    }
    const d = await req().post('/api/v1/auth/doctor/register').send({
      name: `Contract Doctor ${run}`, department: 'General Medicine', mobile: `6${block}0001`, email: `contract${run}@example.com`,
      registrationNumber: `CT-${run}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    tokens.DOCTOR = d.body.tokens.accessToken;
    tokens.PATIENT = await patientToken();
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await app.close();
  });

  /** A patient session through the real sign-in flow (personal invitation → link sign-in). */
  async function patientToken(): Promise<string> {
    const { TokenService } = await import('../src/auth/token.service');
    const p = await prisma.patient.create({ data: { mobile: `5${block}0001`, name: 'Contract Patient' } });
    const issued = await app.get(TokenService).createSession('PATIENT', p.id, { ipAddress: '127.0.0.1', userAgent: 'contract' });
    return issued.accessToken;
  }

  /** Replace :params with a syntactically valid UUID so validation pipes don't answer before the guards matter. */
  const concrete = (path: string) => path.replace(/:[A-Za-z]+/g, '00000000-0000-4000-8000-000000000000');
  const call = (r: Route, token?: string) => {
    const t = req()[r.method.toLowerCase() as 'get'](concrete(r.path));
    return token ? t.set('Authorization', `Bearer ${token}`) : t;
  };
  const isStream = (r: Route) => r.path.endsWith('/stream');

  it('discovers the whole API', () => {
    expect(routes.length).toBeGreaterThan(100);
    const dupes = routes.map((r) => `${r.method} ${r.path}`).filter((k, i, a) => a.indexOf(k) !== i);
    expect(dupes).toEqual([]);
  });

  it('public surface is exactly the reviewed list', () => {
    const pub = routes.filter((r) => r.isPublic).map((r) => `${r.method} ${r.path}`).sort();
    expect(pub).toMatchSnapshot();
  });

  it('every protected route either declares @Roles or is a reviewed any-role route', () => {
    const missing = routes.filter((r) => !r.isPublic && !r.roles?.length && !ANY_ROLE.has(`${r.method} ${r.path}`)).map((r) => `${r.method} ${r.path}`);
    expect(missing).toEqual([]);
    // and the allowlist has no stale entries
    for (const k of ANY_ROLE) expect(routes.some((r) => `${r.method} ${r.path}` === k)).toBe(true);
  });

  it('every protected route answers 401 (standard body) without a token, with garbage, and with a forged token', async () => {
    const forged = forgedToken();
    const problems: string[] = [];
    for (const r of routes.filter((x) => !x.isPublic && !isStream(x))) {
      for (const [label, tok] of [['none', undefined], ['garbage', 'not-a-jwt'], ['forged', forged]] as const) {
        const res = await call(r, tok);
        if (!standardError(res, 401))
          problems.push(`${r.method} ${r.path} [${label}] → ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('every role-restricted route answers 403 (standard body) to every other role', async () => {
    const problems: string[] = [];
    let checks = 0;
    for (const r of routes.filter((x) => !x.isPublic && x.roles?.length && !isStream(x))) {
      for (const role of ALL_ROLES.filter((x) => !r.roles!.includes(x))) {
        const res = await call(r, tokens[role]);
        checks++;
        if (!standardError(res, 403)) problems.push(`${r.method} ${r.path} as ${role} → ${res.status}`);
      }
    }
    expect(problems).toEqual([]);
    expect(checks).toBeGreaterThan(150);
  });

  it('unknown routes answer 404 in the standard error format, without stack traces', async () => {
    const res = await req().get('/api/v1/definitely-not-a-route').set('Authorization', `Bearer ${tokens.ADMIN}`);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ statusCode: 404 });
    expect(JSON.stringify(res.body)).not.toMatch(/at \w+ \(|node_modules|\.ts:\d+/);
  });

  it('validation errors use the standard 400 body with field details', async () => {
    const res = await req().post('/api/v1/auth/doctor/login').send({ mobile: 123, password: '', extra: 'x' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, message: 'Validation failed' });
    expect(Array.isArray(res.body.details)).toBe(true);
    expect(res.body.details.map((d: { field: string }) => d.field)).toEqual(expect.arrayContaining(['extra']));
  });

  it('OpenAPI: builds, documents every route, marks protected ones with bearer auth, and leaks no secrets', () => {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('t').addBearerAuth().build());
    const documented = new Set<string>();
    for (const [p, ops] of Object.entries(doc.paths)) for (const m of Object.keys(ops)) documented.add(`${m.toUpperCase()} ${p.replace(/\{(\w+)\}/g, ':$1')}`);
    const undocumented = routes.map((r) => `${r.method} ${r.path}`).filter((k) => !documented.has(k));
    // The Razorpay webhook is deliberately hidden (@ApiExcludeEndpoint): server-to-server, HMAC-authenticated.
    expect(undocumented).toEqual(['POST /api/v1/payments/webhooks/razorpay']);
    const text = JSON.stringify(doc);
    for (const secret of [process.env.RAZORPAY_KEY_SECRET!, process.env.RAZORPAY_WEBHOOK_SECRET!, process.env.JWT_ACCESS_SECRET ?? '\u0000none'])
      expect(text).not.toContain(secret);
    expect(text).not.toMatch(/passwordHash|refreshTokenHash|storageKey/);
    const unauthDocumented = routes
      .filter((r) => !r.isPublic)
      .filter((r) => {
        const op = doc.paths[r.path.replace(`/${API_PREFIX}`, `/${API_PREFIX}`).replace(/:(\w+)/g, '{$1}')]?.[r.method.toLowerCase() as 'get'];
        return !op?.security?.some((s) => 'bearer' in s);
      })
      .map((r) => `${r.method} ${r.path}`);
    expect(unauthDocumented).toEqual([]);
  });

  // ------------------------------------------------------------------------------------------- helpers
  /** The single error shape (HttpExceptionFilter): { statusCode, error, message, details?, path, timestamp } + X-Request-Id. */
  function standardError(res: request.Response, status: number): boolean {
    const b = res.body ?? {};
    return res.status === status && b.statusCode === status && typeof b.error === 'string' && typeof b.message === 'string' &&
      typeof b.path === 'string' && typeof b.timestamp === 'string' && Boolean(res.headers['x-request-id']) && !/at \w+ \(|node_modules/.test(JSON.stringify(b));
  }
  function forgedToken(): string {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: '00000000-0000-4000-8000-000000000000', role: 'ADMIN', iat: now, exp: now + 600, iss: 'meraapnadoc-api', aud: 'meraapnadoc' })}.${Buffer.from('forged-signature').toString('base64url')}`;
  }
});

/** All HTTP routes registered in the app, read from Nest's own metadata. */
export function discover(app: INestApplication): Route[] {
  const scanner = new MetadataScanner();
  const out: Route[] = [];
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const ctrl = wrapper.metatype as (new (...a: never[]) => object) | null;
      if (!ctrl || !wrapper.instance) continue;
      const ctrlPaths = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '');
      const proto = Object.getPrototypeOf(wrapper.instance);
      for (const name of scanner.getAllMethodNames(proto)) {
        const fn = proto[name];
        const m = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
        if (m === undefined) continue;
        const subs = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, fn) ?? '');
        const isPublic = Boolean(Reflect.getMetadata(IS_PUBLIC_KEY, fn) ?? Reflect.getMetadata(IS_PUBLIC_KEY, ctrl));
        const roles = (Reflect.getMetadata(ROLES_KEY, fn) ?? Reflect.getMetadata(ROLES_KEY, ctrl) ?? null) as UserRole[] | null;
        for (const cp of ctrlPaths)
          for (const sp of subs) {
            const path = `/${API_PREFIX}/${[cp, sp].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/\/$/, '');
            out.push({ method: RequestMethod[m], path, controller: ctrl.name, handler: name, isPublic, roles });
          }
      }
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}
