import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileCategory, StoredFile, StoredFileStatus, UserRole } from '@prisma/client';
import type { Readable } from 'node:stream';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import type { Env } from '../config/env';
import { FileStorageService } from '../file-storage/file-storage.service';
import { VERIFIABLE_TYPES, VerifiableMimeType } from '../file-storage/file-types';
import { IncomingFile, UploadPolicy, UploadRejectedError, validateUpload } from '../file-storage/file-validation';
import { StorageObjectNotFoundError, StorageUnavailableError } from '../file-storage/storage-provider';
import { PrismaService } from '../prisma/prisma.service';

export type DoctorFileKind = 'photo' | 'signature' | 'certificate';

interface KindSpec {
  category: FileCategory;
  pointer: 'photoFileId' | 'signatureFileId' | 'registrationCertificateFileId';
  column: 'photo_file_id' | 'signature_file_id' | 'registration_certificate_file_id';
  relation: 'photoFile' | 'signatureFile' | 'registrationCertificateFile';
  label: string;
  envPrefix: 'DOCTOR_PHOTO' | 'DOCTOR_SIGNATURE' | 'DOCTOR_CERTIFICATE';
  audit: { uploaded: AuditAction; replaced: AuditAction; deleted: AuditAction; viewedByStaff: AuditAction };
}

const KINDS: Record<DoctorFileKind, KindSpec> = {
  photo: {
    category: FileCategory.DOCTOR_PHOTO,
    pointer: 'photoFileId',
    column: 'photo_file_id',
    relation: 'photoFile',
    label: 'photo',
    envPrefix: 'DOCTOR_PHOTO',
    audit: {
      uploaded: AuditAction.DOCTOR_PHOTO_UPLOADED,
      replaced: AuditAction.DOCTOR_PHOTO_REPLACED,
      deleted: AuditAction.DOCTOR_PHOTO_DELETED,
      viewedByStaff: AuditAction.DOCTOR_PHOTO_VIEWED_BY_STAFF,
    },
  },
  certificate: {
    category: FileCategory.DOCTOR_REGISTRATION_CERTIFICATE,
    pointer: 'registrationCertificateFileId',
    column: 'registration_certificate_file_id',
    relation: 'registrationCertificateFile',
    label: 'registration certificate',
    envPrefix: 'DOCTOR_CERTIFICATE',
    audit: {
      uploaded: AuditAction.DOCTOR_CERTIFICATE_UPLOADED,
      replaced: AuditAction.DOCTOR_CERTIFICATE_REPLACED,
      deleted: AuditAction.DOCTOR_CERTIFICATE_DELETED,
      viewedByStaff: AuditAction.DOCTOR_CERTIFICATE_VIEWED_BY_STAFF,
    },
  },
  signature: {
    category: FileCategory.DOCTOR_SIGNATURE,
    pointer: 'signatureFileId',
    column: 'signature_file_id',
    relation: 'signatureFile',
    label: 'signature',
    envPrefix: 'DOCTOR_SIGNATURE',
    audit: {
      uploaded: AuditAction.DOCTOR_SIGNATURE_UPLOADED,
      replaced: AuditAction.DOCTOR_SIGNATURE_REPLACED,
      deleted: AuditAction.DOCTOR_SIGNATURE_DELETED,
      viewedByStaff: AuditAction.DOCTOR_SIGNATURE_VIEWED_BY_STAFF,
    },
  },
};

