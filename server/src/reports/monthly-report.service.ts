import { createHash } from 'node:crypto';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConsultationStatus,
  DocumentSource,
  FileCategory,
  MonthlyReport,
  MonthlyReportDeliveryStatus,
  MonthlyReportStatus,
  StoredFileStatus,
  UserRole,
} from '@prisma/client';
import { z } from 'zod';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { Env } from '../config/env';
import { FileStorageService } from '../file-storage/file-storage.service';
import { StorageObjectNotFoundError } from '../file-storage/storage-provider';
import { JobExtensions, MonthlyReportGenerator } from '../jobs/job-extensions';
import { JobQueueService } from '../jobs/job-queue.service';
import { JobRegistry } from '../jobs/job-registry';
import { JobContext, JobPermanentError, JobResult, sanitizeError } from '../jobs/job.types';
import { zonedParts, zonedTimeToUtc } from '../jobs/schedule-time';
import { NotificationType, NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { LegalHoldService } from '../retention/legal-hold.service';
import { ZipError, ZipWriter, readZip, safeSegment } from './zip-archive';
import { csvRow, formatPaise, localStamp, readmePdf } from './report-files';

export const REPORT_GENERATE_JOB = 'reports.doctor-generate';
export const REPORT_DELIVERY_SYNC_JOB = 'reports.delivery-sync';
export const MANIFEST_SCHEMA = 'meraapnadoc.monthly-report/1';

const CLOSED: ConsultationStatus[] = [ConsultationStatus.CLOSED_DOCTOR, ConsultationStatus.CLOSED_NO_ACTION, ConsultationStatus.CLOSED_AUTO];
const CLOSURE_LABEL: Partial<Record<ConsultationStatus, string>> = {
  CLOSED_DOCTOR: 'Closed by doctor',
  CLOSED_NO_ACTION: 'Closed without action',
  CLOSED_AUTO: 'Auto-closed (no results)',
};
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** A GENERATING report untouched this long belongs to a crashed attempt and may be taken over. */
const STALE_GENERATING_MS = 25 * 60_000;
const DOCTOR_PAGE = 500;
const CONSULTATION_PAGE = 200;
const utc = (d: Date) => d.toISOString().replace('Z', '');
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export type MissingReason = 'DELETED' | 'MISSING_OBJECT' | 'CORRUPT_SOURCE' | 'WITHHELD_LEGAL_HOLD' | 'NOT_OWNED';

interface ManifestDocument {
  path: string;
  consultation: string;
  kind: 'PRESCRIPTION' | 'PRESCRIPTION_TRANSLATION';
  versionNo: number;
  language?: string;
  sha256: string;
  bytes: number;
}

/** Doctor reference used in names and the manifest: not personal data, stable, unique enough with the month. */
export const doctorReference = (doctorId: string) => doctorId.replace(/-/g, '').slice(0, 10).toUpperCase();

/** [start, end) of a "YYYY-MM" month in `timeZone`. */
export function reportingWindow(period: string, timeZone: string): { start: Date; end: Date; label: string } {
  if (!PERIOD_RE.test(period)) throw new JobPermanentError('INVALID_PERIOD', 'Period must be YYYY-MM');
  const [y, m] = period.split('-').map(Number);
  const start = zonedTimeToUtc(y, m, 1, 0, timeZone);
  const end = zonedTimeToUtc(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1, 0, timeZone);
  const label = new Date(Date.UTC(y, m - 1, 15)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { start, end, label };
}

/** The most recent fully closed month at `now` in `timeZone`. */
export function previousPeriod(now: Date, timeZone: string): string {
  const p = zonedParts(now, timeZone);
  const y = p.month === 1 ? p.year - 1 : p.year;
  const m = p.month === 1 ? 12 : p.month - 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

/**
 * Phase 14 — monthly ZIP per doctor (RET-07..RET-10, BR-24, NOT-09), on the Phase 12 job system:
 *   reports.monthly-trigger (2nd of the month) → generate(period): one MonthlyReport row per eligible doctor
 *      (unique doctor+month) and one reports.doctor-generate job each — a re-run creates nothing new (TR-06).
 *   reports.doctor-generate → generateOne(): builds, verifies and stores that doctor's archive, then — in the SAME
 *      transaction that marks it GENERATED — queues the MONTHLY_ZIP_READY notification (doctor + owners) whose
 *      email goes through the Phase 11 outbox (retries, one email per recipient, never duplicated).
 *   reports.delivery-sync → follows the outbox and records DELIVERED / FAILED per report.
 * One doctor's failure never affects another's (separate jobs).
 */
@Injectable()
export class MonthlyReportService implements MonthlyReportGenerator, OnModuleInit {
  private readonly logger = new Logger('MonthlyReports');
  readonly timeZone: string;
  private readonly maxBytes: number;
  private readonly maxDocuments: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly holds: LegalHoldService,
    private readonly queue: JobQueueService,
    private readonly registry: JobRegistry,
    private readonly extensions: JobExtensions,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('JOBS_TIMEZONE', { infer: true });
    this.maxBytes = config.get('MONTHLY_REPORT_MAX_BYTES', { infer: true });
    this.maxDocuments = config.get('MONTHLY_REPORT_MAX_DOCUMENTS', { infer: true });
  }

  onModuleInit(): void {
    this.extensions.registerMonthlyReportGenerator(this);
    this.registry.register({
      type: REPORT_GENERATE_JOB,
      description: 'RET-07/08: build, verify and store one doctor’s monthly ZIP, then queue the NOT-09 notification',
      payload: z.object({ reportId: z.uuid() }).strict(),
      maxAttempts: 5,
      timeoutMs: 20 * 60_000,
      run: (p: { reportId: string }, ctx) => this.generateOne(p.reportId, ctx),
    });
    this.registry.register({
      type: REPORT_DELIVERY_SYNC_JOB,
      description: 'NOT-09: record monthly report email delivery from the email outbox',
      payload: z.object({}).strict(),
      maxAttempts: 3,
      timeoutMs: 5 * 60_000,
      run: async () => {
        const r = await this.syncDeliveries();
        return { outcome: r.changed ? 'DONE' : 'NOOP', summary: { ...r } };
      },
    });
    this.registry.registerSchedule({ type: REPORT_DELIVERY_SYNC_JOB, everyMinutes: 10, enabled: () => true });
  }

  // ===================================================================================== trigger (per month)
  async generate(period: string, ctx?: JobContext): Promise<JobResult> {
    const { start, end } = reportingWindow(period, this.timeZone);
    if (end > new Date()) throw new JobPermanentError('PERIOD_NOT_CLOSED', `Period ${period} has not ended yet`);
    let cursor = '00000000-0000-0000-0000-000000000000';
    const report = { period, doctors: 0, created: 0, queued: 0, alreadyDone: 0 };
    for (;;) {
      if (ctx?.signal.aborted) throw new Error('Aborted');
      // Eligible (RET-10 / HOI-04 interpretation): at least one consultation CLOSED in the month; account not
      // deleted and not NMC-rejected. The current subscription state does not matter (history is reported).
      const rows = await this.prisma.$queryRaw<{ doctor_id: string }[]>`
        SELECT DISTINCT c.doctor_id FROM consultations c JOIN doctors d ON d.id = c.doctor_id
        WHERE c.status IN ('CLOSED_DOCTOR', 'CLOSED_NO_ACTION', 'CLOSED_AUTO')
          AND c.closed_at >= ${utc(start)}::timestamp AND c.closed_at < ${utc(end)}::timestamp
          AND d.deleted_at IS NULL AND d.nmc_status <> 'REJECTED'
          AND c.doctor_id > ${cursor}::uuid
        ORDER BY c.doctor_id LIMIT ${DOCTOR_PAGE}`;
      if (rows.length === 0) break;
      for (const { doctor_id: doctorId } of rows) {
        report.doctors++;
        const r = await this.ensureReport(doctorId, period, start, end);
        if (r === 'CREATED') report.created++;
        if (r !== 'DONE') report.queued++;
        else report.alreadyDone++;
      }
      cursor = rows[rows.length - 1].doctor_id;
    }
    await this.audit.recordSafely({ action: AuditAction.MONTHLY_REPORT_RUN, targetType: 'MonthlyReportRun', targetId: period, metadata: { ...report, jobId: ctx?.jobId } });
    return { outcome: report.queued > 0 ? 'DONE' : 'NOOP', summary: report };
  }

  /** Create the (doctor, month) row once and queue its generation job (both idempotent). */
  private async ensureReport(doctorId: string, period: string, start: Date, end: Date): Promise<'CREATED' | 'QUEUED' | 'DONE'> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.monthlyReport.createMany({
        data: [{ doctorId, period, periodStart: start, periodEnd: end, timezone: this.timeZone }],
        skipDuplicates: true,
      });
      const rep = await tx.monthlyReport.findUniqueOrThrow({ where: { doctorId_period: { doctorId, period } } });
      if (rep.status !== MonthlyReportStatus.PENDING) return 'DONE'; // generated, failed (owner decides) or running
      await this.queue.enqueue({ type: REPORT_GENERATE_JOB, payload: { reportId: rep.id }, idempotencyKey: `monthly-report:${rep.id}:initial`, createdBy: 'MONTHLY_REPORT' }, tx);
      return count === 1 ? 'CREATED' : 'QUEUED';
    });
  }

  // ===================================================================================== one doctor
  async generateOne(reportId: string, ctx: JobContext): Promise<JobResult> {
    // 1. Claim (fenced by the attempt counter).
    const claim = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM monthly_reports WHERE id = ${reportId}::uuid FOR UPDATE`;
      if (!locked.length) return { kind: 'GONE' as const };
      const rep = await tx.monthlyReport.findUniqueOrThrow({ where: { id: reportId } });
      if (rep.status === MonthlyReportStatus.GENERATED || rep.status === MonthlyReportStatus.CANCELLED) return { kind: 'DONE' as const };
      if (rep.status === MonthlyReportStatus.GENERATING && rep.generationStartedAt && Date.now() - rep.generationStartedAt.getTime() < STALE_GENERATING_MS) {
        return { kind: 'BUSY' as const };
      }
      const updated = await tx.monthlyReport.update({
        where: { id: reportId },
        data: { status: MonthlyReportStatus.GENERATING, attempt: { increment: 1 }, generationStartedAt: new Date() },
      });
      await this.audit.record({ action: AuditAction.MONTHLY_REPORT_GENERATION_STARTED, targetType: 'MonthlyReport', targetId: reportId, metadata: { period: rep.period, attempt: updated.attempt, jobId: ctx.jobId } }, tx);
      return { kind: 'CLAIMED' as const, rep: updated, orphan: rep.pendingArchiveKey };
    });
    if (claim.kind === 'GONE' || claim.kind === 'DONE') return { outcome: 'ALREADY_DONE', summary: { reportId } };
    if (claim.kind === 'BUSY') throw new Error('Report is being generated by another worker'); // retried later
    const rep = claim.rep;

    // Clean up the object of an earlier interrupted attempt (uploaded but never recorded).
    if (claim.orphan) await this.cleanupOrphan(reportId, claim.orphan);

    let uploadedKey: string | null = null;
    try {
      const built = await this.build(rep, ctx);
      // 3. Store: record the key first, so a crash after the upload leaves a cleanable reference.
      const key = this.storage.reserveKey(FileCategory.MONTHLY_REPORT_ARCHIVE, 'zip');
      const { count } = await this.prisma.monthlyReport.updateMany({ where: { id: rep.id, attempt: rep.attempt, status: MonthlyReportStatus.GENERATING }, data: { pendingArchiveKey: key } });
      if (count === 0) return { outcome: 'ALREADY_DONE', summary: { reportId, superseded: true } };
      await this.storage.putAt(key, built.zip, 'application/zip');
      uploadedKey = key;
      await this.verifyStored(key, built.sha256);

      // 4. Complete + queue notifications atomically (fenced).
      const done = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM monthly_reports WHERE id = ${rep.id}::uuid FOR UPDATE`;
        const cur = await tx.monthlyReport.findUniqueOrThrow({ where: { id: rep.id } });
        if (cur.status !== MonthlyReportStatus.GENERATING || cur.attempt !== rep.attempt) return null;
        const file = await tx.storedFile.create({
          data: {
            category: FileCategory.MONTHLY_REPORT_ARCHIVE,
            storageProvider: this.storage.providerName,
            storageKey: key,
            mimeType: 'application/zip',
            sizeBytes: built.zip.length,
            sha256: built.sha256,
            originalName: built.name,
            doctorId: rep.doctorId,
          },
        });
        const now = new Date();
        const updated = await tx.monthlyReport.update({
          where: { id: rep.id },
          data: {
            status: MonthlyReportStatus.GENERATED,
            generatedAt: now,
            archiveFileId: file.id,
            archiveName: built.name,
            archiveSha256: built.sha256,
            archiveBytes: built.zip.length,
            consultationCount: built.counts.consultations,
            documentCount: built.counts.documents,
            missingDocumentCount: built.counts.missing,
            paymentCount: built.counts.payments,
            totalPaise: built.counts.totalPaise,
            pendingArchiveKey: null,
            failureReason: null,
            deliveryStatus: MonthlyReportDeliveryStatus.QUEUED,
            notifiedAt: now,
          },
        });
        const created = await this.notifyReady(tx, updated, built.periodLabel);
        await this.audit.record(
          {
            action: AuditAction.MONTHLY_REPORT_GENERATED,
            targetType: 'MonthlyReport',
            targetId: rep.id,
            metadata: { period: rep.period, doctor: doctorReference(rep.doctorId), attempt: rep.attempt, bytes: built.zip.length, sha256: built.sha256, ...built.counts, jobId: ctx.jobId },
          },
          tx,
        );
        return created;
      });
      if (!done) {
        await this.storage.removeOrphan(key).catch(() => undefined); // superseded attempt — drop our copy
        return { outcome: 'ALREADY_DONE', summary: { reportId, superseded: true } };
      }
      this.notifications.publish(done);
      this.logger.log(JSON.stringify({ event: 'monthly-report.generated', reportId, period: rep.period, documents: built.counts.documents, jobId: ctx.jobId }));
      return { outcome: 'DONE', summary: { reportId, period: rep.period, ...built.counts, bytes: built.zip.length } };
    } catch (err) {
      await this.fail(rep, err, ctx, uploadedKey);
      throw err;
    }
  }

  /** Record a failed attempt: back to PENDING for the next retry, or FAILED when retries are exhausted / permanent. */
  private async fail(rep: MonthlyReport, err: unknown, ctx: JobContext, uploadedKey: string | null) {
    const e = sanitizeError(err);
    const permanent = err instanceof JobPermanentError || (err instanceof ZipError && /TOO_LARGE|TOO_MANY/.test(err.message));
    const final = permanent || ctx.attempt >= ctx.maxAttempts;
    if (uploadedKey) {
      // The object was written but the report is not complete: remove it now (and keep the key for cleanup if that fails).
      await this.storage
        .removeOrphan(uploadedKey)
        .then(() => this.prisma.monthlyReport.updateMany({ where: { id: rep.id, pendingArchiveKey: uploadedKey }, data: { pendingArchiveKey: null } }))
        .catch(() => undefined);
    }
    await this.prisma.monthlyReport.updateMany({
      where: { id: rep.id, attempt: rep.attempt, status: MonthlyReportStatus.GENERATING },
      data: { status: final ? MonthlyReportStatus.FAILED : MonthlyReportStatus.PENDING, failureReason: `${e.category}: ${e.message}`.slice(0, 1000) },
    });
    const action = err instanceof ZipError && !permanent ? AuditAction.MONTHLY_REPORT_VALIDATION_FAILED : AuditAction.MONTHLY_REPORT_GENERATION_FAILED;
    await this.audit.recordSafely({ action, targetType: 'MonthlyReport', targetId: rep.id, metadata: { period: rep.period, attempt: rep.attempt, final, error: e.message, jobId: ctx.jobId } });
  }

  private async cleanupOrphan(reportId: string, key: string) {
    const recorded = await this.prisma.storedFile.findUnique({ where: { storageKey: key }, select: { id: true } });
    if (recorded) return; // it did complete — never delete a recorded archive
    await this.storage.removeOrphan(key);
    await this.prisma.monthlyReport.updateMany({ where: { id: reportId, pendingArchiveKey: key }, data: { pendingArchiveKey: null } });
  }

  /** Read the stored archive back through the storage abstraction and compare its checksum. */
  private async verifyStored(key: string, expected: string) {
    const { stream } = await this.storage.openObject({ storageKey: key, storageProvider: this.storage.providerName, status: StoredFileStatus.ACTIVE });
    const hash = createHash('sha256');
    for await (const chunk of stream) hash.update(chunk as Buffer);
    if (hash.digest('hex') !== expected) throw new ZipError('Stored archive does not match the generated archive');
  }

  // ===================================================================================== archive contents
  private async build(rep: MonthlyReport, ctx: JobContext) {
    const doctor = await this.prisma.doctor.findUniqueOrThrow({ where: { id: rep.doctorId }, select: { id: true, name: true } });
    const ref = doctorReference(doctor.id);
    const generatedAt = new Date();
    const zip = new ZipWriter(this.maxBytes, generatedAt);
    const documents: ManifestDocument[] = [];
    const missing: Array<{ consultation: string; kind: string; versionNo: number; reason: MissingReason }> = [];
    const consultations: Array<{ reference: string; closedAt: string; closureType: string; prescriptionVersions: number; testsRequested: number; folder: string }> = [];
    const consultationRows: string[] = [csvRow(['Consultation Reference', 'Activated At', 'Closed At', 'Closure Type', 'Prescription Versions', 'Tests Requested', 'Payment Reference'])];
    const ledgerRows: string[] = [csvRow(['Transaction Reference', 'Consultation Reference', 'Payment Date', 'Amount (INR)', 'Status', 'Currency', 'Gateway', 'Gateway Payment ID'])];
    const seenPayments = new Set<string>();
    let totalPaise = 0;
    let cursor: string | undefined;

    for (;;) {
      if (ctx.signal.aborted) throw new Error('Aborted');
      // Isolation: doctorId is part of every query — a report can never contain another doctor's consultations.
      const page = await this.prisma.consultation.findMany({
        where: { doctorId: rep.doctorId, status: { in: CLOSED }, closedAt: { gte: rep.periodStart, lt: rep.periodEnd } },
        orderBy: { id: 'asc' },
        take: CONSULTATION_PAGE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        select: {
          id: true,
          publicId: true,
          doctorId: true,
          status: true,
          activatedAt: true,
          closedAt: true,
          _count: { select: { testRequests: { where: { status: { not: 'CANCELLED' } } } } },
          ledgerEntry: { include: { payment: { select: { reference: true, status: true } } } },
          prescription: {
            select: {
              doctorId: true,
              versions: {
                orderBy: { versionNo: 'asc' },
                select: {
                  versionNo: true,
                  patientLanguage: true,
                  documentVersion: { select: { storedFile: true, document: { select: { consultationId: true, source: true } } } },
                  translatedVersion: { select: { storedFile: true, document: { select: { consultationId: true, source: true } } } },
                },
              },
            },
          },
        },
      });
      if (page.length === 0) break;
      cursor = page[page.length - 1].id;

      const fileIds = page.flatMap((c) => c.prescription?.versions.flatMap((v) => [v.documentVersion.storedFile.id, v.translatedVersion?.storedFile.id].filter((x): x is string => !!x)) ?? []);
      const held = await this.holds.activeFor(this.prisma, { fileIds, consultationIds: page.map((c) => c.id) });
      const heldIds = new Set(held.map((h) => h.targetId));

      for (const c of page) {
        const reference = safeSegment(c.publicId ?? c.id.slice(0, 8), 40);
        const folder = zip.uniqueName(`Consultation_Reports/Consultation_${reference}`);
        const versions = c.prescription?.doctorId === rep.doctorId ? c.prescription.versions : [];
        for (const v of versions) {
          const variants = [
            { kind: 'PRESCRIPTION' as const, dv: v.documentVersion, name: `Prescription_v${v.versionNo}.pdf`, language: undefined },
            ...(v.translatedVersion ? [{ kind: 'PRESCRIPTION_TRANSLATION' as const, dv: v.translatedVersion, name: `Prescription_v${v.versionNo}_${safeSegment(v.patientLanguage, 10)}.pdf`, language: v.patientLanguage }] : []),
          ];
          for (const item of variants) {
            const f = item.dv.storedFile;
            const doc = item.dv.document;
            const reason: MissingReason | null =
              doc.consultationId !== c.id || doc.source !== DocumentSource.DOCTOR_GENERATED || f.category !== FileCategory.DOCTOR_GENERATED_DOCUMENT
                ? 'NOT_OWNED'
                : f.status !== StoredFileStatus.ACTIVE
                  ? 'DELETED'
                  : heldIds.has(f.id) || heldIds.has(c.id)
                    ? 'WITHHELD_LEGAL_HOLD'
                    : null;
            if (reason) {
              missing.push({ consultation: reference, kind: item.kind, versionNo: v.versionNo, reason });
              continue;
            }
            const data = await this.readSource(f);
            if (data === 'MISSING') {
              missing.push({ consultation: reference, kind: item.kind, versionNo: v.versionNo, reason: 'MISSING_OBJECT' });
              continue;
            }
            const hash = sha256(data);
            if (hash !== f.sha256) {
              missing.push({ consultation: reference, kind: item.kind, versionNo: v.versionNo, reason: 'CORRUPT_SOURCE' });
              continue;
            }
            if (documents.length >= this.maxDocuments) throw new ZipError('ARCHIVE_TOO_MANY_DOCUMENTS');
            const path = zip.uniqueName(`${folder}/${item.name}`);
            zip.add(path, data);
            documents.push({ path, consultation: reference, kind: item.kind, versionNo: v.versionNo, ...(item.language ? { language: item.language } : {}), sha256: hash, bytes: data.length });
          }
        }
        // Ledger: verified (captured, ledger-recorded) consultation payments only; never subscription payments.
        const le = c.ledgerEntry;
        if (le && le.doctorId === rep.doctorId && !seenPayments.has(le.paymentId)) {
          seenPayments.add(le.paymentId);
          if (!Number.isSafeInteger(le.amountPaise) || le.amountPaise < 0) throw new JobPermanentError('INVALID_LEDGER_AMOUNT');
          totalPaise += le.amountPaise;
          ledgerRows.push(
            csvRow([le.payment.reference, reference, localStamp(le.paidAt, this.timeZone), { raw: formatPaise(le.amountPaise) }, 'CAPTURED', le.currency, le.gateway, le.gatewayPaymentId]),
          );
        }
        consultationRows.push(
          csvRow([reference, c.activatedAt ? localStamp(c.activatedAt, this.timeZone) : '', localStamp(c.closedAt!, this.timeZone), CLOSURE_LABEL[c.status] ?? c.status, { raw: String(versions.length) }, { raw: String(c._count.testRequests) }, le?.payment.reference ?? '']),
        );
        consultations.push({ reference, closedAt: c.closedAt!.toISOString(), closureType: c.status, prescriptionVersions: versions.length, testsRequested: c._count.testRequests, folder });
      }
      if (page.length < CONSULTATION_PAGE) break;
    }
    if (consultations.length === 0) throw new JobPermanentError('NO_ELIGIBLE_CONSULTATIONS', 'No consultations closed in this period');

    ledgerRows.push(csvRow(['TOTAL', '', '', { raw: formatPaise(totalPaise) }, '', 'INR', '', '']));
    const ledger = Buffer.from(`﻿${ledgerRows.join('\r\n')}\r\n`, 'utf8');
    const consultationsCsv = Buffer.from(`﻿${consultationRows.join('\r\n')}\r\n`, 'utf8');
    const { label } = reportingWindow(rep.period, this.timeZone);
    const counts = { consultations: consultations.length, documents: documents.length, missing: missing.length, payments: seenPayments.size, totalPaise };

    zip.add('Payment_Reports/Payment_Ledger.csv', ledger);
    zip.add('Payment_Reports/Consultations.csv', consultationsCsv);
    zip.add(
      'README.pdf',
      readmePdf(
        {
          doctorReference: ref,
          doctorName: doctor.name,
          period: rep.period,
          periodLabel: label,
          periodStart: localStamp(rep.periodStart, this.timeZone),
          periodEnd: localStamp(rep.periodEnd, this.timeZone),
          timezone: this.timeZone,
          generatedAt: localStamp(generatedAt, this.timeZone),
          consultations: counts.consultations,
          documents: counts.documents,
          missing: counts.missing,
          payments: counts.payments,
          total: formatPaise(totalPaise),
        },
        generatedAt,
      ),
    );
    const manifest = {
      schema: MANIFEST_SCHEMA,
      archiveVersion: 1,
      reportId: rep.id,
      doctorReference: ref,
      period: rep.period,
      periodStart: rep.periodStart.toISOString(),
      periodEnd: rep.periodEnd.toISOString(),
      timezone: this.timeZone,
      generatedAt: generatedAt.toISOString(),
      counts,
      consultations,
      documents,
      notIncluded: missing,
      ledger: { path: 'Payment_Reports/Payment_Ledger.csv', sha256: sha256(ledger), rows: counts.payments, totalPaise, currency: 'INR' },
      consultationIndex: { path: 'Payment_Reports/Consultations.csv', sha256: sha256(consultationsCsv) },
    };
    zip.add('Metadata/Report_Manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    const archive = zip.finish();
    this.validateArchive(archive, documents, ledger);
    return { zip: archive, sha256: sha256(archive), name: `MeraApnaDoc_Doctor_${ref}_${rep.period}.zip`, counts, periodLabel: label };
  }

  /** Open the finished archive and check every entry against what was meant to go in. */
  validateArchive(archive: Buffer, documents: ManifestDocument[], ledger: Buffer) {
    const entries = readZip(archive, { maxUncompressedBytes: this.maxBytes * 4 });
    const byName = new Map(entries.map((e) => [e.name, e.data]));
    const expected = ['README.pdf', 'Payment_Reports/Payment_Ledger.csv', 'Payment_Reports/Consultations.csv', 'Metadata/Report_Manifest.json', ...documents.map((d) => d.path)];
    if (entries.length !== expected.length || expected.some((n) => !byName.has(n))) throw new ZipError('Archive entries do not match the plan');
    for (const d of documents) if (sha256(byName.get(d.path)!) !== d.sha256) throw new ZipError('Document checksum mismatch inside the archive');
    if (!byName.get('Payment_Reports/Payment_Ledger.csv')!.equals(ledger)) throw new ZipError('Ledger mismatch inside the archive');
    const manifest = JSON.parse(byName.get('Metadata/Report_Manifest.json')!.toString('utf8')) as { documents: ManifestDocument[]; schema: string };
    if (manifest.schema !== MANIFEST_SCHEMA || manifest.documents.length !== documents.length) throw new ZipError('Manifest inconsistent with the archive');
    if (!byName.get('README.pdf')!.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new ZipError('README is not a PDF');
  }

  private async readSource(f: { storageKey: string; storageProvider: string; status: StoredFileStatus }): Promise<Buffer | 'MISSING'> {
    try {
      const { stream } = await this.storage.openObject(f);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks);
    } catch (err) {
      if (err instanceof StorageObjectNotFoundError) return 'MISSING';
      throw err; // storage unavailable etc. → retry the job
    }
  }

  // ===================================================================================== notification & delivery
  private async notifyReady(tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0], rep: MonthlyReport, label: string) {
    const owners = await tx.staffUser.findMany({ where: { role: 'ADMIN', active: true }, select: { id: true } });
    const doctorNote = await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: rep.doctorId }], {
      type: NotificationType.MONTHLY_ZIP_READY,
      title: `Your MeraApnaDoc Monthly Report – ${label}`,
      body: `Your report for ${label} is ready: ${rep.consultationCount} consultation(s), ${rep.documentCount} document(s). Sign in to MeraApnaDoc and open Monthly reports to download it.`,
      data: { reportId: rep.id, period: rep.period },
      dedupeKey: `monthly-report:${rep.id}`,
    });
    const ownerNotes = owners.length
      ? await this.notifications.create(tx, owners.map((o) => ({ role: UserRole.ADMIN, id: o.id })), {
          type: NotificationType.MONTHLY_ZIP_READY,
          title: `Monthly report ready – doctor ${doctorReference(rep.doctorId)} – ${label}`,
          body: `The ${label} archive for doctor ${doctorReference(rep.doctorId)} is ready (${rep.consultationCount} consultation(s)). Download it from the owner console.`,
          data: { reportId: rep.id, period: rep.period },
          dedupeKey: `monthly-report:${rep.id}`,
        })
      : [];
    const all = [...doctorNote, ...ownerNotes];
    for (const n of all) {
      const outbox = await tx.emailOutbox.findUnique({ where: { dedupeKey: `notification:${n.id}:email` }, select: { id: true } });
      await tx.monthlyReportDelivery.createMany({
        data: [{ reportId: rep.id, recipientRole: n.recipientRole, recipientId: n.recipientId, notificationId: n.id, emailOutboxId: outbox?.id ?? null }],
        skipDuplicates: true,
      });
    }
    return all;
  }

  /** Follow the email outbox: a report is DELIVERED only when the provider accepted every email. */
  async syncDeliveries(limit = 200): Promise<{ checked: number; changed: number }> {
    const reports = await this.prisma.monthlyReport.findMany({
      where: { deliveryStatus: { in: [MonthlyReportDeliveryStatus.QUEUED, MonthlyReportDeliveryStatus.PARTIAL, MonthlyReportDeliveryStatus.FAILED] } },
      orderBy: { updatedAt: 'asc' },
      take: limit,
      include: { deliveries: true },
    });
    let changed = 0;
    for (const r of reports) {
      const ids = r.deliveries.map((d) => d.emailOutboxId).filter((x): x is string => !!x);
      const rows = ids.length ? await this.prisma.emailOutbox.findMany({ where: { id: { in: ids } }, select: { status: true, sentAt: true } }) : [];
      const st = rows.map((x) => x.status);
      let next: MonthlyReportDeliveryStatus;
      if (st.some((s) => s === 'PENDING' || s === 'SENDING')) next = MonthlyReportDeliveryStatus.QUEUED;
      else if (st.length === 0 || st.every((s) => s === 'SKIPPED' || s === 'CANCELLED')) next = MonthlyReportDeliveryStatus.SKIPPED;
      else if (st.every((s) => s === 'SENT')) next = MonthlyReportDeliveryStatus.DELIVERED;
      else if (st.some((s) => s === 'SENT')) next = MonthlyReportDeliveryStatus.PARTIAL;
      else next = MonthlyReportDeliveryStatus.FAILED;
      if (next === r.deliveryStatus) continue;
      const deliveredAt = next === MonthlyReportDeliveryStatus.DELIVERED ? new Date(Math.max(...rows.map((x) => x.sentAt?.getTime() ?? 0))) : null;
      const { count } = await this.prisma.monthlyReport.updateMany({ where: { id: r.id, deliveryStatus: r.deliveryStatus }, data: { deliveryStatus: next, deliveredAt } });
      if (!count) continue;
      changed++;
      if (next === MonthlyReportDeliveryStatus.DELIVERED || next === MonthlyReportDeliveryStatus.FAILED || next === MonthlyReportDeliveryStatus.PARTIAL) {
        await this.audit.recordSafely({
          action: next === MonthlyReportDeliveryStatus.DELIVERED ? AuditAction.MONTHLY_REPORT_DELIVERED : AuditAction.MONTHLY_REPORT_DELIVERY_FAILED,
          targetType: 'MonthlyReport',
          targetId: r.id,
          metadata: { period: r.period, delivery: next, emails: st.length },
        });
      }
    }
    return { checked: reports.length, changed };
  }
}
