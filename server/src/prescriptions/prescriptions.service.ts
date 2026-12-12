import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Consultation,
  ConsultationStatus,
  DocumentCategory,
  DocumentSource,
  FileCategory,
  NmcStatus,
  Notification,
  Prisma,
  PrescriptionVersion,
  StoredFile,
  StoredFileStatus,
  UserRole,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import type { Env } from '../config/env';
import { ConsultationLifecycleService, isClosed } from '../consultations/consultation-lifecycle.service';
import { ConsultationWorkflowService } from '../consultations/consultation-workflow.service';
import { LetterheadDto, type PrintedLetterhead } from '../doctors/letterhead.dto';
import { evaluateDocumentAccess } from '../documents/document-access.policy';
import { FileStorageService } from '../file-storage/file-storage.service';
import { StorageObjectNotFoundError, StorageUnavailableError } from '../file-storage/storage-provider';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SUPPORTED_LANGUAGES, isLanguageCode } from '../referrals/languages';
import {
  PRESCRIPTION_RENDERERS,
  PrescriptionContent,
  PrescriptionHeader,
  PrescriptionRenderer,
} from './pdf/prescription-pdf';
import type { HistoryRange, PrescriptionContentDto } from './prescriptions.dto';

const notFound = () => new NotFoundException({ code: 'PRESCRIPTION_NOT_FOUND', message: 'No prescription has been issued yet.' });
const storageDown = () =>
  new ServiceUnavailableException({ code: 'STORAGE_UNAVAILABLE', message: 'File storage is temporarily unavailable. Please try again.' });

/** Canonical form of the content: fixed key order, nulls instead of missing values. Hashed and stored verbatim. */
export function normaliseContent(dto: PrescriptionContentDto): PrescriptionContent {
  return {
    diagnosis: dto.diagnosis ?? null,
    medicines: (dto.medicines ?? []).map((m) => ({
      name: m.name,
      strength: m.strength ?? null,
      dosageForm: m.dosageForm ?? null,
      dose: m.dose ?? null,
      frequency: m.frequency,
      duration: m.duration,
      route: m.route ?? null,
      // Only when given, so content without it hashes as it did before the field existed.
      ...(m.timing && { timing: m.timing }),
      instructions: m.instructions ?? null,
    })),
    investigations: dto.investigations ?? [],
    advice: dto.advice ?? null,
    followUp: dto.followUp ?? null,
  };
}

export const contentHash = (c: PrescriptionContent) => createHash('sha256').update(JSON.stringify(c)).digest('hex');

