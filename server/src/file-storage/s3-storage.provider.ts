import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import {
  InvalidStorageKeyError,
  STORAGE_KEY_PATTERN,
  StorageObjectNotFoundError,
  StorageProvider,
  StorageUnavailableError,
} from './storage-provider';

const isMissing = (err: unknown) => {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404;
};

/**
 * AWS S3 adapter. The bucket is private; every read goes through the API after its own authorization check,
 * so no object URL is ever handed out. Credentials come from the SDK's default provider chain (the EC2 instance
 * role in production) — nothing is configured here. All traffic uses HTTPS (the SDK default) and objects are
 * written with SSE-S3 (AES256). No ACLs are used. Keys are server-generated UUID paths with no personal data.
 */
export class S3StorageProvider implements StorageProvider {
  readonly name = 's3';

  constructor(
    private readonly bucket: string,
    region: string,
    private readonly client: Pick<S3Client, 'send'> = new S3Client({ region }),
  ) {}

  async put(key: string, data: Buffer, opts: { contentType: string }): Promise<void> {
    this.assertKey(key);
    try {
      // A single PutObject is atomic: readers see the whole object or none.
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: data,
          ContentType: opts.contentType,
          ContentLength: data.length,
          ServerSideEncryption: 'AES256',
        }),
      );
    } catch (err) {
      throw this.unavailable('write', err);
    }
  }

  async get(key: string) {
    this.assertKey(key);
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!(out.Body instanceof Readable)) throw new Error('S3 returned no readable body');
      return { stream: out.Body, sizeBytes: out.ContentLength ?? 0 };
    } catch (err) {
      if (isMissing(err)) throw new StorageObjectNotFoundError(key);
      throw this.unavailable('read', err);
    }
  }

  async delete(key: string): Promise<void> {
    this.assertKey(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })); // idempotent in S3
    } catch (err) {
      throw this.unavailable('delete', err);
    }
  }

  async exists(key: string): Promise<boolean> {
    this.assertKey(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (err) {
      if (isMissing(err)) return false;
      throw this.unavailable('stat', err);
    }
  }

  private assertKey(key: string) {
    if (typeof key !== 'string' || !STORAGE_KEY_PATTERN.test(key)) throw new InvalidStorageKeyError('Invalid storage key');
  }

  // Only the error name is kept: S3 messages can echo bucket and key, and nothing here should reach a response.
  private unavailable(op: string, err: unknown) {
    const name = (err as { name?: string })?.name ?? 'Error';
    return new StorageUnavailableError(`S3 ${op} failed (${name})`, { cause: err });
  }
}
