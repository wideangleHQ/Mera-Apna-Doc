import { Inject, Injectable, Logger } from '@nestjs/common';
import { FileCategory, StoredFile, StoredFileStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

// Key prefix per category. Keys never contain user input or personal data.
const CATEGORY_PREFIX: Record<FileCategory, string> = {
  DOCTOR_PHOTO: 'doctor-photos',
  DOCTOR_SIGNATURE: 'doctor-signatures',
  PATIENT_SUPPORTING_DOCUMENT: 'patient-documents',
  PATIENT_TEST_RESULT: 'patient-test-results',
  PATIENT_LIBRARY_DOCUMENT: 'patient-library',
  DOCTOR_GENERATED_DOCUMENT: 'doctor-generated',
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
    const now = new Date();
    const key = [
      CATEGORY_PREFIX[category],
      String(now.getUTCFullYear()),
      String(now.getUTCMonth() + 1).padStart(2, '0'),
      `${randomUUID()}.${extension}`,
    ].join('/');
    await this.provider.put(key, data, { contentType });
    return key;
  }

  /** Open a stored file for reading. */
  openObject(file: Pick<StoredFile, 'storageKey' | 'storageProvider'>): Promise<{ stream: Readable; sizeBytes: number }> {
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