/** Public metadata for a doctor's file. Never includes the storage key, provider or checksum. */
export interface DoctorFileView {
  kind: DoctorFileKind;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export const toDoctorFileView = (kind: DoctorFileKind, f: StoredFile): DoctorFileView => ({
  kind,
  mimeType: f.mimeType,
  sizeBytes: f.sizeBytes,
  uploadedAt: f.uploadedAt.toISOString(),
});

/**
 * A doctor's own profile photo and signature (REG-01 fields). The doctor is always the authenticated
 * caller — there is no doctor id in the API, so one doctor can never reach another doctor's files.
 * The signature is an uploaded image of the doctor's signature, not a verified digital signature.
 */
@Injectable()
export class DoctorFilesService {
  private readonly logger = new Logger(DoctorFilesService.name);
  private readonly policies: Record<DoctorFileKind, UploadPolicy | null>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
  ) {
    const policyFor = (prefix: KindSpec['envPrefix']): UploadPolicy | null => {
      const allowedTypes = config.get(`${prefix}_ALLOWED_TYPES`, { infer: true }) as VerifiableMimeType[] | undefined;
      const maxBytes = config.get(`${prefix}_MAX_BYTES`, { infer: true }) as number | undefined;
      return allowedTypes && maxBytes ? { allowedTypes, maxBytes } : null;
    };
    this.policies = { photo: policyFor('DOCTOR_PHOTO'), signature: policyFor('DOCTOR_SIGNATURE'), certificate: policyFor('DOCTOR_CERTIFICATE') };
    for (const kind of Object.keys(this.policies) as DoctorFileKind[]) {
      if (!this.policies[kind]) {
        this.logger.warn(
          `Doctor ${kind} uploads are DISABLED: set ${KINDS[kind].envPrefix}_ALLOWED_TYPES and ` +
            `${KINDS[kind].envPrefix}_MAX_BYTES (pending client decision OI-13).`,
        );
      }
    }
  }


