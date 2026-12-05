import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AuditAction, AuditService } from '../audit/audit.service';
import { calendarWindowOpenSince } from '../documents/document-access.policy';
import { JobRegistry } from '../jobs/job-registry';
import { PrismaService } from '../prisma/prisma.service';
import { AUDIT_POLICY_ID } from './retention-policies';
import { RetentionPolicyService } from './retention-policy.service';

export const AUDIT_PRUNE_JOB = 'audit.prune';
const BATCH = 5000;
const MAX_BATCHES = 40;
const utc = (d: Date) => d.toISOString().replace('Z', '');

/**
 * RET-11 audit retention: removes audit entries older than AUDIT_LOG_RETENTION_DAYS (≥ 365, DPDP Rules 2025 r.8(3);
 * default 3 years). Entries about — or made by — a record under an active legal hold are kept. The database itself
 * refuses any audit DELETE that is younger than 365 days or not made inside this job's guarded transaction.
 */
@Injectable()
export class AuditRetentionService implements OnModuleInit {
  private readonly logger = new Logger('AuditRetention');

  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: RetentionPolicyService,
    private readonly audit: AuditService,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      type: AUDIT_PRUNE_JOB,
      description: 'RET-11: remove audit entries past the retention period (legal holds respected)',
      payload: z.object({}).strict(),
      maxAttempts: 3,
      timeoutMs: 30 * 60_000,
      run: async () => {
        const r = await this.prune();
        return { outcome: r.deleted > 0 ? 'DONE' : 'NOOP', summary: { ...r, cutoff: r.cutoff.toISOString() } };
      },
    });
    this.registry.registerSchedule({ type: AUDIT_PRUNE_JOB, everyMinutes: 24 * 60, enabled: () => this.policy().deletionEnabled });
  }

  private policy() {
    return this.policies.get(AUDIT_POLICY_ID);
  }

  async prune(now = new Date()): Promise<{ deleted: number; cutoff: Date; retentionDays: number }> {
    const p = this.policy();
    const retentionDays = p.deletion.kind === 'PRUNE_RECORDS' ? p.deletion.afterDays : 0;
    const cutoff = calendarWindowOpenSince(now, retentionDays, this.policies.settingsView.timeZone);
    if (!p.deletionEnabled || retentionDays < 365) return { deleted: 0, cutoff, retentionDays };
    let deleted = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const n = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL app.audit_prune = 'on'`);
        return tx.$executeRaw`
          DELETE FROM audit_logs WHERE id IN (
            SELECT a.id FROM audit_logs a
            WHERE a.created_at < ${utc(cutoff)}::timestamp
              AND NOT EXISTS (
                SELECT 1 FROM legal_holds h
                WHERE h.released_at IS NULL AND (h.target_id::text = a.target_id OR h.target_id = a.actor_id))
            ORDER BY a.id
            LIMIT ${BATCH})`;
      });
      deleted += n;
      if (n < BATCH) break;
    }
    if (deleted > 0) {
      await this.audit.recordSafely({ action: AuditAction.AUDIT_LOG_PRUNED, targetType: 'RetentionPolicy', targetId: AUDIT_POLICY_ID, metadata: { deleted, before: cutoff.toISOString(), retentionDays } });
      this.logger.log(JSON.stringify({ event: 'audit.pruned', deleted, before: cutoff.toISOString() }));
    }
    return { deleted, cutoff, retentionDays };
  }
}
