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
  Consultation,
  ConsultationDocumentKind,
  ConsultationStatus,
  FileCategory,
  Notification,
  Prisma,
  StoredFileStatus,
  TestRequestStatus,
  UserRole,
} from '@prisma/client';
import type { Readable } from 'node:stream';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import type { Env } from '../config/env';
import { FileStorageService } from '../file-storage/file-storage.service';
import { VERIFIABLE_TYPES, VerifiableMimeType } from '../file-storage/file-types';
import { IncomingFile, UploadPolicy, UploadRejectedError, validateUpload } from '../file-storage/file-validation';
import { StorageObjectNotFoundError, StorageUnavailableError } from '../file-storage/storage-provider';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { AccessWindows, calendarWindowOpenSince, evaluateDocumentAccess } from '../documents/document-access.policy';
import { CONTENT_CHECKER, ContentChecker } from './content-checker';
import { ConsultationLifecycleService, LifecycleActor, isClosed } from './consultation-lifecycle.service';

const DAY_MS = 24 * 60 * 60 * 1000;

export const consultationNotFound = () =>
  new NotFoundException({ code: 'CONSULTATION_NOT_FOUND', message: 'Consultation not found.' });
const testRequestNotFound = () =>
  new NotFoundException({ code: 'TEST_REQUEST_NOT_FOUND', message: 'Test request not found.' });
export const documentNotFound = () => new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });

/** A document the doctor may see: not flagged, or flagged and confirmed relevant by the patient (UPL-03). */
export const DOCTOR_VISIBLE_DOCUMENT: Prisma.ConsultationDocumentWhereInput = {
  OR: [{ contentCheck: { not: 'FLAGGED' } }, { relevanceConfirmedAt: { not: null } }],
};

/** Ensure a consultation is in progress (ACTIVE or AWAITING_RESULTS) before a patient/doctor action. */
function assertInProgress(c: Consultation): void {
  if (c.status === ConsultationStatus.NOT_ACTIVATED) {
    throw new ConflictException({
      code: 'CONSULTATION_NOT_ACTIVE',
      message: 'This consultation starts once its payment is confirmed.',
    });
  }
  if (isClosed(c.status)) {
    throw new ConflictException({ code: 'CONSULTATION_CLOSED', message: 'This consultation is closed.' });
  }
}

export interface OpenedDocument {
  stream: Readable;
  sizeBytes: number;
  mimeType: string;
  fileName: string;
}

/**
 * Every action inside a consultation, for both sides. Each action:
 *  - checks ownership first (patient: own consultation; doctor: own consultation) — others get 404, never 403,
 *    so ids cannot be probed;
 *  - locks the consultation row, re-reads it and checks the state inside the lock (concurrent actions serialise);
 *  - changes status ONLY through ConsultationLifecycleService;
 *  - writes a timeline event and an audit entry in the same transaction; notifications are published after commit.
 */
