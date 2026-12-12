import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuditService } from '../src/audit/audit.service';
import { PasswordService } from '../src/auth/password.service';
import { EmailOutboxService } from '../src/notifications/email/email-outbox.service';
import { EMAIL_TRANSPORT, EmailPermanentError, EmailTransientError, EmailTransport, OutgoingEmail } from '../src/notifications/email/email-transport';
import { NotificationsService, NotificationType } from '../src/notifications/notifications.service';
import { PrismaService } from '../src/prisma/prisma.service';

const api = '/api/v1';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
let n = 0;

/** Fake provider: addresses starting "flaky" fail once (transient), "bad" fail permanently; everything else succeeds. */
class FakeTransport implements EmailTransport {
  readonly name = 'fake';
  sent: OutgoingEmail[] = [];
  flakyFailures = new Map<string, number>();
  async send(e: OutgoingEmail) {
    await new Promise((r) => setTimeout(r, 20)); // widen the race window for the concurrency test
    if (e.to.startsWith('bad')) throw new EmailPermanentError('550 mailbox unavailable');
    if (e.to.startsWith('flaky') && (this.flakyFailures.get(e.idempotencyKey) ?? 0) < 1) {
      this.flakyFailures.set(e.idempotencyKey, 1);
      throw new EmailTransientError('421 try again later');
    }
    this.sent.push(e);
    return { messageId: `fake-${e.idempotencyKey}` };
  }
}

