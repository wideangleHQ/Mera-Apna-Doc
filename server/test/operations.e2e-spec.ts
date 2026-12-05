import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { createAppLogger } from '../src/common/app-logger';
import { LifecycleService } from '../src/health/lifecycle.service';
import { PAYMENT_GATEWAY } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { SimulatedRazorpay } from './fixtures/simulated-razorpay';

/** Phase 16 — operational behaviour: liveness vs readiness, draining on shutdown, structured logs. */
describe('Operations (e2e)', () => {
  let app: INestApplication;
  let server: http.Server;
  let base: string;
  const req = () => request(base);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PAYMENT_GATEWAY).useValue(new SimulatedRazorpay()).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    server = http.createServer(app.getHttpAdapter().getInstance());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await app.close();
  });

  it('liveness and readiness are public, unthrottled and healthy', async () => {
    expect((await req().get('/api/v1/health/live').expect(200)).body).toMatchObject({ status: 'ok', uptimeSeconds: expect.any(Number) });
    expect((await req().get('/api/v1/health/ready').expect(200)).body).toEqual({ status: 'ready', database: 'up' });
    await req().get('/api/v1/health').expect(200, { status: 'ok', database: 'up' }); // compatibility
  });

  it('database outage: readiness 503 DATABASE_UNAVAILABLE, liveness stays 200 (no restart storm)', async () => {
    const prisma = app.get(PrismaService);
    const spy = jest.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('connection refused'));
    try {
      const ready = await req().get('/api/v1/health/ready').expect(503);
      expect(ready.body).toMatchObject({ statusCode: 503, code: 'DATABASE_UNAVAILABLE' });
      expect(JSON.stringify(ready.body)).not.toContain('connection refused');
      await req().get('/api/v1/health/live').expect(200);
    } finally {
      spy.mockRestore();
    }
  });

  it('a hung database makes readiness fail within ~2 s instead of hanging the probe', async () => {
    const prisma = app.get(PrismaService);
    const spy = jest.spyOn(prisma, '$queryRaw').mockImplementation(() => new Promise(() => undefined) as never);
    try {
      const t0 = Date.now();
      await req().get('/api/v1/health/ready').expect(503);
      expect(Date.now() - t0).toBeLessThan(4000);
    } finally {
      spy.mockRestore();
    }
  });

  it('shutdown: readiness turns 503 DRAINING while liveness and normal requests keep working', async () => {
    const lifecycle = app.get(LifecycleService);
    await lifecycle.beforeApplicationShutdown('SIGTERM'); // SHUTDOWN_DRAIN_SECONDS defaults to 0 in tests
    expect(lifecycle.draining).toBe(true);
    expect((await req().get('/api/v1/health/ready').expect(503)).body).toMatchObject({ code: 'DRAINING' });
    await req().get('/api/v1/health/live').expect(200);
    await req().post('/api/v1/auth/doctor/login').send({ mobile: '9999900000', password: 'x' }).expect((r) => expect(r.status).not.toBe(503));
  });

  it('LOG_FORMAT=json writes one JSON object per line, with level and context', () => {
    const before = { f: process.env.LOG_FORMAT, l: process.env.LOG_LEVEL };
    process.env.LOG_FORMAT = 'json';
    process.env.LOG_LEVEL = 'warn';
    const out: string[] = [];
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => (out.push(String(chunk)), true));
    const errSpy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => (out.push(String(chunk)), true));
    try {
      const logger = createAppLogger();
      logger.log('below the level', 'Ops');
      logger.warn('disk 80%', 'Ops');
      logger.error('boom', undefined, 'Ops');
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
      process.env.LOG_FORMAT = before.f;
      process.env.LOG_LEVEL = before.l;
      if (before.f === undefined) delete process.env.LOG_FORMAT;
      if (before.l === undefined) delete process.env.LOG_LEVEL;
    }
    const lines = out.join('').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.message)).toEqual(['disk 80%', 'boom']);
    expect(lines[0]).toMatchObject({ level: 'warn', context: 'Ops', pid: expect.any(Number) });
    expect(lines[1]).toMatchObject({ level: 'error', context: 'Ops' });
  });
});
