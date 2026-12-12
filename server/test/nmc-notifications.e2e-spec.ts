import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { StaffRole } from '@prisma/client';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PasswordService } from '../src/auth/password.service';
import { PrismaService } from '../src/prisma/prisma.service';

const api = '/api/v1';
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const runBlock = Math.floor(Math.random() * 90_000) + 10_000;
let counter = 0;
const nextMobile = () => `7${runBlock}${String(++counter).padStart(4, '0')}`;
const STAFF_PASSWORD = 'Staff-Passw0rd-123';

describe('NMC verification + notifications (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ownerToken: string;
  let ownerId: string;
  let verifierToken: string;
  let verifierId: string;
  const httpReq = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const createStaff = async (role: StaffRole) => {
    const passwordHash = await new PasswordService().hash(STAFF_PASSWORD);
    return prisma.staffUser.create({
      data: { role, name: `${role} ${run}`, email: `${role.toLowerCase()}-${run}@test.local`, passwordHash },
    });
  };
  const staffLogin = (email: string, password = STAFF_PASSWORD) =>
    httpReq().post(`${api}/auth/staff/login`).send({ email, password });

  const registerDoctor = async (overrides: Record<string, unknown> = {}) => {
    const mobile = nextMobile();
    const res = await httpReq()
      .post(`${api}/auth/doctor/register`)
      .send({
        name: 'Ravi Kumar',
        department: 'Dermatology',
        mobile,
        email: 'ravi@example.com',
        registrationNumber: `REG-${run}-${counter}`,
        registrationAuthority: 'Delhi Medical Council',
        password: 'Doct0rPass1',
        confirmPassword: 'Doct0rPass1',
        bankDetails: { accountHolderName: 'Ravi Kumar', accountNumber: '998877665544', ifsc: 'SBIN0001234' },
        ...overrides,
      })
      .expect(201);
    return { mobile, ...res.body } as { mobile: string; doctor: { id: string }; tokens: { accessToken: string; refreshToken: string } };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const owner = await createStaff(StaffRole.ADMIN);
    const verifier = await createStaff(StaffRole.VERIFIER);
    ownerId = owner.id;
    verifierId = verifier.id;
    ownerToken = (await staffLogin(owner.email).expect(200)).body.tokens.accessToken;
    verifierToken = (await staffLogin(verifier.email).expect(200)).body.tokens.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('staff auth', () => {
    it('logs staff in and returns their role', async () => {
      const res = await httpReq().get(`${api}/auth/staff/me`).set(auth(verifierToken)).expect(200);
      expect(res.body).toMatchObject({ id: verifierId, role: 'VERIFIER' });
    });

    it('rejects wrong passwords and deactivated staff with the same message', async () => {
      const staff = await createStaff(StaffRole.VERIFIER).catch(() => null); // same email → unique error
      expect(staff).toBeNull();
      const wrong = await staffLogin(`verifier-${run}@test.local`, 'nope-nope-nope').expect(401);
      await prisma.staffUser.update({ where: { id: ownerId }, data: { active: false } });
      const inactive = await staffLogin(`owner-${run}@test.local`).expect(401);
      await prisma.staffUser.update({ where: { id: ownerId }, data: { active: true } });
      expect(inactive.body.message).toBe(wrong.body.message);
    });

    it('lets staff refresh their session', async () => {
      const { tokens } = (await staffLogin(`verifier-${run}@test.local`).expect(200)).body;
      const next = (await httpReq().post(`${api}/auth/refresh`).send({ refreshToken: tokens.refreshToken }).expect(200))
        .body;
      await httpReq().get(`${api}/auth/staff/me`).set(auth(next.accessToken)).expect(200);
    });

    it('keeps doctors and anonymous users out of the backend panel', async () => {
      const { tokens } = await registerDoctor();
      await httpReq().get(`${api}/admin/doctors`).expect(401);
      const res = await httpReq().get(`${api}/admin/doctors`).set(auth(tokens.accessToken)).expect(403);
      expect(res.body.message).toBe('You do not have access to this resource');
      await httpReq().get(`${api}/auth/staff/me`).set(auth(tokens.accessToken)).expect(403);
    });
  });

  describe('NOT-01: owner is notified of every new registration', () => {
    it('creates an in-app notification for the owner only', async () => {
      const { doctor } = await registerDoctor({ name: 'Meera Shah' });

      const ownerList = await httpReq().get(`${api}/notifications`).set(auth(ownerToken)).expect(200);
      const alert = ownerList.body.items.find(
        (n: { data: { doctorId?: string } }) => n.data?.doctorId === doctor.id,
      );
      expect(alert).toMatchObject({
        type: 'DOCTOR_REGISTERED',
        title: 'New doctor registered',
        body: 'Dr. Meera Shah (Dermatology) registered — NMC verification pending.',
        readAt: null,
      });

      const verifierCount = await prisma.notification.count({
        where: { recipientId: verifierId, type: 'DOCTOR_REGISTERED' },
      });
      expect(verifierCount).toBe(0);
    });

    it('supports unread count, mark-read and mark-all-read, scoped to the recipient', async () => {
      await registerDoctor();
      const before = (await httpReq().get(`${api}/notifications/unread-count`).set(auth(ownerToken)).expect(200)).body
        .unread;
      expect(before).toBeGreaterThan(0);

      const unread = await httpReq().get(`${api}/notifications?unreadOnly=true&pageSize=1`).set(auth(ownerToken)).expect(200);
      expect(unread.body.items).toHaveLength(1);
      const id = unread.body.items[0].id;

      // Someone else cannot read or mark it.
      await httpReq().post(`${api}/notifications/${id}/read`).set(auth(verifierToken)).expect(404);

      const marked = await httpReq().post(`${api}/notifications/${id}/read`).set(auth(ownerToken)).expect(200);
      expect(marked.body.readAt).not.toBeNull();
      const after = (await httpReq().get(`${api}/notifications/unread-count`).set(auth(ownerToken)).expect(200)).body.unread;
      expect(after).toBe(before - 1);

      await httpReq().post(`${api}/notifications/read-all`).set(auth(ownerToken)).expect(200);
      expect((await httpReq().get(`${api}/notifications/unread-count`).set(auth(ownerToken))).body.unread).toBe(0);

      await httpReq().get(`${api}/notifications?pageSize=500`).set(auth(ownerToken)).expect(400);
      await httpReq().post(`${api}/notifications/not-a-uuid/read`).set(auth(ownerToken)).expect(400);
    });

    it('pushes notifications live over the SSE stream', async () => {
      const server = app.getHttpServer() as http.Server;
      if (!server.listening) await new Promise<void>((r) => server.listen(0, r));
      const { port } = server.address() as AddressInfo;

      let timer: NodeJS.Timeout | undefined;
      const received = new Promise<string>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('no SSE event within 10s')), 10_000);
        const req = http.get(
          { host: '127.0.0.1', port, path: `${api}/notifications/stream`, headers: auth(ownerToken) },
          (res) => {
            expect(res.statusCode).toBe(200);
            expect(res.headers['content-type']).toContain('text/event-stream');
            let buf = '';
            res.on('data', (chunk) => {
              buf += chunk.toString();
              if (buf.includes('event: notification') && buf.includes('\n\n')) {
                req.destroy();
                resolve(buf);
              }
            });
            // Trigger a notification once the stream is open.
            setTimeout(() => registerDoctor({ name: 'Live Stream' }).catch(reject), 100);
          },
        );
        req.on('error', (e) => (e.message.includes('socket hang up') ? undefined : reject(e)));
      });

      const payload = await received.finally(() => clearTimeout(timer));
      expect(payload).toContain('event: notification');
      expect(payload).toContain('Dr. Live Stream');
    });
  });

  describe('NMC verification queue (OPS-01, REG-07)', () => {
    it('lists pending registrations and finds one by registration number', async () => {
      const { doctor } = await registerDoctor();
      const reg = `REG-${run}-${counter}`;
      const res = await httpReq().get(`${api}/admin/doctors?status=PENDING&q=${reg}`).set(auth(verifierToken)).expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        id: doctor.id,
        displayName: 'Dr. Ravi Kumar',
        registrationNumber: reg,
        nmcStatus: 'PENDING',
        accountDeleted: false,
      });
      expect(res.body.items[0]).not.toHaveProperty('bankDetails');
      expect(res.body.items[0]).not.toHaveProperty('passwordHash');

      await httpReq().get(`${api}/admin/doctors/${doctor.id}`).set(auth(ownerToken)).expect(200);
      await httpReq().get(`${api}/admin/doctors/00000000-0000-4000-8000-000000000000`).set(auth(ownerToken)).expect(404);
    });

    it('verifies a doctor once; the decision is final', async () => {
      const { doctor, tokens } = await registerDoctor();
      const res = await httpReq().post(`${api}/admin/doctors/${doctor.id}/nmc/verify`).set(auth(verifierToken)).expect(200);
      expect(res.body).toMatchObject({ nmcStatus: 'VERIFIED', nmcReviewedById: verifierId });

      const me = await httpReq().get(`${api}/auth/doctor/me`).set(auth(tokens.accessToken)).expect(200);
      expect(me.body.nmcStatus).toBe('VERIFIED');

      await httpReq().post(`${api}/admin/doctors/${doctor.id}/nmc/verify`).set(auth(verifierToken)).expect(409);
      const again = await httpReq()
        .post(`${api}/admin/doctors/${doctor.id}/nmc/reject`)
        .set(auth(verifierToken))
        .send({ reason: 'Changed my mind about this one.' })
        .expect(409);
      expect(again.body.message).toBe('NMC verification has already been recorded as VERIFIED');

      const audit = await prisma.auditLog.findFirst({ where: { action: 'NMC_VERIFIED', targetId: doctor.id } });
      expect(audit?.actorId).toBe(verifierId);
    });

    it('requires a specific reason to reject', async () => {
      const { doctor } = await registerDoctor();
      const res = await httpReq()
        .post(`${api}/admin/doctors/${doctor.id}/nmc/reject`)
        .set(auth(verifierToken))
        .send({ reason: 'no' })
        .expect(400);
      expect(res.body.details[0].field).toBe('reason');
    });
  });

  describe('NMC rejection (REG-08, NOT-02)', () => {
    const reason = 'Registration number not found on the NMC Indian Medical Register.';

    it('notifies the doctor with the reason, then deletes the account', async () => {
      const { doctor, tokens, mobile } = await registerDoctor();

      const res = await httpReq()
        .post(`${api}/admin/doctors/${doctor.id}/nmc/reject`)
        .set(auth(verifierToken))
        .send({ reason })
        .expect(200);
      expect(res.body).toMatchObject({ nmcStatus: 'REJECTED', nmcRejectionReason: reason, accountDeleted: true });
      expect(res.body.mobile).toBe(`+91${mobile}`);

      // Notification stored for the doctor, with the reason.
      const note = await prisma.notification.findFirst({ where: { recipientId: doctor.id, type: 'NMC_REJECTED' } });
      expect(note?.body).toContain(reason);

      // Every session ends immediately.
      await httpReq().get(`${api}/auth/doctor/me`).set(auth(tokens.accessToken)).expect(401);
      await httpReq().post(`${api}/auth/refresh`).send({ refreshToken: tokens.refreshToken }).expect(401);

      // Correct password → told why (proposed answer to OI-05). Wrong password → generic.
      const login = await httpReq()
        .post(`${api}/auth/doctor/login`)
        .send({ mobile, password: 'Doct0rPass1' })
        .expect(403);
      expect(login.body).toMatchObject({ code: 'NMC_REJECTED', details: { reason } });
      const wrong = await httpReq().post(`${api}/auth/doctor/login`).send({ mobile, password: 'Wr0ngPass1' }).expect(401);
      expect(wrong.body.message).toBe('Invalid mobile number or password');

      // Bank details erased; record kept for audit.
      const row = await prisma.doctor.findUniqueOrThrow({ where: { id: doctor.id }, include: { bankDetails: true } });
      expect(row.bankDetails).toBeNull();
      expect(row.mobile).toBeNull();
      expect(row.deletedAt).not.toBeNull();

      const actions = (await prisma.auditLog.findMany({ where: { targetId: doctor.id } })).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['NMC_REJECTED', 'DOCTOR_ACCOUNT_DELETED']));

      // Listed under REJECTED, not PENDING.
      const rejectedList = await httpReq()
        .get(`${api}/admin/doctors?status=REJECTED&q=${mobile}`)
        .set(auth(ownerToken))
        .expect(200);
      expect(rejectedList.body.items.map((d: { id: string }) => d.id)).toContain(doctor.id);

      // A deleted account cannot be decided again.
      await httpReq().post(`${api}/admin/doctors/${doctor.id}/nmc/verify`).set(auth(verifierToken)).expect(409);
    });

    it('frees the mobile number so the doctor can register again with corrected details', async () => {
      const { doctor, mobile } = await registerDoctor();
      await httpReq()
        .post(`${api}/admin/doctors/${doctor.id}/nmc/reject`)
        .set(auth(ownerToken))
        .send({ reason })
        .expect(200);

      const again = await registerDoctor({ mobile, registrationNumber: 'CORRECTED-123' });
      expect(again.doctor.id).not.toBe(doctor.id);
      // The new, live account wins at login.
      const login = await httpReq().post(`${api}/auth/doctor/login`).send({ mobile, password: 'Doct0rPass1' }).expect(200);
      expect(login.body.doctor.id).toBe(again.doctor.id);
    });
  });
});