describe('Notifications & audit (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let notifications: NotificationsService;
  let outbox: EmailOutboxService;
  let audit: AuditService;
  const transport = new FakeTransport();
  const req = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let ownerToken: string;
  let ownerId: string;
  let verifierToken: string;

  const newDoctor = async (emailLocal = `doc-${run}-${n}`) => {
    const res = await req().post(`${api}/auth/doctor/register`).send({
      name: `Notify Doctor ${run}`, department: 'General Medicine', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: `${emailLocal}@example.com`,
      registrationNumber: `NA-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
    }).expect(201);
    return { token: res.body.tokens.accessToken as string, id: res.body.doctor.id as string };
  };
  const newPatient = async (doctorToken: string) => {
    const mobile = `7${block}${String(++n).padStart(4, '0')}`;
    const inv = (await req().post(`${api}/doctors/me/invitations`).set(auth(doctorToken)).send({ patientName: 'Notify Patient', mobile }).expect(201)).body;
    const login = await req().post(`${api}/auth/patient/login`).send({ invitationCode: inv.code, passcode: inv.passcode, mobile }).expect(200);
    return { token: login.body.tokens.accessToken as string, id: login.body.patient.id as string };
  };
  const notify = (role: 'DOCTOR' | 'PATIENT' | 'ADMIN', id: string, type: NotificationType, extra: object = {}) =>
    notifications.send([{ role, id }], { type, title: `T ${type}`, body: `B ${type}`, ...extra });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(EMAIL_TRANSPORT).useValue(transport).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    notifications = app.get(NotificationsService);
    outbox = app.get(EmailOutboxService);
    audit = app.get(AuditService);
    const hash = await new PasswordService().hash('Staff-Passw0rd-123');
    const owner = await prisma.staffUser.create({ data: { role: 'ADMIN', name: 'NA Owner', email: `na-owner-${run}@test.local`, passwordHash: hash } });
    const verifier = await prisma.staffUser.create({ data: { role: 'VERIFIER', name: 'NA Verifier', email: `na-verifier-${run}@test.local`, passwordHash: hash } });
    ownerId = owner.id;
    ownerToken = (await req().post(`${api}/auth/staff/login`).send({ email: owner.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
    verifierToken = (await req().post(`${api}/auth/staff/login`).send({ email: verifier.email, password: 'Staff-Passw0rd-123' }).expect(200)).body.tokens.accessToken;
  });
  afterAll(async () => app.close());

  // ============================================================================================== audit trail
  describe('audit trail', () => {
    it('stamps entries with the request id, IP and user agent; echoes X-Request-Id', async () => {
      const requestId = `test-${run}-reg`;
      const res = await req().post(`${api}/auth/doctor/register`).set('X-Request-Id', requestId).set('User-Agent', 'e2e-agent/1.0').send({
        name: `Audit Doctor ${run}`, department: 'General Medicine', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: 'ad@example.com',
        registrationNumber: `AUD-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
      }).expect(201);
      expect(res.headers['x-request-id']).toBe(requestId);
      const row = await prisma.auditLog.findFirstOrThrow({ where: { action: 'DOCTOR_REGISTERED', targetId: res.body.doctor.id } });
      expect(row).toMatchObject({ requestId, userAgent: 'e2e-agent/1.0', outcome: 'SUCCESS' });
      expect(row.ipAddress).toBeTruthy();
      // A malformed client id is replaced, never stored.
      const r2 = await req().get(`${api}/health`).set('X-Request-Id', 'bad id with spaces <script>');
      expect(r2.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('classifies failures and redacts secrets in metadata', async () => {
      await req().post(`${api}/auth/doctor/login`).send({ mobile: `9${block}0000`, password: 'Wrong-pass-1' });
      await audit.record({ action: 'PAYMENT_SIGNATURE_INVALID', targetType: 'Test', targetId: run, metadata: { password: 'p', nested: { refreshToken: 't' }, ok: 'yes' } });
      const row = await prisma.auditLog.findFirstOrThrow({ where: { targetType: 'Test', targetId: run } });
      expect(row.outcome).toBe('FAILURE');
      expect(row.metadata).toEqual({ password: '[REDACTED]', nested: { refreshToken: '[REDACTED]' }, ok: 'yes' });
    });

    it('is append-only in the database', async () => {
      const row = await prisma.auditLog.findFirstOrThrow({ orderBy: { id: 'desc' } });
      await expect(prisma.auditLog.update({ where: { id: row.id }, data: { action: 'X' } })).rejects.toThrow(/append-only/);
      await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRawUnsafe('DELETE FROM audit_logs WHERE id = $1', row.id)).rejects.toThrow(/append-only/);
    });

    it('records access denials (outcome DENIED) with who and which route', async () => {
      const d = await newDoctor();
      await req().get(`${api}/admin/audit-logs`).set(auth(d.token)).expect(403);
      const row = await prisma.auditLog.findFirstOrThrow({ where: { action: 'ACCESS_DENIED', actorId: d.id }, orderBy: { id: 'desc' } });
      expect(row).toMatchObject({ outcome: 'DENIED', actorRole: 'DOCTOR', targetType: 'Route' });
      expect(row.targetId).toContain('/admin/audit-logs');
    });
  });

  describe('owner audit API', () => {
    it('is owner-only', async () => {
      const d = await newDoctor();
      await req().get(`${api}/admin/audit-logs`).expect(401);
      await req().get(`${api}/admin/audit-logs`).set(auth(verifierToken)).expect(403);
      await req().get(`${api}/admin/audit-logs`).set(auth(d.token)).expect(403);
    });

    it('filters by request id / target / outcome, paginates by cursor, and audits the search', async () => {
      const requestId = `test-${run}-search`;
      const d = await req().post(`${api}/auth/doctor/register`).set('X-Request-Id', requestId).send({
        name: `Search Doctor ${run}`, department: 'General Medicine', mobile: `9${block}${String(++n).padStart(4, '0')}`, email: 'sd@example.com',
        registrationNumber: `SRCH-${run}-${n}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
      }).expect(201);
      const byRequest = (await req().get(`${api}/admin/audit-logs?requestId=${requestId}`).set(auth(ownerToken)).expect(200)).body;
      expect(byRequest.items.map((i: { action: string }) => i.action)).toContain('DOCTOR_REGISTERED');
      byRequest.items.forEach((i: { requestId: string }) => expect(i.requestId).toBe(requestId));

      const page1 = (await req().get(`${api}/admin/audit-logs?limit=2`).set(auth(ownerToken)).expect(200)).body;
      expect(page1.items).toHaveLength(2);
      expect(page1.nextCursor).toBe(page1.items[1].id);
      const page2 = (await req().get(`${api}/admin/audit-logs?limit=2&before=${page1.nextCursor}`).set(auth(ownerToken)).expect(200)).body;
      expect(BigInt(page2.items[0].id)).toBeLessThan(BigInt(page1.items[1].id));

      const target = (await req().get(`${api}/admin/audit-logs?targetType=Doctor&targetId=${d.body.doctor.id}&action=DOCTOR_REGISTERED`).set(auth(ownerToken)).expect(200)).body;
      expect(target.items).toHaveLength(1);
      expect(target.items[0]).toMatchObject({ actor: { role: 'DOCTOR', id: d.body.doctor.id }, target: { type: 'Doctor' } });
      const one = (await req().get(`${api}/admin/audit-logs/${target.items[0].id}`).set(auth(ownerToken)).expect(200)).body;
      expect(one.id).toBe(target.items[0].id);

      const denied = (await req().get(`${api}/admin/audit-logs?outcome=DENIED&limit=5`).set(auth(ownerToken)).expect(200)).body;
      denied.items.forEach((i: { outcome: string }) => expect(i.outcome).toBe('DENIED'));
      expect(await prisma.auditLog.count({ where: { action: 'AUDIT_LOG_VIEWED', actorId: ownerId } })).toBeGreaterThanOrEqual(5);
      expect((await req().get(`${api}/admin/audit-logs/actions`).set(auth(ownerToken)).expect(200)).body.actions).toContain('ACCESS_DENIED');
    });

    it('validates input and hides unknown ids', async () => {
      await req().get(`${api}/admin/audit-logs?limit=1000`).set(auth(ownerToken)).expect(400);
      await req().get(`${api}/admin/audit-logs?before=abc`).set(auth(ownerToken)).expect(400);
      await req().get(`${api}/admin/audit-logs?actorRole=GOD`).set(auth(ownerToken)).expect(400);
      await req().get(`${api}/admin/audit-logs?action=drop table`).set(auth(ownerToken)).expect(400);
      await req().get(`${api}/admin/audit-logs/99999999999999`).set(auth(ownerToken)).expect(404);
      await req().get(`${api}/admin/audit-logs/not-a-number`).set(auth(ownerToken)).expect(404);
    });
  });

  // ============================================================================================ notifications
  describe('notifications: generation and duplicates', () => {
    it('the same event creates one notification per recipient, even when racing', async () => {
      const d = await newDoctor();
      const dedupeKey = `test-event:${run}:${d.id}`;
      const results = await Promise.all([0, 1, 2, 3].map(() => notify('DOCTOR', d.id, NotificationType.CONSULTATION_ACTIVATED, { dedupeKey })));
      expect(results.flat()).toHaveLength(1);
      expect(await prisma.notification.count({ where: { recipientId: d.id, type: 'CONSULTATION_ACTIVATED' } })).toBe(1);
      const row = await prisma.notification.findFirstOrThrow({ where: { recipientId: d.id, type: 'CONSULTATION_ACTIVATED' } });
      expect(Math.abs(row.createdAt.getTime() - Date.now())).toBeLessThan(60_000); // stored in UTC like Prisma writes
    });

    it('refuses misrouted notifications (wrong audience or unknown type) outside production', async () => {
      const d = await newDoctor();
      await expect(notify('DOCTOR', d.id, NotificationType.PAYMENT_FAILED)).rejects.toThrow(/not in audience/);
      await expect(notify('DOCTOR', d.id, 'MADE_UP' as NotificationType)).rejects.toThrow(/unknown type/);
      expect(await prisma.notification.count({ where: { recipientId: d.id, type: { in: ['PAYMENT_FAILED', 'MADE_UP'] } } })).toBe(0);
    });
  });

  describe('notifications: history and read state', () => {
    it('filters by category / type / date, reads one, bulk-reads only my own, reads a category', async () => {
      const d = await newDoctor();
      const other = await newDoctor();
      const [a] = await notify('DOCTOR', d.id, NotificationType.CONSULTATION_ACTIVATED);
      const [b] = await notify('DOCTOR', d.id, NotificationType.SUBSCRIPTION_REMINDER);
      await notify('DOCTOR', d.id, NotificationType.SUBSCRIPTION_RESTORED);
      const [foreign] = await notify('DOCTOR', other.id, NotificationType.CONSULTATION_ACTIVATED);

      const billing = (await req().get(`${api}/notifications?category=BILLING`).set(auth(d.token)).expect(200)).body;
      expect(billing.total).toBe(2);
      billing.items.forEach((i: { category: string }) => expect(i.category).toBe('BILLING'));
      expect((await req().get(`${api}/notifications?type=CONSULTATION_ACTIVATED`).set(auth(d.token)).expect(200)).body.total).toBe(1);
      expect((await req().get(`${api}/notifications?type=CONSULTATION_ACTIVATED&category=BILLING`).set(auth(d.token)).expect(200)).body.total).toBe(0);
      expect((await req().get(`${api}/notifications?from=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`).set(auth(d.token)).expect(200)).body.total).toBe(0);

      const counts = (await req().get(`${api}/notifications/unread-count`).set(auth(d.token)).expect(200)).body;
      expect(counts.byCategory).toMatchObject({ CONSULTATION: 1, BILLING: 2 });

      expect((await req().get(`${api}/notifications/${a.id}`).set(auth(d.token)).expect(200)).body).toMatchObject({ id: a.id, category: 'CONSULTATION' });
      await req().get(`${api}/notifications/${foreign.id}`).set(auth(d.token)).expect(404); // never another user's

      const bulk = (await req().post(`${api}/notifications/read`).set(auth(d.token)).send({ ids: [a.id, foreign.id] }).expect(200)).body;
      expect(bulk.updated).toBe(1);
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: foreign.id } })).readAt).toBeNull();

      expect((await req().post(`${api}/notifications/read-all?category=BILLING`).set(auth(d.token)).expect(200)).body.updated).toBe(2);
      expect((await req().get(`${api}/notifications/unread-count`).set(auth(d.token)).expect(200)).body.unread).toBe(0);
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: b.id } })).readAt).not.toBeNull();

      await req().post(`${api}/notifications/read`).set(auth(d.token)).send({ ids: [] }).expect(400);
      await req().post(`${api}/notifications/read`).set(auth(d.token)).send({ ids: ['nope'] }).expect(400);
      await req().get(`${api}/notifications?category=GOSSIP`).set(auth(d.token)).expect(400);
    });

    it('marking read twice keeps the first read time', async () => {
      const d = await newDoctor();
      const [x] = await notify('DOCTOR', d.id, NotificationType.CONSULTATION_ACTIVATED);
      const first = (await req().post(`${api}/notifications/${x.id}/read`).set(auth(d.token)).expect(200)).body.readAt;
      await new Promise((r) => setTimeout(r, 20));
      const again = await Promise.all([0, 1].map(() => req().post(`${api}/notifications/${x.id}/read`).set(auth(d.token)).expect(200)));
      again.forEach((r) => expect(r.body.readAt).toBe(first));
    });
  });

  describe('notifications: preferences and live delivery', () => {
    it('lists only my types, validates changes, and audits them', async () => {
      const d = await newDoctor();
      const p = await newPatient(d.token);
      const mine = (await req().get(`${api}/notifications/preferences`).set(auth(d.token)).expect(200)).body;
      const types = mine.items.map((i: { type: string }) => i.type);
      expect(types).toContain('CONSULTATION_ACTIVATED');
      expect(types).not.toContain('PAYMENT_FAILED'); // patient-only
      expect(mine.items.find((i: { type: string }) => i.type === 'MONTHLY_ZIP_READY')).toMatchObject({ email: true, emailAvailable: true, emailChangeable: false });
      expect(mine.items.find((i: { type: string }) => i.type === 'CONSULTATION_ACTIVATED')).toMatchObject({ inApp: true, browserPush: true, email: false, emailAvailable: false });

      const bad = async (items: object[]) => req().put(`${api}/notifications/preferences`).set(auth(d.token)).send({ items }).expect(400);
      await bad([{ type: 'PAYMENT_FAILED', browserPush: false }]); // not mine
      await bad([{ type: 'CONSULTATION_ACTIVATED', email: true }]); // never emailed
      await bad([{ type: 'MONTHLY_ZIP_READY', email: false }]); // required email
      await bad([{ type: 'CONSULTATION_ACTIVATED', browserPush: false }, { type: 'CONSULTATION_ACTIVATED', browserPush: true }]);
      await bad([{ type: 'NOT_A_TYPE', browserPush: false }]);

      const ok = (await req().put(`${api}/notifications/preferences`).set(auth(d.token)).send({ items: [{ type: 'CONSULTATION_ACTIVATED', browserPush: false }] }).expect(200)).body;
      expect(ok.items.find((i: { type: string }) => i.type === 'CONSULTATION_ACTIVATED').browserPush).toBe(false);
      expect(await prisma.auditLog.count({ where: { action: 'NOTIFICATION_PREFERENCES_UPDATED', actorId: d.id } })).toBe(1);
      // Patients get their own set.
      const theirs = (await req().get(`${api}/notifications/preferences`).set(auth(p.token)).expect(200)).body;
      expect(theirs.items.map((i: { type: string }) => i.type)).toContain('PAYMENT_FAILED');
      expect(theirs.items.map((i: { type: string }) => i.type)).not.toContain('CONSULTATION_ACTIVATED');
    });

    it('a muted type is kept in the list but not pushed live; others are pushed and tracked', async () => {
      const d = await newDoctor();
      await req().put(`${api}/notifications/preferences`).set(auth(d.token)).send({ items: [{ type: 'SUBSCRIPTION_REMINDER', browserPush: false }] }).expect(200);
      const server = app.getHttpServer() as http.Server;
      if (!server.listening) await new Promise<void>((r) => server.listen(0, r));
      const { port } = server.address() as AddressInfo;

      let muted: { id: string } | undefined;
      let pushed: { id: string } | undefined;
      const payload = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no SSE event within 10s')), 10_000);
        const r = http.get({ host: '127.0.0.1', port, path: `${api}/notifications/stream`, headers: auth(d.token) }, (res) => {
          let buf = '';
          res.on('data', (chunk) => {
            buf += chunk.toString();
            if (buf.includes('event: notification') && buf.includes('\n\n')) {
              clearTimeout(timer);
              r.destroy();
              resolve(buf);
            }
          });
          setTimeout(async () => {
            try {
              [muted] = await notify('DOCTOR', d.id, NotificationType.SUBSCRIPTION_REMINDER);
              await new Promise((x) => setTimeout(x, 200));
              [pushed] = await notify('DOCTOR', d.id, NotificationType.SUBSCRIPTION_RESTORED);
            } catch (e) {
              reject(e);
            }
          }, 150);
        });
        r.on('error', (e) => (e.message.includes('socket hang up') ? undefined : reject(e)));
      });
      expect(payload).toContain('SUBSCRIPTION_RESTORED');
      expect(payload).not.toContain('SUBSCRIPTION_REMINDER');
      await new Promise((x) => setTimeout(x, 200));
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: pushed!.id } })).liveDeliveredAt).not.toBeNull();
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: muted!.id } })).liveDeliveredAt).toBeNull();
      // Both are in the history (nothing is lost, NOT-10).
      expect((await req().get(`${api}/notifications?category=BILLING`).set(auth(d.token)).expect(200)).body.total).toBe(2);
      // Offline recipients are not marked as live-delivered.
      const [offline] = await notify('DOCTOR', d.id, NotificationType.SUBSCRIPTION_RESTORED);
      await new Promise((x) => setTimeout(x, 200));
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: offline.id } })).liveDeliveredAt).toBeNull();
    });
  });

  // ============================================================================================== email outbox
  describe('email outbox (monthly ZIP only)', () => {
    it('operational notifications never create emails', async () => {
      const d = await newDoctor();
      await notify('DOCTOR', d.id, NotificationType.CONSULTATION_ACTIVATED);
      await notify('DOCTOR', d.id, NotificationType.SUBSCRIPTION_HARD_PAUSED);
      expect(await prisma.emailOutbox.count({ where: { recipientId: d.id } })).toBe(0);
    });

    it('queues in the producer transaction, sends once, retries transient failures, gives up on permanent ones', async () => {
      const ok = await newDoctor(`ok-${run}`);
      const flaky = await newDoctor(`flaky-${run}`);
      const bad = await newDoctor(`bad-${run}`);
      for (const d of [ok, flaky, bad]) await notify('DOCTOR', d.id, NotificationType.MONTHLY_ZIP_READY, { dedupeKey: `zip:${run}:${d.id}` });
      // Idempotent: the same event queues nothing more.
      await notify('DOCTOR', ok.id, NotificationType.MONTHLY_ZIP_READY, { dedupeKey: `zip:${run}:${ok.id}` });
      const row = (id: string) => prisma.emailOutbox.findFirstOrThrow({ where: { recipientId: id } });
      expect(await prisma.emailOutbox.count({ where: { recipientId: ok.id } })).toBe(1);
      expect(await row(ok.id)).toMatchObject({ status: 'PENDING', toAddress: `ok-${run}@example.com`, template: 'MONTHLY_ZIP_READY', attempts: 0 });

      // Two workers at once: each email is sent exactly once.
      await Promise.all([outbox.processOutbox(200), outbox.processOutbox(200)]);
      expect(transport.sent.filter((e) => e.to === `ok-${run}@example.com`)).toHaveLength(1);
      expect(await row(ok.id)).toMatchObject({ status: 'SENT', attempts: 1, providerMessageId: expect.stringMatching(/^fake-/) });
      const f1 = await row(flaky.id);
      expect(f1).toMatchObject({ status: 'PENDING', attempts: 1, lastError: '421 try again later' });
      expect(f1.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 30_000); // backed off
      expect(await row(bad.id)).toMatchObject({ status: 'FAILED', attempts: 1, lastError: '550 mailbox unavailable' });
      expect(await prisma.auditLog.count({ where: { action: 'EMAIL_DELIVERY_FAILED', targetId: (await row(bad.id)).id } })).toBe(1);

      // Not due yet → untouched; once due → sent.
      await outbox.processOutbox(200);
      expect((await row(flaky.id)).status).toBe('PENDING');
      await prisma.emailOutbox.update({ where: { id: f1.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
      await outbox.processOutbox(200);
      expect(await row(flaky.id)).toMatchObject({ status: 'SENT', attempts: 2 });
      await outbox.processOutbox(200);
      expect(transport.sent.filter((e) => e.to === `flaky-${run}@example.com`)).toHaveLength(1);
    });

    it('owner sees delivery status without bodies (addresses masked) and can re-queue a failed email', async () => {
      const bad = await newDoctor(`bad2-${run}`);
      await notify('DOCTOR', bad.id, NotificationType.MONTHLY_ZIP_READY);
      await outbox.processOutbox(200);
      const failed = await prisma.emailOutbox.findFirstOrThrow({ where: { recipientId: bad.id } });
      expect(failed.status).toBe('FAILED');

      const list = (await req().get(`${api}/admin/notifications/emails?status=FAILED&pageSize=100`).set(auth(ownerToken)).expect(200)).body;
      const item = list.items.find((i: { id: string }) => i.id === failed.id);
      expect(item).toMatchObject({ to: 'b****@example.com', status: 'FAILED', template: 'MONTHLY_ZIP_READY' });
      expect(item).not.toHaveProperty('bodyText');
      expect(JSON.stringify(list)).not.toContain(`bad2-${run}@`);
      expect(list.enabled).toBe(true);

      const retried = (await req().post(`${api}/admin/notifications/emails/${failed.id}/retry`).set(auth(ownerToken)).expect(200)).body;
      expect(retried).toMatchObject({ status: 'PENDING', attempts: 0 });
      expect((await req().post(`${api}/admin/notifications/emails/${failed.id}/retry`).set(auth(ownerToken)).expect(409)).body.code).toBe('EMAIL_NOT_RETRYABLE');
      await req().post(`${api}/admin/notifications/emails/00000000-0000-4000-8000-000000000000/retry`).set(auth(ownerToken)).expect(404);
      expect(await prisma.auditLog.count({ where: { action: 'EMAIL_RETRY_REQUESTED', targetId: failed.id, actorId: ownerId } })).toBe(1);

      const d = await newDoctor();
      await req().get(`${api}/admin/notifications/emails`).set(auth(d.token)).expect(403);
      await req().get(`${api}/admin/notifications/emails`).set(auth(verifierToken)).expect(403);
      const cat = (await req().get(`${api}/admin/notifications/catalogue`).set(auth(ownerToken)).expect(200)).body.types;
      expect(cat.filter((t: { email: string }) => t.email !== 'never').map((t: { type: string }) => t.type)).toEqual(['MONTHLY_ZIP_READY']);
    });
  });
});
