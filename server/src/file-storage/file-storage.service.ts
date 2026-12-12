import { GoneException, Inject, Injectable, Logger } from '@nestjs/common';
import { FileCategory, StoredFile, StoredFileStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

// Key prefix per category. Keys never contain user input or personal data.
const CATEGORY_PREFIX: Record<FileCategory, string> = {
  DOCTOR_PHOTO: 'doctor-photos',
  DOCTOR_SIGNATURE: 'doctor-signatures',
  DOCTOR_REGISTRATION_CERTIFICATE: 'doctor-certificates',
  PATIENT_SUPPORTING_DOCUMENT: 'patient-documents',
  PATIENT_TEST_RESULT: 'patient-test-results',
  PATIENT_LIBRARY_DOCUMENT: 'patient-library',
  DOCTOR_GENERATED_DOCUMENT: 'doctor-generated',
  MONTHLY_REPORT_ARCHIVE: 'monthly-reports',
};

/**
 * Generic file plumbing shared by every feature that stores files: object keys, writing and reading objects,
 * and the two-step deletion that keeps storage and metadata consistent.
 *
 * Deletion protocol (storage and the database cannot share a transaction):
 *   1. In the business transaction: unlink the file and mark its metadata PENDING_DELETION.
 *   2. After commit: delete the storage object, then the metadata row (purge()).
 *   If step 2 fails, the row stays PENDING_DELETION and a later purge retries it — no orphans, no data loss.
 */
@Injectable()
export class FileStorageService {
  private readonly logger = new Logger(FileStorageService.name);

  constructor(
    @Inject(STORAGE_PROVIDER) private readonly provider: StorageProvider,
    private readonly prisma: PrismaService,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }

  /** Write an object under a fresh, random key. Throws StorageUnavailableError on failure. */
  async putObject(category: FileCategory, data: Buffer, extension: string, contentType: string): Promise<string> {
    const key = this.reserveKey(category, extension);
    await this.provider.put(key, data, { contentType });
    return key;
  }

  /**
   * A fresh random key, without writing anything — for callers that must record the key BEFORE the upload so an
   * interrupted upload can be cleaned up later (monthly archives). Write it with putAt().
   */
  reserveKey(category: FileCategory, extension: string): string {
    const now = new Date();
    return [CATEGORY_PREFIX[category], String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'), `${randomUUID()}.${extension}`].join('/');
  }

  /** Write to a key obtained from reserveKey() (server-generated, validated by the provider). */
  async putAt(key: string, data: Buffer, contentType: string): Promise<void> {
    await this.provider.put(key, data, { contentType });
  }

  /** Remove an object that has no metadata row (an orphan of an interrupted write). Idempotent. */
  async removeOrphan(key: string): Promise<void> {
    await this.provider.delete(key);
  }

  /**
   * Open a stored file for reading. A file deleted under a retention policy (or awaiting deletion) is never served,
   * whichever endpoint asks — 410 Gone, so clients can tell "removed" from "not found".
   */
  openObject(file: Pick<StoredFile, 'storageKey' | 'storageProvider' | 'status'>): Promise<{ stream: Readable; sizeBytes: number }> {
    if (file.status !== StoredFileStatus.ACTIVE) {
      throw new GoneException({ code: 'FILE_DELETED', message: 'This file is no longer available.' });
    }
    this.assertSameProvider(file.storageProvider);
    return this.provider.get(file.storageKey);
  }

  /** Compensating cleanup for an object whose metadata was never committed. Never throws. */
  async discardObject(key: string): Promise<void> {
    try {
      await this.provider.delete(key);
    } catch (err) {
      // The object is orphaned (no metadata points at it). Logged for operations; key contains no personal data.
      this.logger.error(`Could not remove uncommitted object ${key}`, err as Error);
    }
  }

  /** Step 1 of deletion — call inside the business transaction. */
  async markForDeletion(tx: PrismaTx, fileIds: string[]): Promise<void> {
    if (fileIds.length === 0) return;
    await tx.storedFile.updateMany({
      where: { id: { in: fileIds } },
      data: { status: StoredFileStatus.PENDING_DELETION, deletionRequestedAt: new Date() },
    });
  }

  /**
   * Step 2 of deletion — call after commit. Removes the objects, then their metadata.
   * Best effort: failures are logged and the rows stay PENDING_DELETION for the next purge.
   * Returns how many files were fully removed.
   */
  async purge(fileIds: string[]): Promise<number> {
    if (fileIds.length === 0) return 0;
    const files = await this.prisma.storedFile.findMany({
      where: { id: { in: fileIds }, status: StoredFileStatus.PENDING_DELETION },
    });
    let removed = 0;
    for (const file of files) {
      try {
        if (file.storageProvider === this.provider.name) await this.provider.delete(file.storageKey);
        else throw new Error(`File ${file.id} is held by provider "${file.storageProvider}", not "${this.provider.name}"`);
        await this.prisma.storedFile.delete({ where: { id: file.id } });
        removed++;
      } catch (err) {
        this.logger.warn(`Deletion of file ${file.id} deferred: ${(err as Error).message}`);
      }
    }
    return removed;
  }

  /**
   * Retention deletion (Phase 13): remove the storage object but KEEP the metadata row (the caller tombstones it as
   * DELETED). Idempotent — an object that is already gone counts as removed. Returns whether the object is now absent
   * (verified with the provider).
   */
  async removeObjectKeepRecord(file: Pick<StoredFile, 'storageKey' | 'storageProvider'>): Promise<boolean> {
    this.assertSameProvider(file.storageProvider);
    await this.provider.delete(file.storageKey);
    return !(await this.provider.exists(file.storageKey));
  }

  /** Whether the storage object still exists (deletion recovery). */
  async objectExists(file: Pick<StoredFile, 'storageKey' | 'storageProvider'>): Promise<boolean> {
    this.assertSameProvider(file.storageProvider);
    return this.provider.exists(file.storageKey);
  }

  /** Retry every pending deletion (for the scheduler in a later phase, and for operations). */
  async purgeAllPending(limit = 500): Promise<number> {
    const pending = await this.prisma.storedFile.findMany({
      where: { status: StoredFileStatus.PENDING_DELETION },
      orderBy: { deletionRequestedAt: 'asc' },
      select: { id: true },
      take: limit,
    });
    return this.purge(pending.map((f) => f.id));
  }

  private assertSameProvider(providerName: string): void {
    if (providerName !== this.provider.name) {
      throw new Error(`File is held by storage provider "${providerName}", but "${this.provider.name}" is configured`);
    }
  }
}
