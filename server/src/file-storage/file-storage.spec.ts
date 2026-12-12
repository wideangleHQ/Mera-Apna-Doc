import { BadRequestException, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXE_BYTES, makeJpeg, makePng, makeWebp } from '../../test/fixtures/images';
import { validateEnv } from '../config/env';
import { DoctorFilesService } from '../doctors/doctor-files.service';
import { FileStorageService } from './file-storage.service';
import { IncomingFile, UploadPolicy, UploadRejectedError, validateUpload } from './file-validation';
import { LocalStorageProvider } from './local-storage.provider';
import { InvalidStorageKeyError, StorageObjectNotFoundError, StorageProvider, StorageUnavailableError } from './storage-provider';

const file = (buffer: Buffer, originalname: string, mimetype: string): IncomingFile => ({
  buffer,
  originalname,
  mimetype,
  size: buffer.length,
});
const allImages: UploadPolicy = { allowedTypes: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 100_000 };
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof UploadRejectedError) return e.code;
    throw e;
  }
  return 'ACCEPTED';
};

describe('validateUpload', () => {
  it.each([
    ['PNG', makePng(4, 3), 'a.png', 'image/png', 4, 3],
    ['JPEG', makeJpeg(8, 6), 'a.jpeg', 'image/jpeg', 8, 6],
    ['JPEG (.jpg, image/jpg alias)', makeJpeg(8, 6), 'a.JPG', 'image/jpg', 8, 6],
    ['WebP', makeWebp(5, 7), 'a.webp', 'image/webp', 5, 7],
  ])('accepts a valid %s and reads its real dimensions', (_n, buf, name, mime, w, h) => {
    const v = validateUpload(file(buf, name, mime), allImages);
    expect(v).toMatchObject({ width: w, height: h, sizeBytes: buf.length });
    expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('uses the detected type and our own extension, never the client’s', () => {
    const v = validateUpload(file(makeJpeg(), 'photo.jpeg', 'application/octet-stream'), allImages);
    expect(v).toMatchObject({ mimeType: 'image/jpeg', storageExtension: 'jpg' });
  });

  it.each([
    ['empty file', Buffer.alloc(0), 'a.png', 'image/png', 'EMPTY_FILE'],
    ['over the size limit', makePng(4, 3, 150_000), 'a.png', 'image/png', 'FILE_TOO_LARGE'],
    ['executable renamed to .png', EXE_BYTES, 'a.png', 'image/png', 'UNSUPPORTED_FILE_TYPE'],
    ['plain text', Buffer.from('hello world, not an image'), 'a.png', 'image/png', 'UNSUPPORTED_FILE_TYPE'],
    ['PNG declared as JPEG', makePng(), 'a.png', 'image/jpeg', 'FILE_TYPE_MISMATCH'],
    ['PNG named .jpg', makePng(), 'a.jpg', 'image/png', 'FILE_TYPE_MISMATCH'],
    ['PNG named .exe', makePng(), 'a.exe', 'image/png', 'FILE_TYPE_MISMATCH'],
    ['path in the name', makePng(), '../../etc/a.png', 'image/png', 'INVALID_FILENAME'],
    ['backslash path', makePng(), '..\\a.png', 'image/png', 'INVALID_FILENAME'],
    ['control character', makePng(), 'a\u0000.png', 'image/png', 'INVALID_FILENAME'],
    ['no extension', makePng(), 'photo', 'image/png', 'INVALID_FILENAME'],
    ['truncated PNG', makePng().subarray(0, 40), 'a.png', 'image/png', 'MALFORMED_FILE'],
    ['JPEG without a frame header', Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0]), 'a.jpg', 'image/jpeg', 'MALFORMED_FILE'],
  ])('rejects: %s', (_n, buf, name, mime, code) => {
    expect(codeOf(() => validateUpload(file(buf, name, mime), allImages))).toBe(code);
  });

  it('rejects a valid image whose type the policy does not allow', () => {
    const pngOnly: UploadPolicy = { allowedTypes: ['image/png'], maxBytes: 100_000 };
    expect(codeOf(() => validateUpload(file(makeWebp(), 'a.webp', 'image/webp'), pngOnly))).toBe('UNSUPPORTED_FILE_TYPE');
  });
});