function ageFrom(dob: Date | null, now: Date): number | null {
  if (!dob) return null;
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

/**
 * Prescriptions (Phase 9). One per consultation. The doctor edits a private DRAFT; ISSUING freezes it into an
 * immutable version (DB trigger), renders the PDF and files it in the patient's document library as a
 * DOCTOR_GENERATED document (Phase 8 versioning + access policy). Amendments are new versions with a reason;
 * nothing issued is ever changed or deleted.
 */
@Injectable()
export class PrescriptionsService {
  private readonly logger = new Logger(PrescriptionsService.name);
  private readonly requireVerified: boolean;
  private readonly requireSignature: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: ConsultationLifecycleService,
    private readonly workflow: ConsultationWorkflowService,
    private readonly storage: FileStorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(PRESCRIPTION_RENDERERS) private readonly renderers: PrescriptionRenderer[],
    config: ConfigService<Env, true>,
  ) {
    this.requireVerified = config.get('PRESCRIPTION_REQUIRES_NMC_VERIFIED', { infer: true });
    this.requireSignature = config.get('PRESCRIPTION_REQUIRES_SIGNATURE', { infer: true });
  }

  // ============================================================================================ doctor

  async getForDoctor(doctorId: string, consultationId: string) {
    const c = await this.workflow.ownedByDoctor(doctorId, consultationId);
    const p = await this.prisma.prescription.findUnique({
      where: { consultationId },
      include: { versions: { orderBy: { versionNo: 'desc' } } },
    });
    return {
      consultationId,
      canEdit: !isClosed(c.status),
      draft: p?.draft ?? null,
      draftRevision: p?.draftRevision ?? 0,
      draftUpdatedAt: p?.draftUpdatedAt?.toISOString() ?? null,
      currentVersion: p?.currentVersion ?? 0,
      versions: (p?.versions ?? []).map(versionView),
    };
  }

  async saveDraft(doctorId: string, consultationId: string, dto: PrescriptionContentDto, expectedRevision: number | undefined, ctx: RequestContext) {
    await this.workflow.ownedByDoctor(doctorId, consultationId);
    const content = normaliseContent(dto);
    return this.prisma.$transaction(async (tx) => {
      const c = await this.lifecycle.lock(tx, consultationId);
      assertOpen(c);
      const existing = await tx.prescription.findUnique({ where: { consultationId } });
      if (expectedRevision !== undefined && expectedRevision !== (existing?.draftRevision ?? 0)) {
        throw draftChanged(existing?.draftRevision ?? 0);
      }
      const now = new Date();
      const saved = existing
        ? await tx.prescription.update({
            where: { id: existing.id },
            data: { draft: content as unknown as Prisma.InputJsonValue, draftRevision: { increment: 1 }, draftUpdatedAt: now },
          })
        : await tx.prescription.create({
            data: { consultationId, doctorId, draft: content as unknown as Prisma.InputJsonValue, draftRevision: 1, draftUpdatedAt: now },
          });
      await this.audit.record(
        {
          action: AuditAction.PRESCRIPTION_DRAFT_SAVED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Consultation',
          targetId: consultationId,
          metadata: { revision: saved.draftRevision, medicines: content.medicines.length }, // never the clinical text
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return { draft: saved.draft, draftRevision: saved.draftRevision, draftUpdatedAt: now.toISOString() };
    });
  }

  async discardDraft(doctorId: string, consultationId: string, ctx: RequestContext): Promise<void> {
    await this.workflow.ownedByDoctor(doctorId, consultationId);
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lifecycle.lock(tx, consultationId);
      assertOpen(c);
      const p = await tx.prescription.findUnique({ where: { consultationId } });
      if (!p?.draft) throw new NotFoundException({ code: 'NO_DRAFT', message: 'There is no draft to discard.' });
      await tx.prescription.update({ where: { id: p.id }, data: { draft: Prisma.DbNull, draftRevision: { increment: 1 }, draftUpdatedAt: new Date() } });
      await this.audit.record(
        { action: AuditAction.PRESCRIPTION_DRAFT_DISCARDED, actorRole: UserRole.DOCTOR, actorId: doctorId, targetType: 'Consultation', targetId: consultationId, ipAddress: ctx.ipAddress },
        tx,
      );
    });
  }

  /**
   * Issue the current draft as the next version. The PDF is rendered and stored BEFORE the transaction; inside it,
   * under the consultation lock, the draft revision is re-checked, so a concurrent edit or a second "Issue" click
   * cannot issue twice or issue something the doctor did not see. On any failure the stored PDF is removed.
   */
  async issue(doctorId: string, consultationId: string, input: { expectedRevision?: number; amendmentReason?: string | null }, ctx: RequestContext) {
    const c0 = await this.workflow.ownedByDoctor(doctorId, consultationId);
    assertOpen(c0);
    const doctor = await this.prisma.doctor.findUniqueOrThrow({ where: { id: doctorId }, include: { signatureFile: true } });
    if (this.requireVerified && doctor.nmcStatus !== NmcStatus.VERIFIED) {
      throw new ForbiddenException({ code: 'NMC_VERIFICATION_REQUIRED', message: 'Your NMC registration must be verified before you can issue prescriptions.' });
    }
    const signatureFile = doctor.signatureFile?.status === StoredFileStatus.ACTIVE ? doctor.signatureFile : null;
    if (this.requireSignature && !signatureFile) {
      throw new ConflictException({ code: 'SIGNATURE_REQUIRED', message: 'Upload your signature before issuing prescriptions.' });
    }

    const p0 = await this.prisma.prescription.findUnique({ where: { consultationId } });
    if (!p0?.draft) throw new ConflictException({ code: 'NO_DRAFT', message: 'Save the prescription before issuing it.' });
    if (input.expectedRevision !== undefined && input.expectedRevision !== p0.draftRevision) throw draftChanged(p0.draftRevision);
    const content = p0.draft as unknown as PrescriptionContent;
    if (content.medicines.length === 0 && content.investigations.length === 0 && !content.advice) {
      throw new BadRequestException({ code: 'EMPTY_PRESCRIPTION', message: 'Add at least one medicine, investigation or advice.' });
    }
    const versionNo = p0.currentVersion + 1;
    if (versionNo > 1 && !input.amendmentReason) {
      throw new BadRequestException({ code: 'AMENDMENT_REASON_REQUIRED', message: 'Give a reason for amending the issued prescription.' });
    }

    // ---- render (outside the transaction)
    const now = new Date();
    const header = await this.buildHeader(c0, doctor, now);
    const sha = contentHash(content);
    const signature = signatureFile ? await this.readSignature(signatureFile) : null;
    const english = this.renderer('en')!.render(
      { content, header, versionNo, amendmentReason: input.amendmentReason ?? null, issuedAt: now, contentSha256: sha, signature },
      'en',
    );
    const patient = await this.prisma.patient.findUniqueOrThrow({ where: { id: c0.patientId }, select: { preferredLanguage: true } });
    const language = isLanguageCode(patient.preferredLanguage) ? patient.preferredLanguage : 'en';
    const translation =
      language === 'en'
        ? { status: 'NOT_NEEDED', note: null as string | null }
        : this.renderer(language)
          ? { status: 'RENDERED', note: null }
          : {
              status: 'UNAVAILABLE',
              note: `No reviewed translation / ${SUPPORTED_LANGUAGES[language]} font configured yet; the English prescription is the valid one.`,
            };
    // (A RENDERED translation would be stored like the English PDF; no renderer for it exists until approved.)

    let key: string;
    try {
      key = await this.storage.putObject(FileCategory.DOCTOR_GENERATED_DOCUMENT, english.pdf, 'pdf', 'application/pdf');
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw storageDown();
      throw err;
    }

    const outbox: Notification[] = [];
    try {
      const issued = await this.prisma.$transaction(async (tx) => {
        const c = await this.lifecycle.lock(tx, consultationId);
        assertOpen(c);
        const p = await tx.prescription.findUniqueOrThrow({ where: { consultationId } });
        // Same draft revision and same issued count as when we rendered — otherwise someone else got there first.
        if (p.draftRevision !== p0.draftRevision || p.currentVersion !== p0.currentVersion || !p.draft) throw draftChanged(p.draftRevision);

        const stored = await tx.storedFile.create({
          data: {
            category: FileCategory.DOCTOR_GENERATED_DOCUMENT,
            storageProvider: this.storage.providerName,
            storageKey: key,
            mimeType: 'application/pdf',
            sizeBytes: english.pdf.length,
            sha256: createHash('sha256').update(english.pdf).digest('hex'),
            originalName: `prescription-${c.publicId}-v${versionNo}.pdf`,
            patientId: c.patientId,
          },
        });
        let documentId = p.documentId;
        if (!documentId) {
          const d = await tx.patientDocument.create({
            data: {
              patientId: c.patientId,
              familyMemberId: c.familyMemberId,
              consultationId,
              source: DocumentSource.DOCTOR_GENERATED,
              category: DocumentCategory.PRESCRIPTION_DOCUMENT,
              title: `Prescription ${c.publicId}`,
              currentVersion: versionNo,
              createdByRole: UserRole.DOCTOR,
              createdById: doctorId,
            },
          });
          documentId = d.id;
        } else {
          await tx.patientDocument.update({ where: { id: documentId }, data: { currentVersion: versionNo } });
        }
        const docVersion = await tx.patientDocumentVersion.create({
          data: { documentId, versionNo, storedFileId: stored.id, uploadedByRole: UserRole.DOCTOR, uploadedById: doctorId, contentCheck: 'PASSED' },
        });
        const version = await tx.prescriptionVersion.create({
          data: {
            prescriptionId: p.id,
            versionNo,
            content: content as unknown as Prisma.InputJsonValue,
            contentSha256: sha,
            header: header as unknown as Prisma.InputJsonValue,
            amendmentReason: versionNo > 1 ? input.amendmentReason! : null,
            issuedById: doctorId,
            issuedAt: now,
            documentVersionId: docVersion.id,
            patientLanguage: language,
            translationStatus: translation.status,
            translationNote: translation.note,
          },
        });
        await tx.prescription.update({
          where: { id: p.id },
          data: { currentVersion: versionNo, documentId, draft: Prisma.DbNull, draftRevision: { increment: 1 }, draftUpdatedAt: now },
        });
        await this.lifecycle.recordEvent(tx, consultationId, versionNo === 1 ? 'PRESCRIPTION_ISSUED' : 'PRESCRIPTION_AMENDED', { role: 'DOCTOR', id: doctorId }, {
          reason: versionNo > 1 ? input.amendmentReason : null,
          data: { versionNo },
        });
        await this.audit.record(
          {
            action: versionNo === 1 ? AuditAction.PRESCRIPTION_ISSUED : AuditAction.PRESCRIPTION_AMENDED,
            actorRole: UserRole.DOCTOR,
            actorId: doctorId,
            targetType: 'Consultation',
            targetId: consultationId,
            metadata: { versionNo, contentSha256: sha, pdfSha256: stored.sha256, fileId: stored.id, language, translation: translation.status, warnings: english.warnings },
            ipAddress: ctx.ipAddress,
          },
          tx,
        );
        outbox.push(
          ...(await this.notifications.create(tx, [{ role: UserRole.PATIENT, id: c.patientId }], {
            type: NotificationType.PRESCRIPTION_ISSUED,
            dedupeKey: `prescription-issued:${consultationId}:v${versionNo}`,
            title: versionNo === 1 ? 'Your prescription is ready' : 'Your prescription was updated',
            body:
              versionNo === 1
                ? `Your doctor has issued the prescription for consultation ${c.publicId}.`
                : `Your doctor amended the prescription for consultation ${c.publicId} (version ${versionNo}). Use the latest version.`,
            data: { consultationId, publicId: c.publicId, versionNo },
          })),
        );
        return version;
      });
      this.notifications.publish(outbox);
      return { ...versionView(issued), warnings: english.warnings };
    } catch (err) {
      await this.storage.discardObject(key);
      throw err;
    }
  }

  /**
   * Every issued version, newest or oldest first, for the doctor's own consultations that are still visible to them
   * (open, or closed within the doctor's window: the same rule as the dashboard). Nothing here is regenerated: names
   * and dates come from the rows written at issue time.
   */
  async historyForDoctor(
    doctorId: string,
    q: { q?: string; range: HistoryRange; from?: string; to?: string; sort: 'newest' | 'oldest'; page: number; pageSize: number },
  ) {
    const now = new Date();
    let issuedAt: Prisma.DateTimeFilter | undefined;
    if (q.range === '3m' || q.range === '6m') {
      const since = new Date(now);
      since.setMonth(since.getMonth() - (q.range === '3m' ? 3 : 6));
      issuedAt = { gte: since };
    } else if (q.range === 'custom') {
      if (!q.from || !q.to || q.from > q.to) throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: 'Choose a start date that is not after the end date.' });
      issuedAt = { gte: new Date(`${q.from}T00:00:00+05:30`), lt: new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 86_400_000) };
    }
    const digits = (q.q ?? '').replace(/\D/g, '');
    const search: Prisma.PrescriptionVersionWhereInput[] = q.q
      ? [
          {
            prescription: {
              consultation: {
                OR: [
                  { patient: { name: { contains: q.q, mode: 'insensitive' } } },
                  { familyMember: { name: { contains: q.q, mode: 'insensitive' } } },
                  ...(digits.length >= 3 ? [{ patient: { mobile: { contains: digits } } }] : []),
                ],
              },
            },
          },
        ]
      : [];
    const where: Prisma.PrescriptionVersionWhereInput = {
      ...(issuedAt && { issuedAt }),
      AND: search,
      prescription: {
        doctorId,
        consultation: {
          status: { not: ConsultationStatus.NOT_ACTIVATED },
          OR: [{ closedAt: null }, { closedAt: { gte: this.workflow.doctorVisibleSince(now) } }],
        },
      },
    };
    const [rows, total] = await Promise.all([
      this.prisma.prescriptionVersion.findMany({
        where,
        orderBy: [{ issuedAt: q.sort === 'newest' ? 'desc' : 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { prescription: { include: { consultation: { include: { patient: { select: { name: true, mobile: true } }, familyMember: true } } } } },
      }),
      this.prisma.prescriptionVersion.count({ where }),
    ]);
    return {
      items: rows.map((v) => {
        const c = v.prescription.consultation;
        return {
          consultationId: c.id,
          publicId: c.publicId,
          versionNo: v.versionNo,
          patientName: c.familyMember?.name ?? c.patient.name ?? 'Patient',
          patientMobile: c.patient.mobile,
          issuedAt: v.issuedAt.toISOString(),
          patientLanguage: v.patientLanguage,
        };
      }),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async pdfForDoctor(doctorId: string, consultationId: string, versionNo: number, ctx?: RequestContext) {
    await this.workflow.ownedByDoctor(doctorId, consultationId); // includes the 7-day window after closure
    const pdf = await this.openVersionPdf(consultationId, versionNo);
    await this.auditView(UserRole.DOCTOR, doctorId, consultationId, versionNo, ctx);
    return pdf;
  }

  // ============================================================================================ patient

  async getForPatient(patientId: string, consultationId: string) {
    const c = await this.workflow.ownedByPatient(patientId, consultationId);
    const p = await this.prisma.prescription.findUnique({
      where: { consultationId },
      include: { versions: { orderBy: { versionNo: 'desc' } } },
    });
    this.assertPatientAccess(c, p?.versions[0]?.issuedAt ?? null);
    if (!p || p.currentVersion === 0) throw notFound();
    const latest = p.versions[0];
    return {
      consultationId,
      currentVersion: p.currentVersion,
      documentId: p.documentId,
      latest: { ...versionView(latest), content: latest.content, header: latest.header },
      versions: p.versions.map(versionView),
    };
  }

  async pdfForPatient(patientId: string, consultationId: string, versionNo: number, ctx?: RequestContext) {
    const c = await this.workflow.ownedByPatient(patientId, consultationId);
    const latest = await this.prisma.prescriptionVersion.findFirst({ where: { prescription: { consultationId } }, orderBy: { versionNo: 'desc' }, select: { issuedAt: true } });
    this.assertPatientAccess(c, latest?.issuedAt ?? null);
    if (!latest) throw notFound();
    const pdf = await this.openVersionPdf(consultationId, versionNo);
    await this.auditView(UserRole.PATIENT, patientId, consultationId, versionNo, ctx);
    return pdf;
  }

  private auditView(role: UserRole, actorId: string, consultationId: string, versionNo: number, ctx?: RequestContext) {
    return this.audit.recordSafely({
      action: AuditAction.DOCUMENT_VIEWED, actorRole: role, actorId, targetType: 'Consultation',
      targetId: consultationId, metadata: { kind: 'PRESCRIPTION_PDF', versionNo }, ipAddress: ctx?.ipAddress,
    });
  }

  // ============================================================================================ helpers

  /** RET-04/05: the patient's window runs from the latest issued version (generation), in calendar days. */
  private assertPatientAccess(c: Consultation, generatedAt: Date | null) {
    if (!generatedAt) {
      if (c.status === 'NOT_ACTIVATED') throw notFound();
      return; // nothing issued yet: the caller answers 404
    }
    const d = evaluateDocumentAccess('DOCTOR_GENERATED', 'PATIENT', c, this.workflow.accessWindows, new Date(), generatedAt);
    if (!d.allowed) {
      if (d.reason === 'CONSULTATION_NOT_ACTIVE') throw notFound();
      throw new ConflictException({ code: 'DOCUMENT_ACCESS_EXPIRED', message: 'This prescription is no longer available.' });
    }
  }

  private renderer(language: string): PrescriptionRenderer | undefined {
    return this.renderers.find((r) => r.supports(language));
  }

  private async buildHeader(
    c: Consultation,
    doctor: { name: string; department: string; registrationNumber: string; registrationAuthority: string; email: string; qualifications: string | null; clinicName: string | null; clinicAddress: string | null; clinicPhone: string | null; letterhead: Prisma.JsonValue },
    now: Date,
  ): Promise<PrescriptionHeader> {
    const full = await this.prisma.consultation.findUniqueOrThrow({
      where: { id: c.id },
      include: { patient: { select: { name: true } }, familyMember: true },
    });
    const fm = full.familyMember;
    return {
      // Frozen into this version: later profile edits never change an issued prescription.
      doctor: {
        name: doctor.name, department: doctor.department, registrationNumber: doctor.registrationNumber, registrationAuthority: doctor.registrationAuthority,
        qualifications: doctor.qualifications, clinicName: doctor.clinicName, clinicAddress: doctor.clinicAddress, clinicPhone: doctor.clinicPhone, email: doctor.email,
      },
      patient: fm
        ? { id: patientRef(c.patientId), name: fm.name, age: full.patientAge ?? ageFrom(fm.dateOfBirth, now), gender: full.patientGender ?? fm.gender, relationship: fm.relationship }
        : { id: patientRef(c.patientId), name: full.patient.name ?? 'Patient', age: full.patientAge, gender: full.patientGender, relationship: null },
      consultationPublicId: full.publicId ?? full.id,
      consultationDate: c.createdAt.toISOString(),
      letterhead: printed(doctor.letterhead),
    };
  }

  private async readSignature(file: StoredFile): Promise<Buffer | null> {
    try {
      const { stream } = await this.storage.openObject(file);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks);
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw storageDown();
      if (err instanceof StorageObjectNotFoundError) {
        this.logger.error(`Signature file ${file.id} is missing from storage`);
        if (this.requireSignature) throw new ConflictException({ code: 'SIGNATURE_REQUIRED', message: 'Upload your signature again before issuing prescriptions.' });
        return null;
      }
      throw err;
    }
  }

  private async openVersionPdf(consultationId: string, versionNo: number): Promise<{ stream: Readable; sizeBytes: number; mimeType: string; fileName: string }> {
    const v = await this.prisma.prescriptionVersion.findFirst({
      where: { versionNo, prescription: { consultationId } },
      include: { documentVersion: { include: { storedFile: true } }, prescription: { include: { consultation: { select: { publicId: true } } } } },
    });
    if (!v) throw new NotFoundException({ code: 'PRESCRIPTION_VERSION_NOT_FOUND', message: 'That prescription version does not exist.' });
    const file = v.documentVersion.storedFile;
    try {
      const { stream, sizeBytes } = await this.storage.openObject(file);
      return { stream, sizeBytes, mimeType: 'application/pdf', fileName: `prescription-${v.prescription.consultation.publicId}-v${versionNo}.pdf` };
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw storageDown();
      if (err instanceof StorageObjectNotFoundError) {
        this.logger.error(`Prescription PDF ${file.id} is missing from storage`);
        throw new NotFoundException({ code: 'PRESCRIPTION_VERSION_NOT_FOUND', message: 'That prescription version does not exist.' });
      }
      throw err;
    }
  }
}

/** Short, stable patient reference for the printed page (patients have no separate public number). */
const patientRef = (patientId: string) => `PT-${patientId.slice(0, 8).toUpperCase()}`;

/** The published letterhead without its default consultation text, which never belongs in a header. */
function printed(json: Prisma.JsonValue): PrintedLetterhead | null {
  if (!json) return null;
  const { advice: _a, investigations: _i, followUp: _f, ...rest } = plainToInstance(LetterheadDto, json);
  return rest;
}

function assertOpen(c: Consultation): void {
  if (isClosed(c.status)) throw new ConflictException({ code: 'CONSULTATION_CLOSED', message: 'This consultation is closed.' });
}

function draftChanged(current: number) {
  return new ConflictException({
    code: 'DRAFT_CHANGED',
    message: 'The prescription was changed or issued meanwhile. Reload it and try again.',
    details: { draftRevision: current },
  });
}

function versionView(v: PrescriptionVersion) {
  return {
    versionNo: v.versionNo,
    issuedAt: v.issuedAt.toISOString(),
    amendmentReason: v.amendmentReason,
    contentSha256: v.contentSha256,
    patientLanguage: v.patientLanguage,
    translation: { status: v.translationStatus, note: v.translationNote },
  };
}
