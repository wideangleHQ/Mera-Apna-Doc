import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConsultationDocumentKind,
  ConsultationStatus,
  DocumentCategory,
  DocumentSource,
  DocumentStatus,
  FileCategory,
  Notification,
  Prisma,
  StoredFile,
  StoredFileStatus,
  UserRole,
} from '@prisma/client';
import type { Readable } from 'node:stream';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import type { Env } from '../config/env';
import { CONTENT_CHECKER, ContentChecker } from '../consultations/content-checker';
import { ConsultationLifecycleService, isClosed } from '../consultations/consultation-lifecycle.service';
import { FileStorageService } from '../file-storage/file-storage.service';
import { VERIFIABLE_TYPES, VerifiableMimeType } from '../file-storage/file-types';
import { IncomingFile, UploadPolicy, UploadRejectedError, ValidatedFile, validateUpload } from '../file-storage/file-validation';
import { StorageObjectNotFoundError, StorageUnavailableError } from '../file-storage/storage-provider';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { evaluateDocumentAccess } from './document-access.policy';

export type DocumentSort = 'newest' | 'oldest' | 'title_asc' | 'title_desc';

export interface DocumentListQuery {
  category?: DocumentCategory;
  familyMemberId?: string;
  self?: boolean;
  consultationId?: string;
  from?: Date;
  to?: Date;
  q?: string;
  sort?: DocumentSort;
  page: number;
  pageSize: number;
}

const documentNotFound = () => new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });

const LIST_INCLUDE = {
  familyMember: { select: { id: true, name: true } },
  // Versions only grow, so the highest version is the current one.
  versions: { orderBy: { versionNo: 'desc' }, take: 1, include: { storedFile: true } },
} satisfies Prisma.PatientDocumentInclude;

const DETAIL_INCLUDE = {
  familyMember: { select: { id: true, name: true } },
  versions: {
    orderBy: { versionNo: 'desc' },
    include: {
      storedFile: true,
      consultationShares: { select: { consultationId: true, createdAt: true, consultation: { select: { publicId: true, status: true } } } },
    },
  },
} satisfies Prisma.PatientDocumentInclude;

type ListRow = Prisma.PatientDocumentGetPayload<{ include: typeof LIST_INCLUDE }>;
type DetailRow = Prisma.PatientDocumentGetPayload<{ include: typeof DETAIL_INCLUDE }>;

/**
 * The patient's own document library (Phase 8): upload, list/filter, details, download, replace (versioned),
 * rename/recategorise, logical delete, and share a version into one of their consultations.
 *
 * Reuses the shared plumbing: validateUpload (content-based type detection), FileStorageService (private objects,
 * generated keys, compensation), the content checker and the consultation row lock. Consultation documents and test
 * results (Phase 7) keep their own model; sharing creates a ConsultationDocument that points at the SAME stored file.
 *
 * Doctors never reach this library: they see only what is shared into their consultation (document-access.policy).
 */