describe('LocalStorageProvider', () => {
  let root: string;
  let provider: LocalStorageProvider;
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'mad-unit-'));
    provider = new LocalStorageProvider(root);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const readAll = async (stream: NodeJS.ReadableStream) => {
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  };

  it('stores, reads, checks and deletes an object; deletion is idempotent', async () => {
    const data = makePng();
    await provider.put('doctor-photos/2026/12/abc-123.png', data, { contentType: 'image/png' });
    expect(await provider.exists('doctor-photos/2026/12/abc-123.png')).toBe(true);
    const { stream, sizeBytes } = await provider.get('doctor-photos/2026/12/abc-123.png');
    expect(sizeBytes).toBe(data.length);
    expect((await readAll(stream)).equals(data)).toBe(true);

    await provider.delete('doctor-photos/2026/12/abc-123.png');
    await provider.delete('doctor-photos/2026/12/abc-123.png');
    expect(await provider.exists('doctor-photos/2026/12/abc-123.png')).toBe(false);
  });

  it('leaves no temporary files behind', async () => {
    await provider.put('a/b.png', makePng(), { contentType: 'image/png' });
    expect(readdirSync(path.join(root, 'a'))).toEqual(['b.png']);
  });

  it('reports a missing object distinctly', async () => {
    await expect(provider.get('a/missing.png')).rejects.toBeInstanceOf(StorageObjectNotFoundError);
  });

  it.each(['../escape.png', 'a/../../escape.png', '/abs/x.png', 'C:/x.png', 'a\\b.png', 'A/B.PNG', 'a/b', 'a/.png', ''])(
    'refuses unsafe key %p (path traversal / malformed)',
    async (key) => {
      await expect(provider.put(key, makePng(), { contentType: 'image/png' })).rejects.toBeInstanceOf(InvalidStorageKeyError);
      await expect(provider.get(key)).rejects.toBeInstanceOf(InvalidStorageKeyError);
      await expect(provider.delete(key)).rejects.toBeInstanceOf(InvalidStorageKeyError);
    },
  );

  it('turns disk failures into StorageUnavailableError', async () => {
    const blocker = path.join(root, 'blocked');
    writeFileSync(blocker, 'a file where a directory is needed');
    const broken = new LocalStorageProvider(blocker);
    await expect(broken.put('a/b.png', makePng(), { contentType: 'image/png' })).rejects.toBeInstanceOf(
      StorageUnavailableError,
    );
  });
});

describe('FileStorageService', () => {
  const fakeProvider = () => {
    const objects = new Map<string, Buffer>();
    const provider: StorageProvider & { failDelete: boolean; objects: Map<string, Buffer> } = {
      name: 'fake',
      objects,
      failDelete: false,
      put: async (k, d) => void objects.set(k, d),
      get: async () => {
        throw new StorageObjectNotFoundError('x');
      },
      delete: async (k) => {
        if (provider.failDelete) throw new StorageUnavailableError('down');
        objects.delete(k);
      },
      exists: async (k) => objects.has(k),
    };
    return provider;
  };
  const prismaWith = (rows: { id: string; storageKey: string; storageProvider: string }[]) => ({
    storedFile: {
      findMany: jest.fn().mockResolvedValue(rows),
      delete: jest.fn().mockResolvedValue({}),
    },
  });

  it('generates random, category-prefixed keys without user input', async () => {
    const provider = fakeProvider();
    const service = new FileStorageService(provider, prismaWith([]) as never);
    const a = await service.putObject('DOCTOR_SIGNATURE', makePng(), 'png', 'image/png');
    const b = await service.putObject('DOCTOR_SIGNATURE', makePng(), 'png', 'image/png');
    expect(a).toMatch(/^doctor-signatures\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/);
    expect(a).not.toBe(b);
    expect(provider.objects.size).toBe(2);
  });

  it('purge deletes the object, then the metadata row', async () => {
    const provider = fakeProvider();
    provider.objects.set('k/1.png', makePng());
    const prisma = prismaWith([{ id: 'f1', storageKey: 'k/1.png', storageProvider: 'fake' }]);
    expect(await new FileStorageService(provider, prisma as never).purge(['f1'])).toBe(1);
    expect(provider.objects.has('k/1.png')).toBe(false);
    expect(prisma.storedFile.delete).toHaveBeenCalledWith({ where: { id: 'f1' } });
  });

  it('keeps the metadata (PENDING_DELETION) when the object cannot be deleted, so it is retried later', async () => {
    const provider = fakeProvider();
    provider.failDelete = true;
    const prisma = prismaWith([{ id: 'f1', storageKey: 'k/1.png', storageProvider: 'fake' }]);
    expect(await new FileStorageService(provider, prisma as never).purge(['f1'])).toBe(0);
    expect(prisma.storedFile.delete).not.toHaveBeenCalled();
  });

  it('discardObject never throws', async () => {
    const provider = fakeProvider();
    provider.failDelete = true;
    await expect(new FileStorageService(provider, prismaWith([]) as never).discardObject('k/1.png')).resolves.toBeUndefined();
  });
});