@Injectable()
export class ConsultationWorkflowService {
  private readonly logger = new Logger(ConsultationWorkflowService.name);
  private readonly documentPolicy: UploadPolicy | null;
  private readonly maxDocuments: number;
  private readonly resultsWindowDays: number;
  private readonly timeoutEnabled: boolean;
  private readonly closedVisibilityDays: number;
  readonly accessWindows: AccessWindows;

  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: ConsultationLifecycleService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly storage: FileStorageService,
    @Inject(CONTENT_CHECKER) private readonly checker: ContentChecker,
    config: ConfigService<Env, true>,
  ) {
    const types = config.get('PATIENT_DOCUMENT_ALLOWED_TYPES', { infer: true });
    const max = config.get('PATIENT_DOCUMENT_MAX_BYTES', { infer: true });
    this.documentPolicy = types && max ? { allowedTypes: types, maxBytes: max } : null;
    if (!this.documentPolicy) {
      this.logger.warn('Patient document uploads are DISABLED: set PATIENT_DOCUMENT_ALLOWED_TYPES and PATIENT_DOCUMENT_MAX_BYTES (OI-13).');
    }
    this.maxDocuments = config.get('PATIENT_DOCUMENTS_PER_CONSULTATION', { infer: true });
    this.resultsWindowDays = config.get('TEST_RESULTS_WINDOW_DAYS', { infer: true });
    this.timeoutEnabled = config.get('TEST_RESULTS_TIMEOUT_ENABLED', { infer: true });
    this.closedVisibilityDays = config.get('DOCTOR_CLOSED_VISIBILITY_DAYS', { infer: true });
    this.accessWindows = {
      doctorAfterClosureDays: this.closedVisibilityDays,
      patientGeneratedDays: config.get('PATIENT_GENERATED_DOCUMENT_ACCESS_DAYS', { infer: true }),
      timeZone: config.get('DAY_BOUNDARY_TIMEZONE', { infer: true }),
    };
  }

  /** Oldest closure a doctor can still see (dashboard, detail, files): N calendar days (RET-02, calendar-day rule). */
  doctorVisibleSince(now = new Date()): Date {
    return calendarWindowOpenSince(now, this.closedVisibilityDays, this.accessWindows.timeZone);
  }

  // =====================================================================================================
  // Patient actions
  // =====================================================================================================

  /** CON-02: problem + symptoms. Editable while ACTIVE and before the doctor's first action (decision D1). */
  async updateSubmission(patientId: string, consultationId: string, input: { problem: string; symptoms?: string | null }, ctx: RequestContext) {
    await this.ownedByPatient(patientId, consultationId);
    return this.prisma.$transaction(async (tx) => {
      const c = await this.lifecycle.lock(tx, consultationId);
      // Written before payment (the pending record) and editable after it until the doctor starts.
      if (c.status !== ConsultationStatus.NOT_ACTIVATED) assertInProgress(c);
      if (c.status === ConsultationStatus.AWAITING_RESULTS || (await this.doctorHasActed(tx, c.id))) {
        throw new ConflictException({
          code: 'SUBMISSION_LOCKED',
          message: 'The doctor has already started on this consultation, so the details can no longer be changed.',
        });
      }
      const first = !c.submittedAt;
      const updated = await tx.consultation.update({
        where: { id: c.id },
        data: { problem: input.problem, symptoms: input.symptoms ?? null, submittedAt: new Date() },
      });
      const actor: LifecycleActor = { role: 'PATIENT', id: patientId };
      await this.lifecycle.recordEvent(tx, c.id, first ? 'SUBMISSION_CREATED' : 'SUBMISSION_UPDATED', actor);
      await this.audit.record(
        {
          action: AuditAction.CONSULTATION_SUBMISSION_UPDATED,
          actorRole: UserRole.PATIENT,
          actorId: patientId,
          targetType: 'Consultation',
          targetId: c.id,
          metadata: { first }, // never the medical text itself
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return {
        problem: updated.problem,
        symptoms: updated.symptoms,
        submittedAt: updated.submittedAt!.toISOString(),
      };
    });
  }

  /**
   * Upload a supporting document (kind SUPPORTING) or a result for one open test request (kind TEST_RESULT).
   * File checks happen before anything is stored; the object is stored before the transaction and removed again
   * if the transaction fails, so no orphan objects or dangling rows remain.
   */
  async uploadDocument(
    patientId: string,
    consultationId: string,
    file: IncomingFile | undefined,
    ctx: RequestContext,
    testRequestId?: string,
  ) {
    const policy = this.documentPolicy;
    if (!policy) {
      throw new ServiceUnavailableException({ code: 'UPLOAD_POLICY_NOT_CONFIGURED', message: 'Document uploads are not enabled yet.' });
    }
    if (!file) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach the file as multipart/form-data in a field named "file".' });
    }
    await this.ownedByPatient(patientId, consultationId);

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
    const contentCheck = await this.checker.check({ buffer: validated.buffer, mimeType: validated.mimeType });
    const kind = testRequestId ? ConsultationDocumentKind.TEST_RESULT : ConsultationDocumentKind.SUPPORTING;
    const category = testRequestId ? FileCategory.PATIENT_TEST_RESULT : FileCategory.PATIENT_SUPPORTING_DOCUMENT;

    let key: string;
    try {
      key = await this.storage.putObject(category, validated.buffer, validated.storageExtension, validated.mimeType);
    } catch (err) {
      throw storageError(err);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await this.lifecycle.lock(tx, consultationId);
        const pending = c.status === ConsultationStatus.NOT_ACTIVATED && !testRequestId;
        if (!pending) assertInProgress(c);
        if (pending) {
          // Adding the same file again while preparing (a retry) keeps one copy.
          const same = await tx.consultationDocument.findFirst({
            where: { consultationId, storedFile: { sha256: validated.sha256 } },
            include: { storedFile: true },
          });
          if (same) {
            await this.storage.discardObject(key);
            return documentView(same);
          }
        }
        if (testRequestId) {
          const tr = await tx.testRequest.findFirst({ where: { id: testRequestId, consultationId } });
          if (!tr) throw testRequestNotFound();
          assertRequestOpenForResults(tr, this.timeoutEnabled);
        }
        const count = await tx.consultationDocument.count({ where: { consultationId } });
        if (count >= this.maxDocuments) {
          throw new ConflictException({
            code: 'DOCUMENT_LIMIT_REACHED',
            message: `A consultation can have at most ${this.maxDocuments} files.`,
          });
        }
        const stored = await tx.storedFile.create({
          data: {
            category,
            storageProvider: this.storage.providerName,
            storageKey: key,
            mimeType: validated.mimeType,
            sizeBytes: validated.sizeBytes,
            sha256: validated.sha256,
            originalName: validated.originalName,
            patientId,
          },
        });
        const doc = await tx.consultationDocument.create({
          data: { consultationId, testRequestId: testRequestId ?? null, storedFileId: stored.id, kind, uploadedById: patientId, contentCheck },
        });
        await this.lifecycle.recordEvent(tx, consultationId, 'DOCUMENT_UPLOADED', { role: 'PATIENT', id: patientId }, {
          data: { documentId: doc.id, kind, testRequestId: testRequestId ?? null },
        });
        await this.audit.record(
          {
            action: AuditAction.CONSULTATION_DOCUMENT_UPLOADED,
            actorRole: UserRole.PATIENT,
            actorId: patientId,
            targetType: 'Consultation',
            targetId: consultationId,
            metadata: {
              documentId: doc.id,
              fileId: stored.id,
              kind,
              testRequestId: testRequestId ?? null,
              mimeType: stored.mimeType,
              sizeBytes: stored.sizeBytes,
              sha256: stored.sha256,
              contentCheck,
            },
            ipAddress: ctx.ipAddress,
          },
          tx,
        );
        return documentView({ ...doc, storedFile: stored });
      });
    } catch (err) {
      await this.storage.discardObject(key);
      throw err;
    }
  }

  /** Remove a file added by mistake — only before payment, while no doctor can have seen it. */
  async removePendingDocument(patientId: string, consultationId: string, documentId: string, ctx: RequestContext): Promise<void> {
    await this.ownedByPatient(patientId, consultationId);
    const fileId = await this.prisma.$transaction(async (tx) => {
      const c = await this.lifecycle.lock(tx, consultationId);
      if (c.status !== ConsultationStatus.NOT_ACTIVATED) {
        throw new ConflictException({ code: 'DOCUMENT_LOCKED', message: 'Files cannot be removed after payment.' });
      }
      const doc = await tx.consultationDocument.findFirst({ where: { id: documentId, consultationId } });
      if (!doc) throw documentNotFound();
      await tx.consultationDocument.delete({ where: { id: doc.id } });
      await this.storage.markForDeletion(tx, [doc.storedFileId]);
      await this.audit.record(
        {
          action: AuditAction.CONSULTATION_DOCUMENT_REMOVED,
          actorRole: UserRole.PATIENT,
          actorId: patientId,
          targetType: 'Consultation',
          targetId: consultationId,
          metadata: { documentId: doc.id, fileId: doc.storedFileId },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return doc.storedFileId;
    });
    await this.storage.purge([fileId]);
  }

  /** UPL-03: the patient confirms a flagged file is medically relevant; only then does the doctor see it. */
  async confirmDocumentRelevance(patientId: string, consultationId: string, documentId: string, ctx: RequestContext) {
    await this.ownedByPatient(patientId, consultationId);
    return this.prisma.$transaction(async (tx) => {
      const c = await this.lifecycle.lock(tx, consultationId);
      if (c.status !== ConsultationStatus.NOT_ACTIVATED) assertInProgress(c);
      const doc = await tx.consultationDocument.findFirst({ where: { id: documentId, consultationId }, include: { storedFile: true } });
      if (!doc) throw documentNotFound();
      if (doc.contentCheck !== 'FLAGGED') {
        throw new ConflictException({ code: 'DOCUMENT_NOT_FLAGGED', message: 'This file does not need confirmation.' });
      }
      if (doc.relevanceConfirmedAt) return documentView(doc); // idempotent
      const updated = await tx.consultationDocument.update({
        where: { id: doc.id },
        data: { relevanceConfirmedAt: new Date() },
        include: { storedFile: true },
      });
      await this.lifecycle.recordEvent(tx, consultationId, 'DOCUMENT_RELEVANCE_CONFIRMED', { role: 'PATIENT', id: patientId }, {
        data: { documentId: doc.id },
      });
      await this.audit.record(
        {
          action: AuditAction.PATIENT_DOCUMENT_RELEVANCE_CONFIRMED,
          actorRole: UserRole.PATIENT,
          actorId: patientId,
          targetType: 'Consultation',
          targetId: consultationId,
          metadata: { documentId: doc.id },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return documentView(updated);
    });
  }

  /**
   * The patient submits the results uploaded for one test request (decision D3: at least one result file).
   * When no other request is still waiting, the consultation returns to ACTIVE (AWAITING_RESULTS → ACTIVE).
   */
  async submitResults(patientId: string, consultationId: string, testRequestId: string, ctx: RequestContext) {
    await this.ownedByPatient(patientId, consultationId);
    const outbox: Notification[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      let c = await this.lifecycle.lock(tx, consultationId);
      assertInProgress(c);
      const tr = await tx.testRequest.findFirst({ where: { id: testRequestId, consultationId } });
      if (!tr) throw testRequestNotFound();
      assertRequestOpenForResults(tr, this.timeoutEnabled);
      const files = await tx.consultationDocument.count({ where: { testRequestId: tr.id, ...DOCTOR_VISIBLE_DOCUMENT } });
      if (files === 0) {
        throw new ConflictException({
          code: 'RESULTS_REQUIRED',
          message: 'Upload at least one result file (and confirm any flagged file) before submitting.',
        });
      }
      const now = new Date();
      const { count } = await tx.testRequest.updateMany({
        where: { id: tr.id, status: TestRequestStatus.REQUESTED },
        data: { status: TestRequestStatus.RESULTS_SUBMITTED, submittedAt: now },
      });
      if (count !== 1) throw requestNotOpen();
      const actor: LifecycleActor = { role: 'PATIENT', id: patientId };
      await this.lifecycle.recordEvent(tx, c.id, 'TEST_RESULTS_SUBMITTED', actor, { data: { testRequestId: tr.id, fileCount: files } });
      await this.audit.record(
        {
          action: AuditAction.TEST_RESULTS_SUBMITTED,
          actorRole: UserRole.PATIENT,
          actorId: patientId,
          targetType: 'Consultation',
          targetId: c.id,
          metadata: { testRequestId: tr.id, fileCount: files },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      const stillOpen = await tx.testRequest.count({ where: { consultationId, status: TestRequestStatus.REQUESTED } });
      if (stillOpen === 0 && c.status === ConsultationStatus.AWAITING_RESULTS) {
        c = await this.lifecycle.transition(tx, c, ConsultationStatus.ACTIVE, actor, {
          reason: 'test results submitted',
          data: { testRequestId: tr.id },
        });
      }
      outbox.push(
        ...(await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: c.doctorId }], {
          type: NotificationType.TEST_RESULTS_SUBMITTED,
          dedupeKey: `test-results-submitted:${tr.id}`,
          title: 'Test results received',
          body: `New test results for consultation ${c.publicId}.`,
          data: { consultationId: c.id, publicId: c.publicId, testRequestId: tr.id },
        })),
      );
      return { testRequestId: tr.id, status: TestRequestStatus.RESULTS_SUBMITTED, consultationStatus: c.status };
    });
    this.notifications.publish(outbox);
    return result;
  }

  /** Stream a document of the patient's own consultation. Not available after closure (RET-01). */
  async openDocumentForPatient(patientId: string, consultationId: string, documentId: string, ctx?: RequestContext): Promise<OpenedDocument> {
    const c = await this.ownedByPatient(patientId, consultationId);
    const doc = await this.prisma.consultationDocument.findFirst({ where: { id: documentId, consultationId }, include: { storedFile: true } });
    const decision = evaluateDocumentAccess(doc?.kind === 'TEST_RESULT' ? 'TEST_RESULT' : 'CONSULTATION_UPLOAD', 'PATIENT', c, this.accessWindows);
    if (!decision.allowed) {
      throw new ConflictException({ code: 'CONSULTATION_CLOSED', message: 'Files are not available after a consultation is closed.' });
    }
    if (!doc) throw documentNotFound();
    const opened = await this.openStored(doc.storedFile, doc.id);
    await this.audit.recordSafely({
      action: AuditAction.DOCUMENT_VIEWED, actorRole: UserRole.PATIENT, actorId: patientId, targetType: 'Consultation',
      targetId: consultationId, metadata: { documentId: doc.id }, ipAddress: ctx?.ipAddress,
    });
    return opened;
  }

  // =====================================================================================================
  // Doctor actions
  // =====================================================================================================

  /**
   * Catalogue picks take the catalogue's name (the client cannot rename a catalogue test); typed names are kept as
   * entered and stay custom. The same test twice in one order is refused.
   */
  private async resolveTestItems(items: { name: string; notes?: string | null; catalogItemId?: string }[]) {
    const ids = [...new Set(items.flatMap((i) => (i.catalogItemId ? [i.catalogItemId] : [])))];
    const known = ids.length ? await this.prisma.testCatalogItem.findMany({ where: { id: { in: ids }, active: true } }) : [];
    const resolved = items.map((i) => {
      if (!i.catalogItemId) return { name: i.name, notes: i.notes ?? null, catalogItemId: null };
      const hit = known.find((k) => k.id === i.catalogItemId);
      if (!hit) throw new BadRequestException({ code: 'TEST_NOT_IN_CATALOG', message: 'One of the selected tests is not available.' });
      return { name: hit.name, notes: i.notes ?? null, catalogItemId: hit.id };
    });
    const seen = new Set<string>();
    for (const r of resolved) {
      const key = r.name.trim().toLowerCase();
      if (seen.has(key)) throw new BadRequestException({ code: 'DUPLICATE_TEST', message: `"${r.name}" is selected more than once.` });
      seen.add(key);
    }
    return resolved;
  }

  async searchTestCatalog(q: string | undefined) {
    const rows = await this.prisma.testCatalogItem.findMany({
      where: { active: true, ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}) },
      orderBy: { name: 'asc' },
      take: 20,
    });
    return rows.map((r) => ({ id: r.id, name: r.name }));
  }

  /** Request one or more tests (CON-04). ACTIVE → AWAITING_RESULTS; a further request while waiting keeps the status. */
  async requestTests(
    doctorId: string,
    consultationId: string,
    input: { items: { name: string; notes?: string | null; catalogItemId?: string }[]; instructions?: string | null },
    ctx: RequestContext,
  ) {
    await this.ownedByDoctor(doctorId, consultationId);
    const items = await this.resolveTestItems(input.items);
    const outbox: Notification[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      let c = await this.lifecycle.lock(tx, consultationId);
      assertInProgress(c);
      const now = new Date();
      const tr = await tx.testRequest.create({
        data: {
          consultationId,
          doctorId,
          instructions: input.instructions ?? null,
          dueAt: new Date(now.getTime() + this.resultsWindowDays * DAY_MS),
          items: { create: items.map((it, i) => ({ name: it.name, notes: it.notes, catalogItemId: it.catalogItemId, position: i + 1 })) },
        },
        include: { items: { orderBy: { position: 'asc' } } },
      });
      const actor: LifecycleActor = { role: 'DOCTOR', id: doctorId };
      await this.lifecycle.recordEvent(tx, c.id, 'TEST_REQUESTED', actor, { data: { testRequestId: tr.id, itemCount: tr.items.length } });
      await this.audit.record(
        {
          action: AuditAction.TEST_REQUEST_CREATED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Consultation',
          targetId: c.id,
          metadata: { testRequestId: tr.id, itemCount: tr.items.length, dueAt: tr.dueAt.toISOString() },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      if (c.status === ConsultationStatus.ACTIVE) {
        c = await this.lifecycle.transition(tx, c, ConsultationStatus.AWAITING_RESULTS, actor, {
          reason: 'tests requested',
          data: { testRequestId: tr.id },
        });
      }
      outbox.push(
        ...(await this.notifications.create(tx, [{ role: UserRole.PATIENT, id: c.patientId }], {
          type: NotificationType.TESTS_REQUESTED,
          dedupeKey: `tests-requested:${tr.id}`,
          title: 'Your doctor has requested tests',
          body: this.timeoutEnabled
            ? `Please upload the results for consultation ${c.publicId} by ${tr.dueAt.toISOString().slice(0, 10)}.`
            : `Please upload the results for consultation ${c.publicId}.`,
          data: { consultationId: c.id, publicId: c.publicId, testRequestId: tr.id, dueAt: tr.dueAt.toISOString() },
        })),
      );
      return { consultationStatus: c.status, testRequest: testRequestView({ ...tr, documents: [] }) };
    });
    this.notifications.publish(outbox);
    return result;
  }

  /** Mark submitted results as reviewed. Further information = a new test request (CON-06). */
  async reviewResults(doctorId: string, consultationId: string, testRequestId: string, ctx: RequestContext) {
    await this.ownedByDoctor(doctorId, consultationId);
    return this.prisma.$transaction(async (tx) => {
      const c = await this.lifecycle.lock(tx, consultationId);
      assertInProgress(c);
      const tr = await tx.testRequest.findFirst({ where: { id: testRequestId, consultationId } });
      if (!tr) throw testRequestNotFound();
      if (tr.status === TestRequestStatus.REVIEWED) return { testRequestId: tr.id, status: tr.status }; // idempotent
      if (tr.status !== TestRequestStatus.RESULTS_SUBMITTED) {
        throw new ConflictException({ code: 'RESULTS_NOT_SUBMITTED', message: 'There are no submitted results to review.' });
      }
      await tx.testRequest.update({ where: { id: tr.id }, data: { status: TestRequestStatus.REVIEWED, reviewedAt: new Date() } });
      await this.lifecycle.recordEvent(tx, c.id, 'TEST_RESULTS_REVIEWED', { role: 'DOCTOR', id: doctorId }, { data: { testRequestId: tr.id } });
      await this.audit.record(
        {
          action: AuditAction.TEST_RESULTS_REVIEWED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Consultation',
          targetId: c.id,
          metadata: { testRequestId: tr.id },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return { testRequestId: tr.id, status: TestRequestStatus.REVIEWED };
    });
  }

  /** Cancel an open request. If none remain open, AWAITING_RESULTS → ACTIVE. */
  async cancelTestRequest(doctorId: string, consultationId: string, testRequestId: string, reason: string | null, ctx: RequestContext) {
    await this.ownedByDoctor(doctorId, consultationId);
    return this.prisma.$transaction(async (tx) => {
      let c = await this.lifecycle.lock(tx, consultationId);
      assertInProgress(c);
      const tr = await tx.testRequest.findFirst({ where: { id: testRequestId, consultationId } });
      if (!tr) throw testRequestNotFound();
      if (tr.status !== TestRequestStatus.REQUESTED) throw requestNotOpen();
      await tx.testRequest.update({
        where: { id: tr.id },
        data: { status: TestRequestStatus.CANCELLED, cancelledAt: new Date(), cancelReason: reason ?? 'CANCELLED_BY_DOCTOR' },
      });
      const actor: LifecycleActor = { role: 'DOCTOR', id: doctorId };
      await this.lifecycle.recordEvent(tx, c.id, 'TEST_REQUEST_CANCELLED', actor, { reason, data: { testRequestId: tr.id } });
      await this.audit.record(
        {
          action: AuditAction.TEST_REQUEST_CANCELLED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Consultation',
          targetId: c.id,
          metadata: { testRequestId: tr.id, reason },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      const stillOpen = await tx.testRequest.count({ where: { consultationId, status: TestRequestStatus.REQUESTED } });
      if (stillOpen === 0 && c.status === ConsultationStatus.AWAITING_RESULTS) {
        c = await this.lifecycle.transition(tx, c, ConsultationStatus.ACTIVE, actor, {
          reason: 'last open test request cancelled',
          data: { testRequestId: tr.id },
        });
      }
      return { testRequestId: tr.id, status: TestRequestStatus.CANCELLED, consultationStatus: c.status };
    });
  }

  /**
   * Close the consultation (BR-20): "End consultation" (CLOSED_DOCTOR) or "No action needed" (CLOSED_NO_ACTION).
   * Immediate, no confirmation step. Open test requests are cancelled (decision D4). Closed is terminal.
   */
  async close(doctorId: string, consultationId: string, input: { type: 'END' | 'NO_ACTION'; reason?: string | null }, ctx: RequestContext) {
    await this.ownedByDoctor(doctorId, consultationId);
    const to = input.type === 'END' ? ConsultationStatus.CLOSED_DOCTOR : ConsultationStatus.CLOSED_NO_ACTION;
    const actor: LifecycleActor = { role: 'DOCTOR', id: doctorId };
    const outbox: Notification[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      const c = await this.lifecycle.lock(tx, consultationId);
      assertInProgress(c);
      const now = new Date();
      const cancelled = await this.cancelOpenRequests(tx, c.id, 'CONSULTATION_CLOSED', now, actor);
      const closed = await this.lifecycle.transition(tx, c, to, actor, {
        reason: input.reason ?? null,
        data: { cancelledTestRequests: cancelled },
        fields: { closedAt: now, closureReason: input.reason ?? null, closedById: doctorId, closedByRole: 'DOCTOR' },
      });
      await this.audit.record(
        {
          action: AuditAction.CONSULTATION_CLOSED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Consultation',
          targetId: c.id,
          metadata: { closure: to, cancelledTestRequests: cancelled },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      outbox.push(
        ...(await this.notifications.create(tx, [{ role: UserRole.PATIENT, id: c.patientId }], {
          type: NotificationType.CONSULTATION_CLOSED,
          dedupeKey: `consultation-closed:${c.id}`,
          title: 'Consultation closed',
          body:
            to === ConsultationStatus.CLOSED_NO_ACTION
              ? `Your doctor closed consultation ${c.publicId}: no further action is needed.`
              : `Your doctor has completed consultation ${c.publicId}.`,
          data: { consultationId: c.id, publicId: c.publicId, closure: to },
        })),
      );
      return { id: closed.id, status: closed.status, closedAt: closed.closedAt!.toISOString(), cancelledTestRequests: cancelled };
    });
    this.notifications.publish(outbox);
    return result;
  }

  /** Stream a patient document to the consulting doctor. Audited; not after the visibility window (RET-02). */
  async openDocumentForDoctor(doctorId: string, consultationId: string, documentId: string, ctx: RequestContext): Promise<OpenedDocument> {
    try {
      await this.ownedByDoctor(doctorId, consultationId);
    } catch (err) {
      await this.auditRefusedDoctorAccess(doctorId, consultationId, documentId, ctx);
      throw err;
    }
    const doc = await this.prisma.consultationDocument.findFirst({
      where: { id: documentId, consultationId, ...DOCTOR_VISIBLE_DOCUMENT },
      include: { storedFile: true },
    });
    if (!doc) throw documentNotFound();
    const opened = await this.openStored(doc.storedFile, doc.id);
    try {
      await this.audit.record({
        action: AuditAction.DOCTOR_VIEWED_PATIENT_DOCUMENT,
        actorRole: UserRole.DOCTOR,
        actorId: doctorId,
        targetType: 'Consultation',
        targetId: consultationId,
        metadata: { documentId: doc.id, fileId: doc.storedFileId },
        ipAddress: ctx.ipAddress,
      });
    } catch (err) {
      opened.stream.destroy(); // no audit entry → no access
      throw err;
    }
    return opened;
  }

  // =====================================================================================================
  // System
  // =====================================================================================================

  /**
   * BR-19 / NOT-07: close every AWAITING_RESULTS consultation whose open test requests have all passed their due
   * date without results. Each consultation is handled in its own transaction and re-checked under its lock, so a
   * patient submitting at the last moment and the sweep cannot both win. Returns the ids closed.
   */
  async autoCloseExpired(now = new Date(), limit = 200): Promise<string[]> {
    if (!this.timeoutEnabled) return []; // a consultation awaiting results stays open until the patient uploads them
    const candidates = await this.prisma.consultation.findMany({
      where: {
        status: ConsultationStatus.AWAITING_RESULTS,
        testRequests: { some: { status: TestRequestStatus.REQUESTED, dueAt: { lte: now } }, none: { status: TestRequestStatus.REQUESTED, dueAt: { gt: now } } },
      },
      select: { id: true },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });
    const closed: string[] = [];
    for (const { id } of candidates) {
      try {
        if (await this.autoCloseOne(id, now)) closed.push(id);
      } catch (err) {
        this.logger.error(`Auto-close of consultation ${id} failed: ${(err as Error).message}`);
      }
    }
    if (closed.length) this.logger.log(`Auto-closed ${closed.length} consultation(s) with no results in time`);
    return closed;
  }

  private async autoCloseOne(consultationId: string, now: Date): Promise<boolean> {
    const actor: LifecycleActor = { role: 'SYSTEM', id: null };
    const outbox: Notification[] = [];
    const done = await this.prisma.$transaction(async (tx) => {
      const c = await this.lifecycle.lock(tx, consultationId);
      if (c.status !== ConsultationStatus.AWAITING_RESULTS) return false;
      const open = await tx.testRequest.findMany({ where: { consultationId, status: TestRequestStatus.REQUESTED }, select: { dueAt: true } });
      if (open.length === 0 || open.some((r) => r.dueAt > now)) return false;
      const cancelled = await this.cancelOpenRequests(tx, c.id, 'NO_RESULTS_WITHIN_WINDOW', now, actor);
      await this.lifecycle.transition(tx, c, ConsultationStatus.CLOSED_AUTO, actor, {
        reason: 'NO_RESULTS_WITHIN_WINDOW',
        data: { cancelledTestRequests: cancelled },
        fields: { closedAt: now, closureReason: 'NO_RESULTS_WITHIN_WINDOW', closedById: null, closedByRole: 'SYSTEM' },
      });
      await this.audit.record(
        {
          action: AuditAction.CONSULTATION_CLOSED,
          targetType: 'Consultation',
          targetId: c.id,
          metadata: { closure: ConsultationStatus.CLOSED_AUTO, cancelledTestRequests: cancelled },
        },
        tx,
      );
      outbox.push(
        ...(await this.notifications.create(tx, [{ role: UserRole.PATIENT, id: c.patientId }], {
          type: NotificationType.CONSULTATION_AUTO_CLOSED,
          dedupeKey: `consultation-auto-closed:${c.id}`,
          title: 'Consultation closed',
          body: `Consultation ${c.publicId} was closed because the requested test results were not received within ${this.resultsWindowDays} days.`,
          data: { consultationId: c.id, publicId: c.publicId },
        })),
        ...(await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: c.doctorId }], {
          type: NotificationType.CONSULTATION_AUTO_CLOSED,
          dedupeKey: `consultation-auto-closed:${c.id}`,
          title: 'Consultation auto-closed',
          body: `Consultation ${c.publicId} closed automatically: no test results within ${this.resultsWindowDays} days.`,
          data: { consultationId: c.id, publicId: c.publicId },
        })),
      );
      return true;
    });
    this.notifications.publish(outbox);
    return done;
  }

  // =====================================================================================================
  // Helpers
  // =====================================================================================================

  /** The patient's own consultation, or 404 (no difference between "absent" and "someone else's"). */
  async ownedByPatient(patientId: string, consultationId: string): Promise<Consultation> {
    const c = await this.prisma.consultation.findFirst({ where: { id: consultationId, patientId } });
    if (!c) throw consultationNotFound();
    return c;
  }

  /**
   * The doctor's own consultation, or 404. Unpaid consultations do not exist for the doctor (CON-03), and closed
   * ones only within the visibility window.
   */
  async ownedByDoctor(doctorId: string, consultationId: string): Promise<Consultation> {
    const c = await this.prisma.consultation.findFirst({
      where: {
        id: consultationId,
        doctorId,
        status: { not: ConsultationStatus.NOT_ACTIVATED },
        OR: [{ closedAt: null }, { closedAt: { gte: this.doctorVisibleSince() } }],
      },
    });
    if (!c) throw consultationNotFound();
    return c;
  }

  /**
   * Record a refused document request by a doctor: ACCESS_EXPIRED for their own consultation past the window,
   * ACCESS_DENIED otherwise (someone else's or unknown). The response stays 404 either way. Never blocks.
   */
  private async auditRefusedDoctorAccess(doctorId: string, consultationId: string, documentId: string, ctx: RequestContext) {
    const own = await this.prisma.consultation.findFirst({ where: { id: consultationId, doctorId }, select: { status: true, closedAt: true } });
    const expired = !!own && !evaluateDocumentAccess('CONSULTATION_UPLOAD', 'DOCTOR', own, this.accessWindows).allowed && isClosed(own.status);
    await this.audit.recordSafely({
      action: expired ? AuditAction.DOCUMENT_ACCESS_EXPIRED : AuditAction.DOCUMENT_ACCESS_DENIED,
      actorRole: UserRole.DOCTOR,
      actorId: doctorId,
      targetType: 'Consultation',
      targetId: consultationId,
      metadata: { documentId },
      ipAddress: ctx.ipAddress,
    });
  }

  /** The doctor's "first action" (D1): any test request or a closure. Viewing does not count. */
  private async doctorHasActed(tx: Prisma.TransactionClient, consultationId: string): Promise<boolean> {
    return (await tx.testRequest.count({ where: { consultationId } })) > 0;
  }

  private async cancelOpenRequests(
    tx: Prisma.TransactionClient,
    consultationId: string,
    reason: string,
    now: Date,
    actor: LifecycleActor,
  ): Promise<number> {
    const open = await tx.testRequest.findMany({ where: { consultationId, status: TestRequestStatus.REQUESTED }, select: { id: true } });
    if (open.length === 0) return 0;
    await tx.testRequest.updateMany({
      where: { id: { in: open.map((r) => r.id) }, status: TestRequestStatus.REQUESTED },
      data: { status: TestRequestStatus.CANCELLED, cancelledAt: now, cancelReason: reason },
    });
    for (const r of open) {
      await this.lifecycle.recordEvent(tx, consultationId, 'TEST_REQUEST_CANCELLED', actor, { reason, data: { testRequestId: r.id } });
    }
    return open.length;
  }

  private async openStored(
    file: { id: string; status: StoredFileStatus; storageKey: string; storageProvider: string; mimeType: string },
    documentId: string,
  ): Promise<OpenedDocument> {
    if (file.status !== StoredFileStatus.ACTIVE) throw documentNotFound();
    try {
      const { stream, sizeBytes } = await this.storage.openObject(file);
      const ext = VERIFIABLE_TYPES[file.mimeType as VerifiableMimeType]?.storageExtension ?? 'bin';
      return { stream, sizeBytes, mimeType: file.mimeType, fileName: `document-${documentId.slice(0, 8)}.${ext}` };
    } catch (err) {
      if (err instanceof StorageObjectNotFoundError) {
        this.logger.error(`Stored file ${file.id} (consultation document ${documentId}) is missing from storage`);
        throw documentNotFound();
      }
      throw storageError(err);
    }
  }
}

function requestNotOpen() {
  return new ConflictException({ code: 'TEST_REQUEST_NOT_OPEN', message: 'This test request is no longer open.' });
}

function assertRequestOpenForResults(tr: { status: TestRequestStatus; dueAt: Date }, timeoutEnabled: boolean): void {
  if (tr.status !== TestRequestStatus.REQUESTED) throw requestNotOpen();
  if (timeoutEnabled && tr.dueAt.getTime() <= Date.now()) {
    throw new ConflictException({ code: 'RESULTS_WINDOW_EXPIRED', message: 'The time to submit results for this request has passed.' });
  }
}

function storageError(err: unknown): Error {
  if (err instanceof StorageUnavailableError) {
    return new ServiceUnavailableException({ code: 'STORAGE_UNAVAILABLE', message: 'File storage is temporarily unavailable. Please try again.' });
  }
  return err as Error;
}

// ----- views shared with the query service -----

export function documentView(d: {
  id: string;
  kind: ConsultationDocumentKind;
  testRequestId: string | null;
  contentCheck: string;
  relevanceConfirmedAt: Date | null;
  createdAt: Date;
  storedFile: { mimeType: string; sizeBytes: number; originalName?: string | null };
  libraryVersion?: { versionNo: number; document: { id: string; category: string; title: string } } | null;
}) {
  return {
    id: d.id,
    kind: d.kind,
    fileName: d.storedFile.originalName ?? null,
    /** Set when shared from the patient's document library (Phase 8). */
    library: d.libraryVersion
      ? { documentId: d.libraryVersion.document.id, versionNo: d.libraryVersion.versionNo, category: d.libraryVersion.document.category, title: d.libraryVersion.document.title }
      : null,
    testRequestId: d.testRequestId,
    mimeType: d.storedFile.mimeType,
    sizeBytes: d.storedFile.sizeBytes,
    contentCheck: d.contentCheck,
    /** Flagged by the automated check and not yet confirmed by the patient: hidden from the doctor (UPL-03). */
    needsRelevanceConfirmation: d.contentCheck === 'FLAGGED' && !d.relevanceConfirmedAt,
    uploadedAt: d.createdAt.toISOString(),
  };
}

export function testRequestView(t: {
  id: string;
  status: TestRequestStatus;
  instructions: string | null;
  dueAt: Date;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  items: { name: string; notes: string | null; position: number; catalogItemId?: string | null }[];
  documents: Parameters<typeof documentView>[0][];
}) {
  return {
    id: t.id,
    status: t.status,
    instructions: t.instructions,
    items: t.items.map((i) => ({ position: i.position, name: i.name, notes: i.notes, custom: !i.catalogItemId })),
    dueAt: t.dueAt.toISOString(),
    createdAt: t.createdAt.toISOString(),
    submittedAt: t.submittedAt?.toISOString() ?? null,
    reviewedAt: t.reviewedAt?.toISOString() ?? null,
    cancelledAt: t.cancelledAt?.toISOString() ?? null,
    cancelReason: t.cancelReason,
    documents: t.documents.map(documentView),
  };
}