  /** Upload or replace the doctor's photo/signature. Returns the new file's metadata. */
  async upload(
    doctorId: string,
    kind: DoctorFileKind,
    file: IncomingFile | undefined,
    ctx: RequestContext,
  ): Promise<DoctorFileView & { replaced: boolean }> {
    const spec = KINDS[kind];
    const policy = this.policies[kind];
    if (!policy) {
      throw new ServiceUnavailableException({
        code: 'UPLOAD_POLICY_NOT_CONFIGURED',
        message: `${capitalise(spec.label)} uploads are not enabled yet.`,
      });
    }
    if (!file) {
      throw new BadRequestException({
        code: 'FILE_REQUIRED',
        message: 'Attach the file as multipart/form-data in a field named "file".',
      });
    }

    let validated;
    try {
      validated = validateUpload(file, policy);
    } catch (err) {
      if (err instanceof UploadRejectedError) {
        const body = { code: err.code, message: err.message };
        throw err.code === 'FILE_TOO_LARGE' ? new PayloadTooLargeException(body) : new BadRequestException(body);
      }
      throw err;
    }

    // 1. Store the object first. Nothing points at it yet, so a failure here changes nothing.
    let key: string;
    try {
      key = await this.storage.putObject(spec.category, validated.buffer, validated.storageExtension, validated.mimeType);
    } catch (err) {
      throw this.storageError(err);
    }

    // 2. Swap the doctor's pointer in one transaction (row lock serialises concurrent uploads).
    let result: { created: StoredFile; previousId: string | null };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const previousId = await this.lockAndReadPointer(tx, doctorId, spec);
        const created = await tx.storedFile.create({
          data: {
            category: spec.category,
            storageProvider: this.storage.providerName,
            storageKey: key,
            mimeType: validated.mimeType,
            sizeBytes: validated.sizeBytes,
            sha256: validated.sha256,
            doctorId,
          },
        });
        await tx.doctor.update({ where: { id: doctorId }, data: { [spec.pointer]: created.id } });
        if (previousId) await this.storage.markForDeletion(tx, [previousId]);
        await this.audit.record(
          {
            action: previousId ? spec.audit.replaced : spec.audit.uploaded,
            actorRole: UserRole.DOCTOR,
            actorId: doctorId,
            targetType: 'Doctor',
            targetId: doctorId,
            metadata: {
              fileId: created.id,
              previousFileId: previousId,
              mimeType: created.mimeType,
              sizeBytes: created.sizeBytes,
              sha256: created.sha256,
            },
            ipAddress: ctx.ipAddress,
          },
          tx,
        );
        return { created, previousId };
      });
    } catch (err) {
      // Compensate: the metadata was never committed, so the stored object must not linger.
      await this.storage.discardObject(key);
      throw err;
    }

    // 3. Only now remove the old file. If this fails it stays PENDING_DELETION and is retried later.
    if (result.previousId) await this.storage.purge([result.previousId]);

    return { ...toDoctorFileView(kind, result.created), replaced: !!result.previousId };
  }

  /** Open a doctor's photo/signature for streaming (the doctor's own, or via openForStaff). */
  async open(
    doctorId: string,
    kind: DoctorFileKind,
  ): Promise<{ file: StoredFile; stream: Readable; sizeBytes: number; extension: string }> {
    const spec = KINDS[kind];
    const doctor = await this.prisma.doctor.findFirst({
      where: { id: doctorId, deletedAt: null },
      include: { [spec.relation]: true },
    });
    if (!doctor) throw new NotFoundException('Doctor not found');
    const file = (doctor as unknown as Record<string, StoredFile | null>)[spec.relation] ?? null;
    if (!file || file.status !== StoredFileStatus.ACTIVE) throw this.notFound(spec);

    try {
      const { stream, sizeBytes } = await this.storage.openObject(file);
      const extension = VERIFIABLE_TYPES[file.mimeType as VerifiableMimeType]?.storageExtension ?? 'bin';
      return { file, stream, sizeBytes, extension };
    } catch (err) {
      if (err instanceof StorageObjectNotFoundError) {
        // Metadata says the file exists but storage does not have it — an integrity problem worth an alert.
        this.logger.error(`Stored file ${file.id} (${spec.label} of doctor ${doctorId}) is missing from storage`);
        throw this.notFound(spec);
      }
      throw this.storageError(err);
    }
  }

  /**
   * Read-only access for the backend team (verifier / owner), e.g. to compare the photo and signature with the
   * NMC record. Every view is audited, because a signature image is sensitive. Staff can never upload,
   * replace or delete a doctor's files.
   */
  async openForStaff(
    doctorId: string,
    kind: DoctorFileKind,
    staff: { id: string; role: UserRole },
    ctx: RequestContext,
  ): Promise<{ file: StoredFile; stream: Readable; sizeBytes: number; extension: string }> {
    const opened = await this.open(doctorId, kind);
    try {
      await this.audit.record({
        action: KINDS[kind].audit.viewedByStaff,
        actorRole: staff.role,
        actorId: staff.id,
        targetType: 'Doctor',
        targetId: doctorId,
        metadata: { fileId: opened.file.id },
        ipAddress: ctx.ipAddress,
      });
    } catch (err) {
      opened.stream.destroy(); // no audit entry → no access
      throw err;
    }
    return opened;
  }

  /** Delete the doctor's photo/signature. */
  async remove(doctorId: string, kind: DoctorFileKind, ctx: RequestContext): Promise<void> {
    const spec = KINDS[kind];
    const removedId = await this.prisma.$transaction(async (tx) => {
      const currentId = await this.lockAndReadPointer(tx, doctorId, spec);
      if (!currentId) throw this.notFound(spec);
      await tx.doctor.update({ where: { id: doctorId }, data: { [spec.pointer]: null } });
      await this.storage.markForDeletion(tx, [currentId]);
      await this.audit.record(
        {
          action: spec.audit.deleted,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Doctor',
          targetId: doctorId,
          metadata: { fileId: currentId },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return currentId;
    });
    await this.storage.purge([removedId]);
  }

  private async lockAndReadPointer(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    doctorId: string,
    spec: KindSpec,
  ): Promise<string | null> {
    const rows = await tx.$queryRawUnsafe<{ file_id: string | null; deleted_at: Date | null }[]>(
      `SELECT "${spec.column}" AS file_id, deleted_at FROM doctors WHERE id = $1::uuid FOR UPDATE`,
      doctorId,
    );
    if (rows.length === 0 || rows[0].deleted_at) throw new NotFoundException('Doctor not found');
    return rows[0].file_id;
  }

  private notFound(spec: KindSpec) {
    return new NotFoundException({ code: 'FILE_NOT_FOUND', message: `No ${spec.label} has been uploaded.` });
  }

  private storageError(err: unknown) {
    if (err instanceof StorageUnavailableError) {
      this.logger.error(err.message, (err.cause as Error | undefined)?.stack);
      return new ServiceUnavailableException({
        code: 'STORAGE_UNAVAILABLE',
        message: 'File storage is temporarily unavailable. Please try again shortly.',
      });
    }
    return err;
  }
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
