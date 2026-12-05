import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { MonthlyReport, MonthlyReportDelivery, MonthlyReportStatus, Prisma, UserRole } from '@prisma/client';
import type { Readable } from 'node:stream';
import { AuditAction, AuditService } from '../audit/audit.service';
import { FileStorageService } from '../file-storage/file-storage.service';
import { JobType } from '../jobs/job-handlers';
import { JobQueueService } from '../jobs/job-queue.service';
import { PrismaService } from '../prisma/prisma.service';
import { REPORT_GENERATE_JOB, MonthlyReportService, doctorReference, reportingWindow } from './monthly-report.service';
import { formatPaise } from './report-files';

type Actor = { role: UserRole; id: string };

/** Doctor / owner view: states, counts and checksums only — never storage keys. */
export function toReportView(r: MonthlyReport) {
  return {
    id: r.id,
    period: r.period,
    periodStart: r.periodStart.toISOString(),
    periodEnd: r.periodEnd.toISOString(),
    timezone: r.timezone,
    status: r.status,
    generatedAt: r.generatedAt?.toISOString() ?? null,
    archive: r.status === MonthlyReportStatus.GENERATED ? { name: r.archiveName, bytes: r.archiveBytes, sha256: r.archiveSha256 } : null,
    consultationCount: r.consultationCount,
    documentCount: r.documentCount,
    missingDocumentCount: r.missingDocumentCount,
    paymentCount: r.paymentCount,
    totalPaise: r.totalPaise,
    total: formatPaise(r.totalPaise),
    currency: r.currency,
    deliveryStatus: r.deliveryStatus,
    deliveredAt: r.deliveredAt?.toISOString() ?? null,
  };
}

function toOwnerView(r: MonthlyReport & { deliveries?: MonthlyReportDelivery[] }) {
  return {
    ...toReportView(r),
    doctorId: r.doctorId,
    doctorReference: doctorReference(r.doctorId),
    attempt: r.attempt,
    failureReason: r.failureReason,
    deliveries: r.deliveries?.map((d) => ({ recipientRole: d.recipientRole, recipientId: d.recipientId, notificationId: d.notificationId, emailOutboxId: d.emailOutboxId })),
  };
}

const notFound = () => new NotFoundException({ code: 'MONTHLY_REPORT_NOT_FOUND', message: 'Monthly report not found' });

