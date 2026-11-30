import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  InvalidStorageKeyError,
  StorageObjectNotFoundError,
  StorageProvider,
  StorageUnavailableError,
} from './storage-provider';

// Server-generated keys only: lower-case segments of [a-z0-9-], a final segment with one extension.
// No dots in directories, no "..", no absolute paths, no backslashes.
const KEY_PATTERN = /^[a-z0-9-]+(\/[a-z0-9-]+)*\/[a-z0-9-]+\.[a-z0-9]+$/;

/**
 * Development adapter: stores objects as files under STORAGE_LOCAL_DIR.
 * Refused in production by config validation (no redundancy, no backups, single server).
 */
export class LocalStorageProvider implements StorageProvider {
  readonly name = 'local';
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = path.resolve(rootDir);
  }

  // contentType is not needed on disk: the verified type is kept in the file's metadata.
  async put(key: string, data: Buffer, _opts?: { contentType: string }): Promise<void> {
    const target = this.resolve(key);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(temp, data, { flag: 'wx' });
      await rename(temp, target); // atomic on the same volume: readers see all or nothing
    } catch (err) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw new StorageUnavailableError(`Local storage write failed for ${key}`, { cause: err });
    }
  }

  async get(key: string) {
    const target = this.resolve(key);
    try {
      const handle = await open(target, 'r'); // fail now (not mid-stream) if missing
      const { size } = await handle.stat();
      return { stream: handle.createReadStream(), sizeBytes: size }; // closes the handle when done
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new StorageObjectNotFoundError(key);
      throw new StorageUnavailableError(`Local storage read failed for ${key}`, { cause: err });
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await rm(this.resolve(key), { force: true });
    } catch (err) {
      if (err instanceof InvalidStorageKeyError) throw err;
      throw new StorageUnavailableError(`Local storage delete failed for ${key}`, { cause: err });
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      return (await stat(this.resolve(key))).isFile();
    } catch (err) {
      if (err instanceof InvalidStorageKeyError) throw err;
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw new StorageUnavailableError(`Local storage stat failed for ${key}`, { cause: err });
    }
  }

  /** Map a key to a path, guaranteeing it stays inside the storage root (path-traversal defence in depth). */
  private resolve(key: string): string {
    if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw new InvalidStorageKeyError(`Invalid storage key`);
    const resolved = path.resolve(this.root, ...key.split('/'));
    if (!resolved.startsWith(this.root + path.sep)) throw new InvalidStorageKeyError(`Invalid storage key`);
    return resolved;
  }
}