describe('Storage and upload-policy configuration', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_ACCESS_SECRET: 'x'.repeat(40),
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIR: './storage',
    PATIENT_APP_URL: 'https://app.example.com/',
  };

  it('accepts a complete development configuration', () => {
    const env = validateEnv({ ...base, DOCTOR_PHOTO_ALLOWED_TYPES: 'image/png, IMAGE/JPEG', DOCTOR_PHOTO_MAX_BYTES: '1000' });
    expect(env.DOCTOR_PHOTO_ALLOWED_TYPES).toEqual(['image/png', 'image/jpeg']);
    expect(env.DOCTOR_SIGNATURE_ALLOWED_TYPES).toBeUndefined(); // unset → signature uploads disabled
    expect(env.PATIENT_APP_URL).toBe('https://app.example.com'); // trailing slash removed for link building
  });

  it.each([
    ['no storage provider', { STORAGE_PROVIDER: undefined }, /STORAGE_PROVIDER is required/],
    ['local storage without a directory', { STORAGE_LOCAL_DIR: undefined }, /STORAGE_LOCAL_DIR/],
    ['local storage in production', { NODE_ENV: 'production' }, /not allowed in production/],
    ['S3 without a region', { STORAGE_PROVIDER: 's3', AWS_S3_BUCKET: 'meraapnadoc-documents-prod' }, /AWS_REGION/],
    ['S3 without a bucket', { STORAGE_PROVIDER: 's3', AWS_REGION: 'ap-south-1' }, /AWS_S3_BUCKET/],
    ['an invalid S3 bucket name', { STORAGE_PROVIDER: 's3', AWS_REGION: 'ap-south-1', AWS_S3_BUCKET: 'Bad_Bucket' }, /AWS_S3_BUCKET/],
    ['rate limiting off in production', { NODE_ENV: 'production', RATE_LIMIT_ENABLED: 'false' }, /RATE_LIMIT_ENABLED: must be true/],
    ['a wildcard CORS origin in production', { NODE_ENV: 'production', CORS_ORIGINS: '*' }, /exact https origins/],
    ['a plain-http CORS origin in production', { NODE_ENV: 'production', CORS_ORIGINS: 'https://app.example.com,http://app.example.com' }, /exact https origins \(got http:/],
    ['type list without a size', { DOCTOR_PHOTO_ALLOWED_TYPES: 'image/png' }, /must be set together/],
    ['a type we cannot verify', { DOCTOR_PHOTO_ALLOWED_TYPES: 'application/zip', DOCTOR_PHOTO_MAX_BYTES: '10' }, /unsupported type/],
    ['a PDF doctor photo', { DOCTOR_PHOTO_ALLOWED_TYPES: 'application/pdf', DOCTOR_PHOTO_MAX_BYTES: '10' }, /only image types/],
    ['a PDF doctor signature', { DOCTOR_SIGNATURE_ALLOWED_TYPES: 'image/png,application/pdf', DOCTOR_SIGNATURE_MAX_BYTES: '10' }, /only image types/],
    ['patient documents type list without a size', { PATIENT_DOCUMENT_ALLOWED_TYPES: 'application/pdf' }, /must be set together/],
    ['an invalid patient app URL', { PATIENT_APP_URL: 'not a url' }, /PATIENT_APP_URL/],
    ['a size above the hard ceiling', { DOCTOR_PHOTO_ALLOWED_TYPES: 'image/png', DOCTOR_PHOTO_MAX_BYTES: '99999999' }, /DOCTOR_PHOTO_MAX_BYTES/],
  ])('refuses to start with %s', (_n, override, message) => {
    expect(() => validateEnv({ ...base, ...override })).toThrow(message);
  });

  it('accepts S3 storage with a region and bucket and needs no local directory', () => {
    const env = validateEnv({ ...base, STORAGE_PROVIDER: 's3', STORAGE_LOCAL_DIR: undefined, AWS_REGION: 'ap-south-1', AWS_S3_BUCKET: 'meraapnadoc-documents-prod' });
    expect(env).toMatchObject({ STORAGE_PROVIDER: 's3', AWS_REGION: 'ap-south-1', AWS_S3_BUCKET: 'meraapnadoc-documents-prod' });
  });
});

describe('DoctorFilesService guards', () => {
  const service = (env: Record<string, unknown>) =>
    new DoctorFilesService({} as never, {} as never, {} as never, { get: (k: string) => env[k] } as unknown as ConfigService<never, true>);
  const configured = {
    DOCTOR_PHOTO_ALLOWED_TYPES: ['image/png'],
    DOCTOR_PHOTO_MAX_BYTES: 1000,
  };

  it('returns 503 UPLOAD_POLICY_NOT_CONFIGURED when a category has no policy', async () => {
    const err = await service(configured).upload('d', 'signature', file(makePng(), 'a.png', 'image/png'), {}).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ code: 'UPLOAD_POLICY_NOT_CONFIGURED' });
  });

  it('returns 400 FILE_REQUIRED when no file is attached', async () => {
    const err = await service(configured).upload('d', 'photo', undefined, {}).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'FILE_REQUIRED' });
  });

  it('maps validation failures to 400 and size failures to 413, with codes', async () => {
    const bad = await service(configured).upload('d', 'photo', file(EXE_BYTES, 'a.png', 'image/png'), {}).catch((e) => e);
    expect(bad).toBeInstanceOf(BadRequestException);
    expect(bad.getResponse()).toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' });

    const big = await service(configured).upload('d', 'photo', file(makePng(4, 3, 5000), 'a.png', 'image/png'), {}).catch((e) => e);
    expect(big).toBeInstanceOf(PayloadTooLargeException);
    expect(big.getResponse()).toMatchObject({ code: 'FILE_TOO_LARGE' });
    // Prisma and storage were empty stand-ins ({}): reaching them would have thrown a TypeError instead,
    // so these results also prove a rejected file never touches storage or the database.
  });
});
