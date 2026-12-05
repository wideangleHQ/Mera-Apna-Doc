import { ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, RetentionDeletion, RetentionDeletionStatus, StoredFile, StoredFileStatus, UserRole } from '@prisma/client';
import { z } from 'zod';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { Env } from '../config/env';
import { FileStorageService } from '../file-storage/file-storage.service';
import { JobExtensions, RetentionExecutor } from '../jobs/job-extensions';
import { JobType } from '../jobs/job-handlers';
import { JobQueueService } from '../jobs/job-queue.service';
import { JobRegistry } from '../jobs/job-registry';
import { JobContext, JobPermanentError, JobResult, sanitizeError } from '../jobs/job.types';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';
import { Eligibility, RetentionEligibilityService } from './retention-eligibility.service';
import { calendarWindowOpenSince } from '../documents/document-access.policy';
import { MEDIA_POLICY_ID, RetentionPolicy, policyIdFromReason, policyReason } from './retention-policies';
import { RetentionPolicyService } from './retention-policy.service';

export const RETENTION_SCAN_JOB = 'retention.scan';
const utc = (d: Date) => d.toISOString().replace('Z', '');
/** A BLOCKED decision (e.g. legal hold) is looked at again after this long. */
const BLOCKED_RECHECK_MS = 6 * 3_600_000;
const SYSTEM = { actorRole: null, actorId: null } as const;

/**
 * Runs retention through the Phase 12 job system:
 *   retention.scan (hourly)  → finds files past their policy deadline, records a decision per file, and enqueues
 *                              files.retention-delete for the eligible ones (record + job in one transaction).
 *   files.retention-delete   → execute(): re-checks eligibility under the file's row lock, records the deletion
 *                              intent (PROCESSING), removes the object, verifies it is gone, then tombstones the file
 *                              (DELETED) and completes the record.
 *
 * Consistency: storage and the database cannot share a transaction, so the record's PROCESSING state is the
 * deletion intent. A retry that finds PROCESSING and the object already gone (crash or DB failure after storage
 * succeeded) only finalizes — it never "un-deletes" or re-decides. Object absence is treated as success (idempotent).
 */
