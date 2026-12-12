import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { S3StorageProvider } from './s3-storage.provider';
import { InvalidStorageKeyError, StorageObjectNotFoundError, StorageUnavailableError } from './storage-provider';

const KEY = 'patient-documents/2026/12/0b8f4c1e-3f64-4c3e-9a55-1d0b1e5b9a10.pdf';
const awsError = (name: string, status = 400) => Object.assign(new Error(`${name}: secret-bucket/${KEY}`), { name, $metadata: { httpStatusCode: status } });

function setup(handler: (cmd: unknown) => unknown) {
  const sent: unknown[] = [];
  const client = { send: jest.fn(async (cmd: unknown) => { sent.push(cmd); return handler(cmd); }) };
  return { sent, provider: new S3StorageProvider('test-bucket', 'ap-south-1', client as never) };
}

describe('S3StorageProvider', () => {
  it('writes privately with SSE-S3, no ACL, and the verified content type', async () => {
    const { provider, sent } = setup(() => ({}));
    await provider.put(KEY, Buffer.from('abc'), { contentType: 'application/pdf' });
    const input = (sent[0] as PutObjectCommand).input;
    expect(input).toMatchObject({ Bucket: 'test-bucket', Key: KEY, ContentType: 'application/pdf', ServerSideEncryption: 'AES256' });
    expect(input).not.toHaveProperty('ACL');
  });

  it('streams reads and maps a missing object to StorageObjectNotFoundError', async () => {
    const ok = setup(() => ({ Body: Readable.from(['x']), ContentLength: 1 }));
    expect((await ok.provider.get(KEY)).sizeBytes).toBe(1);
    expect(ok.sent[0]).toBeInstanceOf(GetObjectCommand);
    await expect(setup(() => { throw awsError('NoSuchKey', 404); }).provider.get(KEY)).rejects.toBeInstanceOf(StorageObjectNotFoundError);
  });

  it('exists() is true/false for present/absent and delete() is a plain DeleteObject', async () => {
    expect(await setup(() => ({})).provider.exists(KEY)).toBe(true);
    expect(await setup(() => { throw awsError('NotFound', 404); }).provider.exists(KEY)).toBe(false);
    const d = setup(() => ({}));
    await d.provider.delete(KEY);
    expect(d.sent[0]).toBeInstanceOf(DeleteObjectCommand);
    expect(setup(() => ({})).sent).toEqual([]);
    expect(HeadObjectCommand).toBeDefined();
  });

  it('turns permission and network failures into retryable StorageUnavailableError without leaking bucket or key', async () => {
    for (const run of [
      (p: S3StorageProvider) => p.put(KEY, Buffer.from('a'), { contentType: 'application/pdf' }),
      (p: S3StorageProvider) => p.get(KEY),
      (p: S3StorageProvider) => p.delete(KEY),
      (p: S3StorageProvider) => p.exists(KEY),
    ]) {
      const err = await run(setup(() => { throw awsError('AccessDenied', 403); }).provider).catch((e) => e);
      expect(err).toBeInstanceOf(StorageUnavailableError);
      expect(String(err.message)).not.toMatch(/secret-bucket|patient-documents/);
    }
  });

  it('rejects keys that are not server-generated before any request is made', async () => {
    const { provider, sent } = setup(() => ({}));
    for (const bad of ['../etc/passwd', '/abs/key.pdf', 'a/../b/c.pdf', 'Patient Name/file.pdf', 'a/b.c/d.pdf', 'x.pdf', '']) {
      await expect(provider.get(bad)).rejects.toBeInstanceOf(InvalidStorageKeyError);
      await expect(provider.put(bad, Buffer.from('a'), { contentType: 'application/pdf' })).rejects.toBeInstanceOf(InvalidStorageKeyError);
    }
    expect(sent).toEqual([]);
  });
});
