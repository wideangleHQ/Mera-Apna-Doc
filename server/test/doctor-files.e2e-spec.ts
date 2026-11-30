import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuditService } from '../src/audit/audit.service';
import { PasswordService } from '../src/auth/password.service';
import { FileStorageService } from '../src/file-storage/file-storage.service';
import { LocalStorageProvider } from '../src/file-storage/local-storage.provider';
import { STORAGE_PROVIDER, StorageProvider, StorageUnavailableError } from '../src/file-storage/storage-provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { EXE_BYTES, makeJpeg, makePng, makeWebp } from './fixtures/images';

const api = '/api/v1';
const storageDir = process.env.STORAGE_LOCAL_DIR!;
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const runBlock = Math.floor(Math.random() * 90_000) + 10_000;
let counter = 0;
const nextMobile = () => `8${runBlock}${String(++counter).padStart(4, '0')}`;

/** Real local storage with switches to simulate outages. */
class FlakyStorage implements StorageProvider {
  readonly name = 'local';
  failPut = false;
  failDelete = false;
  constructor(private readonly inner: LocalStorageProvider) {}
  put(k: string, d: Buffer, o: { contentType: string }) {
    if (this.failPut) return Promise.reject(new StorageUnavailableError('simulated outage'));
    return this.inner.put(k, d, o);
  }
  get(k: string) {
    return this.inner.get(k);
  }
  delete(k: string) {
    if (this.failDelete) return Promise.reject(new StorageUnavailableError('simulated outage'));
    return this.inner.delete(k);
  }
  exists(k: string) {
    return this.inner.exists(k);
  }
}

/** Every object currently on disk (relative keys). */
function storedObjects(): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string) => {
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else out.add(path.relative(storageDir, p).split(path.sep).join('/'));
    }
  };
  walk(storageDir);
  return out;
}