@Injectable()
export class RetentionExecutionService implements RetentionExecutor, OnModuleInit {
  private readonly logger = new Logger('Retention');
  private readonly batch: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: RetentionPolicyService,
    private readonly eligibility: RetentionEligibilityService,
    private readonly storage: FileStorageService,
    private readonly audit: AuditService,
    private readonly queue: JobQueueService,
    private readonly registry: JobRegistry,
    private readonly extensions: JobExtensions,
    config: ConfigService<Env, true>,
  ) {
    this.batch = config.get('RETENTION_SCAN_BATCH', { infer: true });
  }

  onModuleInit(): void {
    this.extensions.registerRetentionExecutor(this);
    this.registry.register({
      type: RETENTION_SCAN_JOB,
      description: 'JOB-02 / RET-03: find files past their retention deadline and schedule their deletion (only enabled policies)',
      payload: z.object({}).strict(),
      maxAttempts: 3,
      timeoutMs: 15 * 60_000,
      run: async () => {
        const r = await this.scan();
        return { outcome: r.scheduled > 0 ? 'DONE' : 'NOOP', summary: { ...r } };
      },
    });
    this.registry.registerSchedule({
      type: RETENTION_SCAN_JOB,
      everyMinutes: 60,
      enabled: () => this.policies.activeDeletionPolicies().length > 0,
      disabledReason: () => (this.policies.activeDeletionPolicies().length ? undefined : 'no retention deletion policy is enabled'),
    });
  }

  // ============================================================================================== scan
  async scan(now = new Date()): Promise<{ policies: string[]; candidates: number; scheduled: number; blocked: number; errors: number }> {
    const report = { policies: [] as string[], candidates: 0, scheduled: 0, blocked: 0, errors: 0 };
    for (const policy of this.policies.activeDeletionPolicies()) {
      report.policies.push(policy.id);
      const ids = await this.candidates(policy, now, this.batch);
      report.candidates += ids.length;
      for (const id of ids) {
        try {
          const r = await this.schedule(policy, id, now);
          if (r === 'SCHEDULED') report.scheduled++;
          if (r === 'BLOCKED') report.blocked++;
        } catch (err) {
          report.errors++;
          this.logger.warn(`Retention scheduling of file ${id} failed: ${sanitizeError(err).message}`);
        }
      }
    }
    if (report.policies.length) await this.audit.recordSafely({ action: AuditAction.RETENTION_SCAN_RUN, targetType: 'RetentionPolicy', metadata: { ...report } });
    return report;
  }

  /**
   * Files that look due: active, covered category, every consultation using them closed before the cutoff, not a
   * library file, and with no open decision (a BLOCKED one is re-checked after BLOCKED_RECHECK_MS).
   */
  async candidates(policy: RetentionPolicy, now: Date, limit: number, opts: { includeDecided?: boolean } = {}): Promise<string[]> {
    if (policy.deletion.kind !== 'DELETE_FILE') return [];
    const { doctorAfterClosureDays, timeZone } = this.policies.settingsView;
    // An event before this instant has its N-calendar-day window over (client decision: calendar days).
    const cutoff = utc(calendarWindowOpenSince(now, policy.deletion.afterDays, timeZone));
    const doctorCutoff = utc(calendarWindowOpenSince(now, doctorAfterClosureDays, timeZone));
    const recheck = utc(new Date(now.getTime() - BLOCKED_RECHECK_MS));
    const categories = policy.fileCategories as string[];
    const undecided = Prisma.sql`(${opts.includeDecided ?? false}::boolean OR NOT EXISTS (
          SELECT 1 FROM retention_deletions r
          WHERE r.stored_file_id = sf.id AND r.policy_id = ${policy.id}
            AND (r.status <> 'BLOCKED' OR r.updated_at > ${recheck}::timestamp)))`;
    const rows =
      policy.deletion.referenceEvent === 'CONSULTATION_CLOSED'
        ? await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT sf.id FROM stored_files sf
      WHERE sf.status = 'ACTIVE' AND sf.category::text = ANY(${categories}::text[])
        AND EXISTS (SELECT 1 FROM consultation_documents cd WHERE cd.stored_file_id = sf.id)
        AND NOT EXISTS (
          SELECT 1 FROM consultation_documents cd JOIN consultations c ON c.id = cd.consultation_id
          WHERE cd.stored_file_id = sf.id AND (c.closed_at IS NULL OR c.closed_at >= ${cutoff}::timestamp))
        AND NOT EXISTS (SELECT 1 FROM patient_document_versions v WHERE v.stored_file_id = sf.id)
        AND ${undecided}
      ORDER BY sf.created_at ASC
      LIMIT ${limit}`
        : await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT sf.id FROM stored_files sf
      JOIN patient_document_versions v ON v.stored_file_id = sf.id
      JOIN patient_documents d ON d.id = v.document_id
      JOIN consultations c ON c.id = d.consultation_id
      WHERE sf.status = 'ACTIVE' AND sf.category::text = ANY(${categories}::text[])
        AND d.source = 'DOCTOR_GENERATED'
        AND c.closed_at IS NOT NULL AND c.closed_at < ${doctorCutoff}::timestamp
        AND (SELECT max(v2.created_at) FROM patient_document_versions v2 WHERE v2.document_id = d.id) < ${cutoff}::timestamp
        AND NOT EXISTS (
          SELECT 1 FROM consultation_documents cd JOIN consultations c2 ON c2.id = cd.consultation_id
          WHERE cd.stored_file_id = sf.id AND (c2.closed_at IS NULL OR c2.closed_at >= ${doctorCutoff}::timestamp))
        AND ${undecided}
      ORDER BY sf.created_at ASC
      LIMIT ${limit}`;
    return rows.map((r) => r.id);
  }

  /** Record the decision for one file and, if eligible, enqueue its deletion — atomically, under the file lock. */
  private async schedule(policy: RetentionPolicy, fileId: string, now: Date): Promise<'SCHEDULED' | 'BLOCKED' | 'SKIPPED'> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM stored_files WHERE id = ${fileId}::uuid FOR UPDATE`;
      if (locked.length === 0) return 'SKIPPED';
      const existing = await tx.retentionDeletion.findUnique({ where: { storedFileId_policyId: { storedFileId: fileId, policyId: policy.id } } });
      if (existing && existing.status !== RetentionDeletionStatus.BLOCKED) return 'SKIPPED'; // another scanner got here first
      const d = await this.eligibility.evaluate(fileId, policy.id, now, tx);
      if (!d.eligible) {
        if (d.reason === 'NOT_YET_DUE' || d.reason === 'ALREADY_DELETED' || d.reason === 'FILE_NOT_FOUND') return 'SKIPPED';
        await this.block(tx, policy, fileId, existing, d);
        return 'BLOCKED';
      }
      const rec = existing
        ? await tx.retentionDeletion.update({
            where: { id: existing.id },
            data: { status: RetentionDeletionStatus.SCHEDULED, round: { increment: 1 }, blockedReason: null, eligibleAt: d.eligibleAt!, scheduledAt: now, context: d.context as unknown as Prisma.InputJsonObject },
          })
        : await tx.retentionDeletion.create({
            data: {
              storedFileId: fileId,
              policyId: policy.id,
              policyVersion: policy.version,
              parameters: this.policies.parametersOf(policy) as Prisma.InputJsonObject,
              context: d.context as unknown as Prisma.InputJsonObject,
              eligibleAt: d.eligibleAt!,
              scheduledAt: now,
            },
          });
      await this.enqueue(tx, rec, policy, fileId);
      await this.audit.record({ action: AuditAction.RETENTION_DELETION_SCHEDULED, ...SYSTEM, targetType: 'StoredFile', targetId: fileId, metadata: { policy: policy.id, version: policy.version, deletion: rec.id, eligibleAt: d.eligibleAt!.toISOString() } }, tx);
      return 'SCHEDULED';
    });
  }

  private async enqueue(tx: PrismaTx, rec: RetentionDeletion, policy: RetentionPolicy, fileId: string) {
    const { job } = await this.queue.enqueue(
      { type: JobType.FILES_RETENTION_DELETE, payload: { fileId, reason: policyReason(policy.id) }, idempotencyKey: `retention-delete:${rec.id}:r${rec.round}`, createdBy: 'RETENTION' },
      tx,
    );
    await tx.retentionDeletion.update({ where: { id: rec.id }, data: { jobId: job.id } });
  }

  private async block(tx: PrismaTx, policy: RetentionPolicy, fileId: string, existing: RetentionDeletion | null, d: Eligibility) {
    const changed = !existing || existing.status !== RetentionDeletionStatus.BLOCKED || existing.blockedReason !== d.reason;
    if (existing) {
      // Always touch updated_at so the re-check interval restarts.
      await tx.retentionDeletion.update({ where: { id: existing.id }, data: { status: RetentionDeletionStatus.BLOCKED, blockedReason: d.reason } });
    } else {
      await tx.retentionDeletion.create({
        data: {
          storedFileId: fileId,
          policyId: policy.id,
          policyVersion: policy.version,
          parameters: this.policies.parametersOf(policy) as Prisma.InputJsonObject,
          context: d.context as unknown as Prisma.InputJsonObject,
          eligibleAt: d.eligibleAt ?? new Date(),
          status: RetentionDeletionStatus.BLOCKED,
          blockedReason: d.reason,
        },
      });
    }
    if (changed) {
      await this.audit.record({ action: AuditAction.RETENTION_DELETION_BLOCKED, ...SYSTEM, targetType: 'StoredFile', targetId: fileId, metadata: { policy: policy.id, reason: d.reason, holds: d.holdIds } }, tx);
    }
  }

  // ============================================================================================== execute (job)
  async execute(fileId: string, reason: string, ctx: JobContext): Promise<JobResult> {
    const policy = this.policies.find(policyIdFromReason(reason));
    if (!policy) throw new JobPermanentError('UNKNOWN_RETENTION_POLICY', `No retention policy for "${reason}"`);
    const now = new Date();

    // Phase 1 — decide under the file's row lock, then record the intent.
    const step = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM stored_files WHERE id = ${fileId}::uuid FOR UPDATE`;
      if (locked.length === 0) return { kind: 'GONE' as const };
      const file = await tx.storedFile.findUniqueOrThrow({ where: { id: fileId } });
      let rec = await tx.retentionDeletion.findUnique({ where: { storedFileId_policyId: { storedFileId: fileId, policyId: policy.id } } });

      if (file.status === StoredFileStatus.DELETED) {
        if (rec && rec.status !== RetentionDeletionStatus.COMPLETED) await this.complete(tx, file, rec, policy, { recovered: true });
        return { kind: 'ALREADY' as const };
      }
      // Recovery: the intent was recorded and the object is already gone (crash / DB failure after storage removal).
      // Reality wins — finalize, whatever has changed since (a hold cannot bring the object back).
      if (rec?.status === RetentionDeletionStatus.PROCESSING && !(await this.storage.objectExists(file))) {
        await this.complete(tx, file, rec, policy, { recovered: true });
        return { kind: 'RECOVERED' as const };
      }

      const d = await this.eligibility.evaluate(fileId, policy.id, now, tx);
      if (!d.eligible) {
        if (rec || d.reason !== 'FILE_NOT_FOUND') await this.block(tx, policy, fileId, rec, d);
        return { kind: 'BLOCKED' as const, reason: d.reason };
      }
      rec ??= await tx.retentionDeletion.create({
        data: { storedFileId: fileId, policyId: policy.id, policyVersion: policy.version, parameters: this.policies.parametersOf(policy) as Prisma.InputJsonObject, context: d.context as unknown as Prisma.InputJsonObject, eligibleAt: d.eligibleAt! },
      });
      rec = await tx.retentionDeletion.update({
        where: { id: rec.id },
        data: { status: RetentionDeletionStatus.PROCESSING, startedAt: now, jobId: ctx.jobId, blockedReason: null, context: d.context as unknown as Prisma.InputJsonObject },
      });
      await this.audit.record({ action: AuditAction.RETENTION_DELETION_STARTED, ...SYSTEM, targetType: 'StoredFile', targetId: fileId, metadata: { policy: policy.id, deletion: rec.id, attempt: ctx.attempt } }, tx);
      return { kind: 'PROCEED' as const, file, rec };
    });

    if (step.kind === 'GONE' || step.kind === 'ALREADY') return { outcome: 'ALREADY_DONE', summary: { fileId } };
    if (step.kind === 'RECOVERED') return { outcome: 'DONE', summary: { fileId, deleted: true, recovered: true } };
    if (step.kind === 'BLOCKED') return { outcome: 'NOOP', summary: { fileId, deleted: false, blocked: step.reason } };

    // Phase 2 — remove the object (outside any transaction), verified with the provider.
    try {
      const gone = await this.storage.removeObjectKeepRecord(step.file);
      if (!gone) throw new Error('Storage object still present after delete');
    } catch (err) {
      const e = sanitizeError(err);
      const last = ctx.attempt >= ctx.maxAttempts;
      await this.prisma.retentionDeletion.update({
        where: { id: step.rec.id },
        data: { lastError: `${e.category}: ${e.message}`.slice(0, 2000), ...(last ? { status: RetentionDeletionStatus.FAILED } : {}) },
      });
      if (last) {
        await this.audit.recordSafely({ action: AuditAction.RETENTION_DELETION_FAILED, ...SYSTEM, targetType: 'StoredFile', targetId: fileId, metadata: { policy: policy.id, deletion: step.rec.id, error: e.message } });
      }
      throw err; // Phase 12 retries with backoff; the record stays PROCESSING (intent) until then
    }

    // Phase 3 — tombstone the file and complete the record (once: a concurrent attempt may have finalized already).
    const finalized = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM stored_files WHERE id = ${fileId}::uuid FOR UPDATE`;
      const rec = await tx.retentionDeletion.findUniqueOrThrow({ where: { id: step.rec.id } });
      if (rec.status === RetentionDeletionStatus.COMPLETED) return false;
      await this.complete(tx, step.file, rec, policy, {});
      return true;
    });
    if (!finalized) return { outcome: 'ALREADY_DONE', summary: { fileId } };
    this.logger.log(JSON.stringify({ event: 'retention.file-deleted', fileId, policy: policy.id, deletion: step.rec.id, jobId: ctx.jobId }));
    return { outcome: 'DONE', summary: { fileId, deleted: true, policy: policy.id, category: step.file.category } };
  }

  private async complete(tx: PrismaTx, file: StoredFile, rec: RetentionDeletion, policy: RetentionPolicy, extra: { recovered?: boolean }) {
    const now = new Date();
    await tx.storedFile.updateMany({ where: { id: file.id, status: StoredFileStatus.ACTIVE }, data: { status: StoredFileStatus.DELETED, deletedAt: now } });
    await tx.retentionDeletion.update({ where: { id: rec.id }, data: { status: RetentionDeletionStatus.COMPLETED, completedAt: now, lastError: null } });
    await this.audit.record(
      {
        action: AuditAction.FILE_RETENTION_DELETED,
        ...SYSTEM,
        targetType: 'StoredFile',
        targetId: file.id,
        metadata: { policy: policy.id, version: rec.policyVersion, category: file.category, deletion: rec.id, context: rec.context, recovered: extra.recovered ?? false },
      },
      tx,
    );
  }

  // ============================================================================================== owner actions
  /** Re-queue a FAILED or BLOCKED deletion. It still has to pass the full eligibility check when it runs. */
  async retry(id: string, actor: { role: UserRole; id: string }): Promise<RetentionDeletion> {
    return this.prisma.$transaction(async (tx) => {
      const rec = await tx.retentionDeletion.findUnique({ where: { id } });
      if (!rec) throw new NotFoundException({ code: 'RETENTION_DELETION_NOT_FOUND', message: 'Deletion record not found' });
      const policy = this.policies.get(rec.policyId);
      if (!policy.deletionEnabled) throw new ConflictException({ code: 'RETENTION_POLICY_DISABLED', message: 'This retention policy is not enabled' });
      const { count } = await tx.retentionDeletion.updateMany({
        where: { id, status: { in: [RetentionDeletionStatus.FAILED, RetentionDeletionStatus.BLOCKED] } },
        data: { status: RetentionDeletionStatus.SCHEDULED, round: { increment: 1 }, scheduledAt: new Date(), blockedReason: null },
      });
      if (count === 0) throw new ConflictException({ code: 'RETENTION_DELETION_NOT_RETRYABLE', message: 'Only a failed or blocked deletion can be retried' });
      const updated = await tx.retentionDeletion.findUniqueOrThrow({ where: { id } });
      await this.enqueue(tx, updated, policy, rec.storedFileId);
      await this.audit.record({ action: AuditAction.RETENTION_DELETION_RETRY_REQUESTED, actorRole: actor.role, actorId: actor.id, targetType: 'StoredFile', targetId: rec.storedFileId, metadata: { deletion: id, previous: rec.status, round: updated.round } }, tx);
      return tx.retentionDeletion.findUniqueOrThrow({ where: { id } });
    });
  }

  /** Read-only impact preview of a policy (works even while it is disabled). Deletes nothing. */
  async preview(policyId: string, now = new Date()) {
    const policy = this.policies.get(policyId);
    if (policy.deletion.kind !== 'DELETE_FILE') return { policy: policy.id, destructive: false, deletionEnabled: false, note: 'This policy never deletes files' };
    const due = await this.candidates(policy, now, 5000, { includeDecided: true });
    const soon = await this.candidates(policy, new Date(now.getTime() + 7 * 86_400_000), 5000, { includeDecided: true });
    let heldByLegalHold = 0;
    for (const id of due.slice(0, 500)) {
      const d = await this.eligibility.evaluate(id, policy.id, now, this.prisma, { ignoreEnabled: true });
      if (d.reason === 'LEGAL_HOLD') heldByLegalHold++;
    }
    const [byStatus, sharedLibraryProtected] = await Promise.all([
      this.prisma.retentionDeletion.groupBy({ by: ['status'], where: { policyId: policy.id }, _count: { _all: true } }),
      policy.id === MEDIA_POLICY_ID
        ? this.prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(DISTINCT cd.stored_file_id) AS n FROM consultation_documents cd
        JOIN patient_document_versions v ON v.stored_file_id = cd.stored_file_id
        JOIN stored_files sf ON sf.id = cd.stored_file_id AND sf.category::text <> 'DOCTOR_GENERATED_DOCUMENT'`
        : Promise.resolve([{ n: 0n }]),
    ]);
    return {
      policy: policy.id,
      version: policy.version,
      deletionEnabled: policy.deletionEnabled,
      disabledReason: policy.disabledReason,
      parameters: this.policies.parametersOf(policy),
      dueNow: { files: due.length, cappedAt: 5000, heldByLegalHold, checkedForHolds: Math.min(500, due.length) },
      dueWithin7Days: Math.max(0, soon.length - due.length),
      protectedSharedLibraryFiles: Number(sharedLibraryProtected[0]?.n ?? 0),
      decisions: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
    };
  }

  async list(q: { status?: RetentionDeletionStatus; policyId?: string; page: number; pageSize: number }) {
    const where: Prisma.RetentionDeletionWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.policyId ? { policyId: q.policyId } : {}) };
    const [total, items] = await Promise.all([
      this.prisma.retentionDeletion.count({ where }),
      this.prisma.retentionDeletion.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items: items.map(toDeletionView) };
  }

  async get(id: string) {
    const rec = await this.prisma.retentionDeletion.findUnique({ where: { id }, include: { storedFile: { select: { category: true, status: true, deletedAt: true, sizeBytes: true } } } });
    if (!rec) throw new NotFoundException({ code: 'RETENTION_DELETION_NOT_FOUND', message: 'Deletion record not found' });
    return { ...toDeletionView(rec), file: rec.storedFile };
  }
}

/** Owner view: ids and states only — never storage keys, file names or contents. */
export function toDeletionView(r: RetentionDeletion) {
  return {
    id: r.id,
    storedFileId: r.storedFileId,
    policyId: r.policyId,
    policyVersion: r.policyVersion,
    parameters: r.parameters,
    context: r.context,
    status: r.status,
    round: r.round,
    eligibleAt: r.eligibleAt,
    scheduledAt: r.scheduledAt,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    blockedReason: r.blockedReason,
    lastError: r.lastError,
    jobId: r.jobId,
  };
}