@Injectable()
export class PatientDocumentsService {
  private readonly logger = new Logger(PatientDocumentsService.name);
  private readonly policy: UploadPolicy | null;
  private readonly maxLibraryDocuments: number;
  private readonly maxPerConsultation: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly lifecycle: ConsultationLifecycleService,
    @Inject(CONTENT_CHECKER) private readonly checker: ContentChecker,
    private readonly config: ConfigService<Env, true>,
  ) {
    const types = config.get('PATIENT_DOCUMENT_ALLOWED_TYPES', { infer: true });
    const max = config.get('PATIENT_DOCUMENT_MAX_BYTES', { infer: true });
    this.policy = types && max ? { allowedTypes: types, maxBytes: max } : null;
    this.maxLibraryDocuments = config.get('PATIENT_LIBRARY_MAX_DOCUMENTS', { infer: true });
    this.maxPerConsultation = config.get('PATIENT_DOCUMENTS_PER_CONSULTATION', { infer: true });
  }

  // ================================================================================================= upload

  async upload(
    patientId: string,
    file: IncomingFile | undefined,
    input: { category: DocumentCategory; title?: string | null; familyMemberId?: string | null; consultationId?: string | null },
    ctx: RequestContext,
  ) {
    const validated = this.validate(file);
    const familyMemberId = input.familyMemberId ?? null;
    if (familyMemberId) await this.assertFamilyMember(patientId, familyMemberId);
    // Fail fast (before storing anything) on an invalid consultation; re-checked under the lock below.
    if (input.consultationId) await this.assertShareable(this.prisma, patientId, input.consultationId, familyMemberId);
    const contentCheck = await this.checker.check({ buffer: validated.buffer, mimeType: validated.mimeType });

    const key = await this.put(FileCategory.PATIENT_LIBRARY_DOCUMENT, validated);
    const outbox: Notification[] = [];
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // Serialise uploads per account: duplicate detection and the library cap cannot race.
        await tx.$queryRaw`SELECT id FROM patients WHERE id = ${patientId}::uuid FOR UPDATE`;
        const duplicate = await tx.patientDocument.findFirst({
          where: { patientId, familyMemberId, status: DocumentStatus.ACTIVE, versions: { some: { storedFile: { sha256: validated.sha256 } } } },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException({
            code: 'DUPLICATE_DOCUMENT',
            message: 'This file is already in your documents.',
            details: { existingDocumentId: duplicate.id },
          });
        }
        const count = await tx.patientDocument.count({ where: { patientId, status: DocumentStatus.ACTIVE } });
        if (count >= this.maxLibraryDocuments) {
          throw new ConflictException({ code: 'DOCUMENT_LIMIT_REACHED', message: `You can keep at most ${this.maxLibraryDocuments} documents.` });
        }
        const stored = await this.createStoredFile(tx, key, validated, patientId);
        const doc = await tx.patientDocument.create({
          data: {
            patientId,
            familyMemberId,
            source: DocumentSource.PATIENT_UPLOAD,
            category: input.category,
            title: input.title?.trim() || validated.originalName,
            createdByRole: UserRole.PATIENT,
            createdById: patientId,
            versions: {
              create: { versionNo: 1, storedFileId: stored.id, uploadedByRole: UserRole.PATIENT, uploadedById: patientId, contentCheck },
            },
          },
          include: { versions: true },
        });
        await this.audit.record(
          {
            action: AuditAction.PATIENT_DOCUMENT_UPLOADED,
            actorRole: UserRole.PATIENT,
            actorId: patientId,
            targetType: 'PatientDocument',
            targetId: doc.id,
            metadata: {
              category: doc.category,
              familyMemberId,
              fileId: stored.id,
              mimeType: stored.mimeType,
              sizeBytes: stored.sizeBytes,
              sha256: stored.sha256,
              contentCheck,
            },
            ipAddress: ctx.ipAddress,
          },
          tx,
        );
        if (input.consultationId) {
          await this.shareVersion(tx, patientId, doc.id, doc.versions[0].id, input.consultationId, familyMemberId, ctx, outbox);
        }
        return doc.id;
      });
      this.notifications.publish(outbox);
      return this.get(patientId, result);
    } catch (err) {
      await this.storage.discardObject(key);
      throw err;
    }
  }

  // ================================================================================================= read

  async list(patientId: string, q: DocumentListQuery) {
    const where: Prisma.PatientDocumentWhereInput = {
      patientId,
      status: DocumentStatus.ACTIVE,
      ...(q.category ? { category: q.category } : {}),
      ...(q.familyMemberId ? { familyMemberId: q.familyMemberId } : {}),
      ...(q.self ? { familyMemberId: null } : {}),
      ...(q.consultationId ? { versions: { some: { consultationShares: { some: { consultationId: q.consultationId } } } } } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const orderBy: Prisma.PatientDocumentOrderByWithRelationInput[] =
      q.sort === 'oldest'
        ? [{ createdAt: 'asc' }]
        : q.sort === 'title_asc'
          ? [{ title: 'asc' }]
          : q.sort === 'title_desc'
            ? [{ title: 'desc' }]
            : [{ createdAt: 'desc' }];
    const [rows, total] = await Promise.all([
      this.prisma.patientDocument.findMany({
        where,
        include: LIST_INCLUDE,
        orderBy: [...orderBy, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.patientDocument.count({ where }),
    ]);
    return { items: rows.map(summaryView), page: q.page, pageSize: q.pageSize, total };
  }

  async get(patientId: string, documentId: string) {
    const doc = await this.prisma.patientDocument.findFirst({
      where: { id: documentId, patientId, status: DocumentStatus.ACTIVE },
      include: DETAIL_INCLUDE,
    });
    if (!doc) throw documentNotFound();
    return detailView(doc);
  }

  /** Stream the current (or a given) version. Patient library access does not expire (document-access.policy). */
  async openFile(patientId: string, documentId: string, versionNo?: number, ctx?: RequestContext) {
    const doc = await this.prisma.patientDocument.findFirst({
      where: { id: documentId, patientId, status: DocumentStatus.ACTIVE },
      include: { consultation: { select: { status: true, closedAt: true } } },
    });
    if (!doc) throw documentNotFound();
    const context = doc.source === DocumentSource.DOCTOR_GENERATED ? 'DOCTOR_GENERATED' : 'PATIENT_LIBRARY';
    // Doctor-generated: window from generation = the newest version's creation (RET-05 decision).
    const generated = context === 'DOCTOR_GENERATED'
      ? await this.prisma.patientDocumentVersion.findFirst({ where: { documentId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
      : null;
    const decision = evaluateDocumentAccess(
      context,
      'PATIENT',
      doc.consultation,
      { doctorAfterClosureDays: 0, patientGeneratedDays: this.generatedAccessDays, timeZone: this.config.get('DAY_BOUNDARY_TIMEZONE', { infer: true }) },
      new Date(),
      generated?.createdAt ?? null,
    );
    if (!decision.allowed) {
      throw new ConflictException({ code: 'DOCUMENT_ACCESS_EXPIRED', message: 'This document is no longer available.' });
    }
    const version = await this.prisma.patientDocumentVersion.findFirst({
      where: { documentId, versionNo: versionNo ?? doc.currentVersion },
      include: { storedFile: true },
    });
    if (!version) throw new NotFoundException({ code: 'DOCUMENT_VERSION_NOT_FOUND', message: 'That version does not exist.' });
    const opened = await this.open(version.storedFile, `${doc.id.slice(0, 8)}-v${version.versionNo}`);
    await this.audit.recordSafely({
      action: AuditAction.DOCUMENT_VIEWED, actorRole: UserRole.PATIENT, actorId: patientId, targetType: 'PatientDocument',
      targetId: doc.id, metadata: { versionNo: version.versionNo }, ipAddress: ctx?.ipAddress,
    });
    return opened;
  }

  private get generatedAccessDays(): number {
    return this.config.get('PATIENT_GENERATED_DOCUMENT_ACCESS_DAYS', { infer: true });
  }

  // ================================================================================================= change

  /**
   * Replace the file (a new version). Old versions are kept; consultations it was shared into keep the version
   * they received. Optimistic concurrency: pass expectedVersion to refuse a replace based on a stale view.
   */
  async replace(patientId: string, documentId: string, file: IncomingFile | undefined, expectedVersion: number | undefined, ctx: RequestContext) {
    const validated = this.validate(file);
    await this.findOwnedActive(this.prisma, patientId, documentId); // fast 404 before storing anything
    const contentCheck = await this.checker.check({ buffer: validated.buffer, mimeType: validated.mimeType });
    const key = await this.put(FileCategory.PATIENT_LIBRARY_DOCUMENT, validated);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM patient_documents WHERE id = ${documentId}::uuid FOR UPDATE`;
        const doc = await this.findOwnedActive(tx, patientId, documentId);
        if (doc.source !== DocumentSource.PATIENT_UPLOAD) {
          throw new ConflictException({ code: 'DOCUMENT_NOT_REPLACEABLE', message: 'Documents created by your doctor cannot be replaced.' });
        }
        if (expectedVersion !== undefined && expectedVersion !== doc.currentVersion) {
          throw new ConflictException({
            code: 'VERSION_CONFLICT',
            message: 'This document was changed meanwhile. Reload it and try again.',
            details: { currentVersion: doc.currentVersion },
          });
        }
        const stored = await this.createStoredFile(tx, key, validated, patientId);
        const next = doc.currentVersion + 1;
        await tx.patientDocumentVersion.create({
          data: { documentId, versionNo: next, storedFileId: stored.id, uploadedByRole: UserRole.PATIENT, uploadedById: patientId, contentCheck },
        });
        await tx.patientDocument.update({ where: { id: documentId }, data: { currentVersion: next } });
        await this.audit.record(
          {
            action: AuditAction.PATIENT_DOCUMENT_REPLACED,
            actorRole: UserRole.PATIENT,
            actorId: patientId,
            targetType: 'PatientDocument',
            targetId: documentId,
            metadata: { fromVersion: doc.currentVersion, toVersion: next, fileId: stored.id, sha256: stored.sha256, sizeBytes: stored.sizeBytes, contentCheck },
            ipAddress: ctx.ipAddress,
          },
          tx,
        );
      });
    } catch (err) {
      // Nothing points at the new object: remove it, the document still shows the previous version.
      await this.storage.discardObject(key);
      throw err;
    }
    return this.get(patientId, documentId);
  }

  async updateMetadata(patientId: string, documentId: string, input: { category?: DocumentCategory; title?: string }, ctx: RequestContext) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM patient_documents WHERE id = ${documentId}::uuid FOR UPDATE`;
      const doc = await this.findOwnedActive(tx, patientId, documentId);
      const data: Prisma.PatientDocumentUpdateInput = {};
      if (input.category && input.category !== doc.category) data.category = input.category;
      if (input.title && input.title !== doc.title) data.title = input.title;
      if (Object.keys(data).length === 0) return;
      await tx.patientDocument.update({ where: { id: documentId }, data });
      await this.audit.record(
        {
          action: AuditAction.PATIENT_DOCUMENT_UPDATED,
          actorRole: UserRole.PATIENT,
          actorId: patientId,
          targetType: 'PatientDocument',
          targetId: documentId,
          metadata: { fields: Object.keys(data), category: input.category ?? null }, // titles may be sensitive: not logged
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
    });
    return this.get(patientId, documentId);
  }

  /**
   * Logical deletion: the document leaves the patient's library. Files and versions are KEPT — physical deletion is
   * a retention decision (Phase 13). Copies already shared into consultations remain part of those consultations.
   */
  async remove(patientId: string, documentId: string, ctx: RequestContext): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM patient_documents WHERE id = ${documentId}::uuid FOR UPDATE`;
      const doc = await tx.patientDocument.findFirst({ where: { id: documentId, patientId } });
      if (!doc) throw documentNotFound();
      if (doc.status === DocumentStatus.DELETED) {
        throw new ConflictException({ code: 'DOCUMENT_ALREADY_DELETED', message: 'This document has already been deleted.' });
      }
      if (doc.source !== DocumentSource.PATIENT_UPLOAD) {
        throw new ConflictException({ code: 'DOCUMENT_NOT_DELETABLE', message: 'Documents created by your doctor cannot be deleted.' });
      }
      await tx.patientDocument.update({
        where: { id: documentId },
        data: { status: DocumentStatus.DELETED, deletedAt: new Date(), deletedByRole: UserRole.PATIENT, deletedById: patientId },
      });
      await this.audit.record(
        {
          action: AuditAction.PATIENT_DOCUMENT_DELETED,
          actorRole: UserRole.PATIENT,
          actorId: patientId,
          targetType: 'PatientDocument',
          targetId: documentId,
          metadata: { versions: doc.currentVersion, physicalDeletion: 'DEFERRED_TO_RETENTION' },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
    });
  }

  /** Attach the current version to one of the patient's in-progress consultations for the same person. */
  async share(patientId: string, documentId: string, consultationId: string, ctx: RequestContext) {
    const outbox: Notification[] = [];
    const shared = await this.prisma.$transaction(async (tx) => {
      // Lock order: document, then consultation (inside shareVersion). Nothing locks them the other way round.
      await tx.$queryRaw`SELECT id FROM patient_documents WHERE id = ${documentId}::uuid FOR UPDATE`;
      const doc = await this.findOwnedActive(tx, patientId, documentId);
      const version = await tx.patientDocumentVersion.findFirstOrThrow({ where: { documentId, versionNo: doc.currentVersion } });
      return this.shareVersion(tx, patientId, doc.id, version.id, consultationId, doc.familyMemberId, ctx, outbox);
    });
    this.notifications.publish(outbox);
    return shared;
  }

  // ================================================================================================= helpers

  private async shareVersion(
    tx: Prisma.TransactionClient,
    patientId: string,
    documentId: string,
    versionId: string,
    consultationId: string,
    familyMemberId: string | null,
    ctx: RequestContext,
    outbox: Notification[],
  ) {
    await this.assertShareable(tx, patientId, consultationId, familyMemberId);
    const c = await this.lifecycle.lock(tx, consultationId);
    if (c.status === ConsultationStatus.NOT_ACTIVATED) {
      throw new ConflictException({ code: 'CONSULTATION_NOT_ACTIVE', message: 'This consultation starts once its payment is confirmed.' });
    }
    if (isClosed(c.status)) throw new ConflictException({ code: 'CONSULTATION_CLOSED', message: 'This consultation is closed.' });

    const already = await tx.consultationDocument.findFirst({ where: { consultationId, libraryVersionId: versionId }, select: { id: true } });
    if (already) {
      throw new ConflictException({
        code: 'ALREADY_SHARED',
        message: 'This version is already attached to that consultation.',
        details: { consultationDocumentId: already.id },
      });
    }
    if ((await tx.consultationDocument.count({ where: { consultationId } })) >= this.maxPerConsultation) {
      throw new ConflictException({ code: 'DOCUMENT_LIMIT_REACHED', message: `A consultation can have at most ${this.maxPerConsultation} files.` });
    }
    const version = await tx.patientDocumentVersion.findUniqueOrThrow({ where: { id: versionId } });
    const cd = await tx.consultationDocument.create({
      data: {
        consultationId,
        storedFileId: version.storedFileId, // same physical file — no copy
        libraryVersionId: versionId,
        kind: ConsultationDocumentKind.SUPPORTING,
        uploadedById: patientId,
        contentCheck: version.contentCheck,
      },
    });
    await this.lifecycle.recordEvent(tx, consultationId, 'DOCUMENT_UPLOADED', { role: 'PATIENT', id: patientId }, {
      data: { documentId: cd.id, kind: cd.kind, libraryDocumentId: documentId, versionNo: version.versionNo },
    });
    await this.audit.record(
      {
        action: AuditAction.PATIENT_DOCUMENT_SHARED,
        actorRole: UserRole.PATIENT,
        actorId: patientId,
        targetType: 'PatientDocument',
        targetId: documentId,
        metadata: { consultationId, consultationDocumentId: cd.id, versionNo: version.versionNo },
        ipAddress: ctx.ipAddress,
      },
      tx,
    );
    // Tell the doctor — at most one unread notice per consultation, so a batch of shares is one notification.
    const pending = await tx.notification.findFirst({
      where: {
        recipientRole: UserRole.DOCTOR,
        recipientId: c.doctorId,
        type: NotificationType.CONSULTATION_DOCUMENTS_ADDED,
        readAt: null,
        data: { path: ['consultationId'], equals: consultationId },
      },
      select: { id: true },
    });
    if (!pending) {
      outbox.push(
        ...(await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: c.doctorId }], {
          type: NotificationType.CONSULTATION_DOCUMENTS_ADDED,
          title: 'New documents from your patient',
          body: `The patient added documents to consultation ${c.publicId}.`,
          data: { consultationId, publicId: c.publicId },
        })),
      );
    }
    return { consultationId, consultationDocumentId: cd.id, versionNo: version.versionNo };
  }

  /** The consultation must be the patient's own and for the same person as the document. */
  private async assertShareable(db: Prisma.TransactionClient | PrismaService, patientId: string, consultationId: string, familyMemberId: string | null) {
    const c = await db.consultation.findFirst({ where: { id: consultationId, patientId }, select: { familyMemberId: true, status: true } });
    if (!c) throw new NotFoundException({ code: 'CONSULTATION_NOT_FOUND', message: 'Consultation not found.' });
    if (c.familyMemberId !== familyMemberId) {
      throw new ConflictException({
        code: 'PERSON_MISMATCH',
        message: 'This document belongs to a different person than the consultation.',
      });
    }
    if (c.status === ConsultationStatus.NOT_ACTIVATED) {
      throw new ConflictException({ code: 'CONSULTATION_NOT_ACTIVE', message: 'This consultation starts once its payment is confirmed.' });
    }
    if (isClosed(c.status)) throw new ConflictException({ code: 'CONSULTATION_CLOSED', message: 'This consultation is closed.' });
  }

  private async assertFamilyMember(patientId: string, familyMemberId: string) {
    const m = await this.prisma.familyMember.findFirst({ where: { id: familyMemberId, patientId, deletedAt: null }, select: { id: true } });
    if (!m) throw new NotFoundException({ code: 'FAMILY_MEMBER_NOT_FOUND', message: 'Family member not found.' });
  }

  private async findOwnedActive(db: Prisma.TransactionClient | PrismaService, patientId: string, documentId: string) {
    const doc = await db.patientDocument.findFirst({ where: { id: documentId, patientId } });
    if (!doc) throw documentNotFound();
    if (doc.status === DocumentStatus.DELETED) {
      throw new ConflictException({ code: 'DOCUMENT_DELETED', message: 'This document has been deleted.' });
    }
    return doc;
  }

  private validate(file: IncomingFile | undefined): ValidatedFile {
    if (!this.policy) {
      throw new ServiceUnavailableException({ code: 'UPLOAD_POLICY_NOT_CONFIGURED', message: 'Document uploads are not enabled yet.' });
    }
    if (!file) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach the file as multipart/form-data in a field named "file".' });
    }
    try {
      return validateUpload(file, this.policy);
    } catch (err) {
      if (err instanceof UploadRejectedError) {
        const body = { code: err.code, message: err.message };
        throw err.code === 'FILE_TOO_LARGE' ? new PayloadTooLargeException(body) : new BadRequestException(body);
      }
      throw err;
    }
  }

  private async put(category: FileCategory, v: ValidatedFile): Promise<string> {
    try {
      return await this.storage.putObject(category, v.buffer, v.storageExtension, v.mimeType);
    } catch (err) {
      if (err instanceof StorageUnavailableError) {
        throw new ServiceUnavailableException({ code: 'STORAGE_UNAVAILABLE', message: 'File storage is temporarily unavailable. Please try again.' });
      }
      throw err;
    }
  }

  private createStoredFile(tx: Prisma.TransactionClient, key: string, v: ValidatedFile, patientId: string) {
    return tx.storedFile.create({
      data: {
        category: FileCategory.PATIENT_LIBRARY_DOCUMENT,
        storageProvider: this.storage.providerName,
        storageKey: key,
        mimeType: v.mimeType,
        sizeBytes: v.sizeBytes,
        sha256: v.sha256,
        originalName: v.originalName,
        patientId,
      },
    });
  }

  private async open(file: StoredFile, label: string): Promise<{ stream: Readable; sizeBytes: number; mimeType: string; fileName: string }> {
    if (file.status !== StoredFileStatus.ACTIVE) throw documentNotFound();
    try {
      const { stream, sizeBytes } = await this.storage.openObject(file);
      const ext = VERIFIABLE_TYPES[file.mimeType as VerifiableMimeType]?.storageExtension ?? 'bin';
      return { stream, sizeBytes, mimeType: file.mimeType, fileName: `document-${label}.${ext}` };
    } catch (err) {
      if (err instanceof StorageObjectNotFoundError) {
        this.logger.error(`Stored file ${file.id} is missing from storage`);
        throw documentNotFound();
      }
      if (err instanceof StorageUnavailableError) {
        throw new ServiceUnavailableException({ code: 'STORAGE_UNAVAILABLE', message: 'File storage is temporarily unavailable. Please try again.' });
      }
      throw err;
    }
  }
}

// ================================================================================================= views

function fileView(f: StoredFile) {
  return { fileName: f.originalName ?? null, mimeType: f.mimeType, sizeBytes: f.sizeBytes };
}

function personView(d: { familyMember: { id: string; name: string } | null }) {
  return d.familyMember ? { type: 'FAMILY_MEMBER' as const, familyMemberId: d.familyMember.id, name: d.familyMember.name } : { type: 'SELF' as const, familyMemberId: null, name: null };
}

function summaryView(d: ListRow) {
  const v = d.versions[0];
  return {
    id: d.id,
    title: d.title,
    category: d.category,
    source: d.source,
    status: d.status,
    person: personView(d),
    currentVersion: d.currentVersion,
    ...fileView(v.storedFile),
    needsRelevanceConfirmation: v.contentCheck === 'FLAGGED',
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

function detailView(d: DetailRow) {
  const current = d.versions[0];
  return {
    ...summaryView({ ...d, versions: [current] } as unknown as ListRow),
    versions: d.versions.map((v) => ({
      versionNo: v.versionNo,
      ...fileView(v.storedFile),
      contentCheck: v.contentCheck,
      uploadedBy: v.uploadedByRole,
      uploadedAt: v.createdAt.toISOString(),
    })),
    sharedWith: d.versions.flatMap((v) =>
      v.consultationShares.map((s) => ({
        consultationId: s.consultationId,
        consultationPublicId: s.consultation.publicId,
        consultationStatus: s.consultation.status,
        versionNo: v.versionNo,
        sharedAt: s.createdAt.toISOString(),
      })),
    ),
  };
}
