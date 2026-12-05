import { Injectable, Logger } from '@nestjs/common';
import type { JobContext, JobResult } from './job.types';

/**
 * Phase 14 plugs in here: generates the monthly packages for a closed period ("YYYY-MM"). Must be idempotent per
 * (doctor, month) (TR-06) — the trigger job may run again after a failure.
 */
export interface MonthlyReportGenerator {
  generate(period: string, ctx: JobContext): Promise<JobResult>;
}

/**
 * Phase 13 plugs in here: performs one retention deletion. It must re-validate eligibility itself (never trusting
 * the job payload), respect legal holds, and record the real storage outcome.
 */
export interface RetentionExecutor {
  execute(fileId: string, reason: string, ctx: JobContext): Promise<JobResult>;
}

/** Default when no retention engine is installed: nothing is ever deleted. */
export const DENY_ALL_RETENTION: RetentionExecutor = {
  execute: async (fileId) => ({ outcome: 'NOOP', summary: { fileId, deleted: false, refused: 'NO_RETENTION_ENGINE' } }),
};

/** Extension points that later phases register into (in their module's onModuleInit). */
@Injectable()
export class JobExtensions {
  private readonly logger = new Logger(JobExtensions.name);
  private generator: MonthlyReportGenerator | null = null;
  private executor: RetentionExecutor = DENY_ALL_RETENTION;

  get monthlyReportGenerator(): MonthlyReportGenerator | null {
    return this.generator;
  }

  get retentionExecutor(): RetentionExecutor {
    return this.executor;
  }

  registerMonthlyReportGenerator(g: MonthlyReportGenerator): void {
    if (this.generator) throw new Error('A monthly report generator is already registered');
    this.generator = g;
    this.logger.log('Monthly report generator registered');
  }

  registerRetentionExecutor(e: RetentionExecutor): void {
    if (this.executor !== DENY_ALL_RETENTION) throw new Error('A retention executor is already registered');
    this.executor = e;
    this.logger.log('Retention executor registered');
  }
}