/** Report access for doctors (own reports only — identity from the session) and the owner. Every download is audited. */
@Injectable()
export class MonthlyReportAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly audit: AuditService,
    private readonly queue: JobQueueService,
    private readonly reports: MonthlyReportService,
  ) {}

  // ------------------------------------------------------------------------------------------------- doctor
  async listForDoctor(doctorId: string, q: { page: number; pageSize: number }) {
    const where = { doctorId };
    const [total, items] = await Promise.all([
      this.prisma.monthlyReport.count({ where }),
      this.prisma.monthlyReport.findMany({ where, orderBy: { period: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items: items.map(toReportView) };
  }

  async getForDoctor(doctorId: string, id: string) {
    const r = await this.prisma.monthlyReport.findFirst({ where: { id, doctorId } });
    if (!r) throw notFound();
    return toReportView(r);
  }

  async downloadForDoctor(doctorId: string, id: string, actor: Actor) {
    const r = await this.prisma.monthlyReport.findFirst({ where: { id, doctorId }, include: { archiveFile: true } });
    if (!r) throw notFound();
    return this.open(r, actor);
  }

  // ------------------------------------------------------------------------------------------------- owner
  async list(q: { period?: string; status?: MonthlyReportStatus; doctorId?: string; page: number; pageSize: number }) {
    const where: Prisma.MonthlyReportWhereInput = { ...(q.period ? { period: q.period } : {}), ...(q.status ? { status: q.status } : {}), ...(q.doctorId ? { doctorId: q.doctorId } : {}) };
    const [total, items] = await Promise.all([
      this.prisma.monthlyReport.count({ where }),
      this.prisma.monthlyReport.findMany({ where, orderBy: [{ period: 'desc' }, { createdAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items: items.map((r) => toOwnerView(r)) };
  }

  async get(id: string, actor: Actor) {
    const r = await this.prisma.monthlyReport.findUnique({ where: { id }, include: { deliveries: true } });
    if (!r) throw notFound();
    await this.audit.recordSafely({ action: AuditAction.MONTHLY_REPORT_VIEWED, actorRole: actor.role, actorId: actor.id, targetType: 'MonthlyReport', targetId: id, metadata: { period: r.period } });
    return toOwnerView(r);
  }

  async download(id: string, actor: Actor) {
    const r = await this.prisma.monthlyReport.findUnique({ where: { id }, include: { archiveFile: true } });
    if (!r) throw notFound();
    return this.open(r, actor);
  }

  /** Re-queue a FAILED report (a new attempt; the old job history stays). */
  async regenerate(id: string, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.monthlyReport.updateMany({ where: { id, status: MonthlyReportStatus.FAILED }, data: { status: MonthlyReportStatus.PENDING } });
      if (!count) {
        if (!(await tx.monthlyReport.findUnique({ where: { id }, select: { id: true } }))) throw notFound();
        throw new ConflictException({ code: 'MONTHLY_REPORT_NOT_FAILED', message: 'Only a failed report can be regenerated' });
      }
      const r = await tx.monthlyReport.findUniqueOrThrow({ where: { id } });
      await this.queue.enqueue({ type: REPORT_GENERATE_JOB, payload: { reportId: id }, idempotencyKey: `monthly-report:${id}:regen:${r.attempt}`, createdBy: `${actor.role}:${actor.id}` }, tx);
      await this.audit.record({ action: AuditAction.MONTHLY_REPORT_REGENERATE_REQUESTED, actorRole: actor.role, actorId: actor.id, targetType: 'MonthlyReport', targetId: id, metadata: { period: r.period, attempt: r.attempt } }, tx);
      return toOwnerView(r);
    });
  }

  /** Run (or re-run) the monthly trigger for a closed month — e.g. a backfill. Idempotent per (doctor, month). */
  async run(period: string, actor: Actor) {
    const { end } = reportingWindow(period, this.reports.timeZone);
    if (end > new Date()) throw new ConflictException({ code: 'PERIOD_NOT_CLOSED', message: 'That month has not ended yet' });
    const minute = new Date().toISOString().slice(0, 16);
    const { job, created } = await this.queue.enqueue({
      type: JobType.MONTHLY_REPORT_TRIGGER,
      payload: { period, timezone: this.reports.timeZone },
      idempotencyKey: `${JobType.MONTHLY_REPORT_TRIGGER}@manual:${period}:${minute}`,
      createdBy: `${actor.role}:${actor.id}`,
    });
    await this.audit.recordSafely({ action: AuditAction.MONTHLY_REPORT_RUN_REQUESTED, actorRole: actor.role, actorId: actor.id, targetType: 'MonthlyReportRun', targetId: period, metadata: { jobId: job.id, created } });
    return { period, jobId: job.id, created };
  }

  // ------------------------------------------------------------------------------------------------- shared
  private async open(r: MonthlyReport & { archiveFile: { storageKey: string; storageProvider: string; status: 'ACTIVE' | 'PENDING_DELETION' | 'DELETED' } | null }, actor: Actor): Promise<{ stream: Readable; sizeBytes: number; fileName: string }> {
    if (r.status !== MonthlyReportStatus.GENERATED || !r.archiveFile) {
      throw new ConflictException({ code: 'MONTHLY_REPORT_NOT_READY', message: 'This report is not available for download' });
    }
    const opened = await this.storage.openObject(r.archiveFile); // 410 if the archive was deleted
    await this.audit.record({ action: AuditAction.MONTHLY_REPORT_DOWNLOADED, actorRole: actor.role, actorId: actor.id, targetType: 'MonthlyReport', targetId: r.id, metadata: { period: r.period, bytes: r.archiveBytes } });
    return { stream: opened.stream, sizeBytes: opened.sizeBytes, fileName: r.archiveName! };
  }
}