describe('Doctor photo & signature (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: FlakyStorage;
  let staffToken: string;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const newDoctor = async () => {
    const res = await http()
      .post(`${api}/auth/doctor/register`)
      .send({
        name: 'Neha Iyer',
        department: 'Paediatrics',
        mobile: nextMobile(),
        email: 'neha@example.com',
        registrationNumber: `F-${run}-${counter}`,
        registrationAuthority: 'Karnataka Medical Council',
        password: 'Doct0rPass1',
        confirmPassword: 'Doct0rPass1',
      })
      .expect(201);
    return { id: res.body.doctor.id as string, token: res.body.tokens.accessToken as string };
  };
  const put = (token: string, kind: 'photo' | 'signature', buf: Buffer, name: string, contentType: string) =>
    http().put(`${api}/doctors/me/${kind}`).set(auth(token)).attach('file', buf, { filename: name, contentType });
  const activeFiles = (doctorId: string) => prisma.storedFile.findMany({ where: { doctorId } });

  beforeAll(async () => {
    storage = new FlakyStorage(new LocalStorageProvider(storageDir));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(STORAGE_PROVIDER)
      .useValue(storage)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const staff = await prisma.staffUser.create({
      data: {
        role: 'VERIFIER',
        name: 'Files Verifier',
        email: `files-verifier-${run}@test.local`,
        passwordHash: await new PasswordService().hash('Staff-Passw0rd-123'),
      },
    });
    staffToken = (
      await http().post(`${api}/auth/staff/login`).send({ email: staff.email, password: 'Staff-Passw0rd-123' }).expect(200)
    ).body.tokens.accessToken;
  });

  afterEach(() => {
    storage.failPut = false;
    storage.failDelete = false;
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
    rmSync(storageDir, { recursive: true, force: true });
  });

  describe('photo: upload, download, replace, delete', () => {
    it('handles the full lifecycle and keeps storage and metadata in step', async () => {
      const { id, token } = await newDoctor();
      await http().get(`${api}/doctors/me/photo`).set(auth(token)).expect(404).expect((r) => {
        expect(r.body).toMatchObject({ code: 'FILE_NOT_FOUND', message: 'No photo has been uploaded.' });
      });

      // Upload
      const png = makePng(12, 10);
      const up = await put(token, 'photo', png, 'me.png', 'image/png').expect(200);
      expect(up.body).toMatchObject({ kind: 'photo', mimeType: 'image/png', sizeBytes: png.length, replaced: false });
      expect(JSON.stringify(up.body)).not.toMatch(/storage|doctor-photos|sha256/i); // nothing internal leaks

      const me = await http().get(`${api}/auth/doctor/me`).set(auth(token)).expect(200);
      expect(me.body.photo).toMatchObject({ kind: 'photo', mimeType: 'image/png', sizeBytes: png.length });
      expect(me.body.signature).toBeNull();
      expect(me.body.pendingProfileItems).toEqual(['signature', 'bankDetails']);

      // Download — same bytes, private caching headers
      const got = await http().get(`${api}/doctors/me/photo`).set(auth(token)).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect((got.body as Buffer).equals(png)).toBe(true);
      expect(got.headers['content-type']).toBe('image/png');
      expect(got.headers['cache-control']).toBe('private, no-store');
      expect(got.headers['content-disposition']).toBe('inline; filename="photo.png"');

      const [first] = await activeFiles(id);
      expect(first).toMatchObject({ category: 'DOCTOR_PHOTO', status: 'ACTIVE', storageProvider: 'local' });
      expect(storedObjects().has(first.storageKey)).toBe(true);

      // Replace with a JPEG — old object and metadata are removed only after the swap
      const rep = await put(token, 'photo', makeJpeg(20, 10), 'new.jpg', 'image/jpeg').expect(200);
      expect(rep.body).toMatchObject({ mimeType: 'image/jpeg', replaced: true });
      const afterReplace = await activeFiles(id);
      expect(afterReplace).toHaveLength(1);
      expect(afterReplace[0].id).not.toBe(first.id);
      expect(storedObjects().has(first.storageKey)).toBe(false);
      expect(storedObjects().has(afterReplace[0].storageKey)).toBe(true);
      await http().get(`${api}/doctors/me/photo`).set(auth(token)).expect(200).expect('content-type', 'image/jpeg');

      // Delete
      await http().delete(`${api}/doctors/me/photo`).set(auth(token)).expect(204);
      await http().get(`${api}/doctors/me/photo`).set(auth(token)).expect(404);
      await http().delete(`${api}/doctors/me/photo`).set(auth(token)).expect(404);
      expect(await activeFiles(id)).toHaveLength(0);
      expect(storedObjects().has(afterReplace[0].storageKey)).toBe(false);
      expect((await http().get(`${api}/auth/doctor/me`).set(auth(token))).body.photo).toBeNull();

      const actions = (await prisma.auditLog.findMany({ where: { targetId: id }, orderBy: { id: 'asc' } })).map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining(['DOCTOR_PHOTO_UPLOADED', 'DOCTOR_PHOTO_REPLACED', 'DOCTOR_PHOTO_DELETED']),
      );
    });
  });

  describe('signature', () => {
    it('is stored separately from the photo and follows its own policy', async () => {
      const { id, token } = await newDoctor();
      await put(token, 'photo', makeWebp(), 'p.webp', 'image/webp').expect(200);

      // The test policy allows only PNG signatures.
      const rejected = await put(token, 'signature', makeWebp(), 's.webp', 'image/webp').expect(400);
      expect(rejected.body.code).toBe('UNSUPPORTED_FILE_TYPE');

      await put(token, 'signature', makePng(40, 12), 'sig.png', 'image/png').expect(200);
      const files = await activeFiles(id);
      expect(files.map((f) => f.category).sort()).toEqual(['DOCTOR_PHOTO', 'DOCTOR_SIGNATURE']);
      const sigFile = files.find((f) => f.category === 'DOCTOR_SIGNATURE')!;
      expect(sigFile.storageKey.startsWith('doctor-signatures/')).toBe(true);

      await http().delete(`${api}/doctors/me/signature`).set(auth(token)).expect(204);
      await http().get(`${api}/doctors/me/photo`).set(auth(token)).expect(200); // photo untouched
      const actions = (await prisma.auditLog.findMany({ where: { targetId: id } })).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['DOCTOR_SIGNATURE_UPLOADED', 'DOCTOR_SIGNATURE_DELETED']));
    });
  });

  describe('access control', () => {
    it('one doctor can never see or change another doctor’s files', async () => {
      const a = await newDoctor();
      const b = await newDoctor();
      await put(a.token, 'signature', makePng(), 'a.png', 'image/png').expect(200);

      await http().get(`${api}/doctors/me/signature`).set(auth(b.token)).expect(404); // B only ever sees B's
      await http().delete(`${api}/doctors/me/signature`).set(auth(b.token)).expect(404);
      await put(b.token, 'signature', makePng(9, 9), 'b.png', 'image/png').expect(200);

      const aFiles = await activeFiles(a.id);
      expect(aFiles).toHaveLength(1);
      await http().get(`${api}/doctors/me/signature`).set(auth(a.token)).expect(200);
    });

    it('requires a doctor login — anonymous 401, staff 403', async () => {
      for (const [method, kind] of [['get', 'photo'], ['put', 'photo'], ['delete', 'signature']] as const) {
        await http()[method](`${api}/doctors/me/${kind}`).expect(401);
        await http()[method](`${api}/doctors/me/${kind}`).set(auth(staffToken)).expect(403);
      }
    });
  });

  describe('validation over HTTP', () => {
    it('rejects bad files with specific codes and stores nothing', async () => {
      const { id, token } = await newDoctor();
      const before = storedObjects();

      const cases: [Buffer, string, string, number, string][] = [
        [EXE_BYTES, 'virus.png', 'image/png', 400, 'UNSUPPORTED_FILE_TYPE'],
        [makePng(), 'photo.jpg', 'image/png', 400, 'FILE_TYPE_MISMATCH'],
        [makePng(), 'photo.png', 'image/jpeg', 400, 'FILE_TYPE_MISMATCH'],
        [makePng().subarray(0, 40), 'photo.png', 'image/png', 400, 'MALFORMED_FILE'],
        [makePng(4, 3, 250 * 1024), 'big.png', 'image/png', 413, 'FILE_TOO_LARGE'], // over the parser's limit
      ];
      for (const [buf, name, type, status, code] of cases) {
        const res = await put(token, 'photo', buf, name, type).expect(status);
        expect(res.body.code).toBe(code);
      }
      // Signature limit (100 KB) is below the parser limit (200 KB): the policy check catches it.
      const sig = await put(token, 'signature', makePng(4, 3, 150 * 1024), 'sig.png', 'image/png').expect(413);
      expect(sig.body).toMatchObject({ statusCode: 413, code: 'FILE_TOO_LARGE' });

      const none = await http().put(`${api}/doctors/me/photo`).set(auth(token)).expect(400);
      expect(none.body.code).toBe('FILE_REQUIRED');

      expect(await activeFiles(id)).toHaveLength(0);
      expect(storedObjects()).toEqual(before);
    });
  });

  describe('failure handling', () => {
    it('storage outage on upload → 503 STORAGE_UNAVAILABLE, nothing recorded, old file kept', async () => {
      const { id, token } = await newDoctor();
      await put(token, 'photo', makePng(), 'a.png', 'image/png').expect(200);
      const [original] = await activeFiles(id);

      storage.failPut = true;
      const res = await put(token, 'photo', makeJpeg(), 'b.jpg', 'image/jpeg').expect(503);
      expect(res.body.code).toBe('STORAGE_UNAVAILABLE');

      const files = await activeFiles(id);
      expect(files.map((f) => f.id)).toEqual([original.id]);
      await http().get(`${api}/doctors/me/photo`).set(auth(token)).expect(200).expect('content-type', 'image/png');
    });

    it('database failure after the object is stored → object removed (no orphan), old file kept', async () => {
      const { id, token } = await newDoctor();
      await put(token, 'photo', makePng(), 'a.png', 'image/png').expect(200);
      const [original] = await activeFiles(id);
      const before = storedObjects();

      jest.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('simulated database failure'));
      await put(token, 'photo', makeJpeg(), 'b.jpg', 'image/jpeg').expect(500);

      expect(storedObjects()).toEqual(before); // the new object was cleaned up
      expect((await activeFiles(id)).map((f) => f.id)).toEqual([original.id]);
    });

    it('old object cannot be deleted during a replace → replace still succeeds, cleanup is retried later', async () => {
      const { id, token } = await newDoctor();
      await put(token, 'photo', makePng(), 'a.png', 'image/png').expect(200);
      const [original] = await activeFiles(id);

      storage.failDelete = true;
      await put(token, 'photo', makeJpeg(), 'b.jpg', 'image/jpeg').expect(200);
      const pending = await prisma.storedFile.findUniqueOrThrow({ where: { id: original.id } });
      expect(pending.status).toBe('PENDING_DELETION');
      expect(storedObjects().has(original.storageKey)).toBe(true);
      await http().get(`${api}/doctors/me/photo`).set(auth(token)).expect(200).expect('content-type', 'image/jpeg');

      storage.failDelete = false;
      await app.get(FileStorageService).purgeAllPending();
      expect(await prisma.storedFile.findUnique({ where: { id: original.id } })).toBeNull();
      expect(storedObjects().has(original.storageKey)).toBe(false);
    });

    it('concurrent uploads leave exactly one current file and no orphans', async () => {
      const { id, token } = await newDoctor();
      const results = await Promise.all(
        [makePng(3, 3), makePng(5, 5), makeJpeg(7, 7), makeWebp(9, 9)].map((buf, i) =>
          put(token, 'photo', buf, `p${i}.${['png', 'png', 'jpg', 'webp'][i]}`, ['image/png', 'image/png', 'image/jpeg', 'image/webp'][i]),
        ),
      );
      results.forEach((r) => expect(r.status).toBe(200));
      expect(results.filter((r) => r.body.replaced === false)).toHaveLength(1);

      const files = await activeFiles(id);
      expect(files).toHaveLength(1);
      const doctor = await prisma.doctor.findUniqueOrThrow({ where: { id } });
      expect(doctor.photoFileId).toBe(files[0].id);
      expect(storedObjects().has(files[0].storageKey)).toBe(true);
    });
  });

  describe('staff read-only access (verifier / owner)', () => {
    const binary = (req: request.Test) =>
      req.buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    let ownerToken: string;
    let ownerId: string;

    beforeAll(async () => {
      const owner = await prisma.staffUser.create({
        data: {
          role: 'OWNER',
          name: 'Files Owner',
          email: `files-owner-${run}@test.local`,
          passwordHash: await new PasswordService().hash('Staff-Passw0rd-123'),
        },
      });
      ownerId = owner.id;
      ownerToken = (
        await http().post(`${api}/auth/staff/login`).send({ email: owner.email, password: 'Staff-Passw0rd-123' }).expect(200)
      ).body.tokens.accessToken;
    });

    it('verifier and owner can view a doctor’s photo and signature; every view is audited', async () => {
      const { id, token } = await newDoctor();
      const photo = makePng(30, 30);
      const sig = makePng(90, 20);
      await put(token, 'photo', photo, 'p.png', 'image/png').expect(200);
      await put(token, 'signature', sig, 's.png', 'image/png').expect(200);

      const viaVerifier = await binary(http().get(`${api}/admin/doctors/${id}/photo`).set(auth(staffToken))).expect(200);
      expect((viaVerifier.body as Buffer).equals(photo)).toBe(true);
      expect(viaVerifier.headers['cache-control']).toBe('private, no-store');

      const viaOwner = await binary(http().get(`${api}/admin/doctors/${id}/signature`).set(auth(ownerToken))).expect(200);
      expect((viaOwner.body as Buffer).equals(sig)).toBe(true);

      const views = await prisma.auditLog.findMany({
        where: { targetId: id, action: { in: ['DOCTOR_PHOTO_VIEWED_BY_STAFF', 'DOCTOR_SIGNATURE_VIEWED_BY_STAFF'] } },
        orderBy: { id: 'asc' },
      });
      expect(views.map((v) => [v.action, v.actorRole])).toEqual([
        ['DOCTOR_PHOTO_VIEWED_BY_STAFF', 'VERIFIER'],
        ['DOCTOR_SIGNATURE_VIEWED_BY_STAFF', 'OWNER'],
      ]);
      expect(views[1].actorId).toBe(ownerId);
    });

    it('the NMC queue shows which files a doctor has uploaded', async () => {
      const { id, token } = await newDoctor();
      await put(token, 'signature', makePng(), 's.png', 'image/png').expect(200);
      const item = (await http().get(`${api}/admin/doctors/${id}`).set(auth(staffToken)).expect(200)).body;
      expect(item.photo).toBeNull();
      expect(item.signature).toMatchObject({ kind: 'signature', mimeType: 'image/png' });
      expect(JSON.stringify(item)).not.toMatch(/doctor-signatures|storageKey/);
    });

    it('is read-only and staff-only', async () => {
      const { id, token } = await newDoctor();
      await put(token, 'photo', makePng(), 'p.png', 'image/png').expect(200);

      await http().get(`${api}/admin/doctors/${id}/photo`).expect(401);
      await http().get(`${api}/admin/doctors/${id}/photo`).set(auth(token)).expect(403); // doctors use /doctors/me
      // No write routes exist for staff.
      await http().put(`${api}/admin/doctors/${id}/photo`).set(auth(staffToken)).attach('file', makePng(), 'x.png').expect(404);
      await http().delete(`${api}/admin/doctors/${id}/photo`).set(auth(staffToken)).expect(404);
      expect(await activeFiles(id)).toHaveLength(1);
    });

    it('handles missing files, unknown, invalid and deleted doctors', async () => {
      const { id } = await newDoctor();
      const none = await http().get(`${api}/admin/doctors/${id}/signature`).set(auth(staffToken)).expect(404);
      expect(none.body.code).toBe('FILE_NOT_FOUND');
      const unknown = await http()
        .get(`${api}/admin/doctors/00000000-0000-4000-8000-000000000000/photo`)
        .set(auth(staffToken))
        .expect(404);
      expect(unknown.body.message).toBe('Doctor not found');
      await http().get(`${api}/admin/doctors/not-a-uuid/photo`).set(auth(staffToken)).expect(400);

      const rejected = await newDoctor();
      await put(rejected.token, 'photo', makePng(), 'p.png', 'image/png').expect(200);
      await http()
        .post(`${api}/admin/doctors/${rejected.id}/nmc/reject`)
        .set(auth(staffToken))
        .send({ reason: 'Registration number not found on the NMC register.' })
        .expect(200);
      await http().get(`${api}/admin/doctors/${rejected.id}/photo`).set(auth(staffToken)).expect(404);
    });

    it('denies access if the view cannot be audited', async () => {
      const { id, token } = await newDoctor();
      await put(token, 'photo', makePng(), 'p.png', 'image/png').expect(200);
      const auditService = app.get(AuditService);
      jest.spyOn(auditService, 'record').mockRejectedValueOnce(new Error('audit store down'));
      const res = await http().get(`${api}/admin/doctors/${id}/photo`).set(auth(staffToken)).expect(500);
      expect(res.headers['content-type']).toContain('application/json'); // an error, not the image
    });
  });

  describe('account deletion', () => {
    it('NMC rejection erases the doctor’s photo and signature', async () => {
      const { id, token } = await newDoctor();
      await put(token, 'photo', makePng(), 'a.png', 'image/png').expect(200);
      await put(token, 'signature', makePng(8, 3), 's.png', 'image/png').expect(200);
      const keys = (await activeFiles(id)).map((f) => f.storageKey);

      await http()
        .post(`${api}/admin/doctors/${id}/nmc/reject`)
        .set(auth(staffToken))
        .send({ reason: 'Registration number not found on the NMC register.' })
        .expect(200);

      expect(await activeFiles(id)).toHaveLength(0);
      keys.forEach((k) => expect(storedObjects().has(k)).toBe(false));
      const deletion = await prisma.auditLog.findFirst({ where: { action: 'DOCTOR_ACCOUNT_DELETED', targetId: id } });
      expect(deletion?.metadata).toMatchObject({ filesErased: 2 });
    });
  });
});
