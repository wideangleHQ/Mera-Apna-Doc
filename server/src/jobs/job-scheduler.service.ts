import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JobStatus } from '@prisma/client';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { JobQueueService } from './job-queue.service';
import { JobRegistry } from './job-registry';
import { JobType } from './job-handlers';
import { Slot, intervalSlot, monthlySlot } from './schedule-time';

export interface RecurringJob {
  type: string;
  /** Human-readable schedule for the owner. */
  schedule: string;
  enabled: boolean;
  /** Why it is off, when it is. */
  disabledReason?: string;
  priority: number;
  slot(now: Date): Slot;
}

const TICK_MS = 30_000;

/**
 * Turns recurring schedules into jobs. Each tick computes the current slot of every schedule and enqueues one job
 * keyed "<type>@<slot>" — the unique key makes this safe on any number of instances, and a restart simply enqueues
 * the current slot (no backlog of missed slots: every recurring job is a sweep that catches up on its own).
 */
@Injectable()
export class JobSchedulerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('JobScheduler');
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private readonly queue: JobQueueService,
    private readonly registry: JobRegistry,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Recurring schedules, built from configuration. */
  recurring(): RecurringJob[] {
    const c = <K extends keyof Env>(k: K) => this.config.get(k, { infer: true }) as Env[K];
    const disabled = new Set(c('JOBS_DISABLED'));
    const tz = c('JOBS_TIMEZONE');
    const every = (type: string, minutes: number, priority = 0, off?: string): RecurringJob => ({
      type,
      schedule: `every ${minutes} min`,
      enabled: !off && !disabled.has(type),
      disabledReason: off ?? (disabled.has(type) ? 'JOBS_DISABLED' : undefined),
      priority,
      slot: (now) => intervalSlot(now, minutes),
    });
    const day = c('MONTHLY_REPORT_DAY');
    const hour = c('MONTHLY_REPORT_HOUR');
    return [
      every(JobType.CONSULTATION_AUTO_CLOSE, c('AUTO_CLOSE_INTERVAL_MINUTES'), 5, c('AUTO_CLOSE_JOB_ENABLED') ? undefined : 'AUTO_CLOSE_JOB_ENABLED=false'),
      every(JobType.SUBSCRIPTION_EVALUATE, 15, 5),
      every(JobType.SUBSCRIPTION_REMINDERS, 60),
      every(JobType.EMAIL_OUTBOX, 1, 10),
      every(JobType.PAYMENTS_RECONCILE, 10, 5),
      every(JobType.DOCTOR_PAYMENTS_RECONCILE, 10, 5),
      every(JobType.FILES_PURGE_PENDING, 60),
      every(JobType.JOBS_PRUNE_HISTORY, 1440, -5, c('JOB_HISTORY_RETENTION_DAYS') ? undefined : 'JOB_HISTORY_RETENTION_DAYS not set'),
      {
        type: JobType.MONTHLY_REPORT_TRIGGER,
        schedule: `monthly, day ${day} at ${String(hour).padStart(2, '0')}:00 ${tz}`,
        enabled: c('MONTHLY_REPORT_TRIGGER_ENABLED') && !disabled.has(JobType.MONTHLY_REPORT_TRIGGER),
        disabledReason: !c('MONTHLY_REPORT_TRIGGER_ENABLED') ? 'MONTHLY_REPORT_TRIGGER_ENABLED=false (Phase 14)' : disabled.has(JobType.MONTHLY_REPORT_TRIGGER) ? 'JOBS_DISABLED' : undefined,
        priority: 0,
        slot: (now) => monthlySlot(now, day, hour, tz),
      },
      ...this.registry.moduleSchedules().map((m) => {
        const off = m.enabled() ? undefined : (m.disabledReason?.() ?? 'disabled');
        return every(m.type, m.everyMinutes, m.priority ?? 0, off);
      }),
    ];
  }

  onApplicationBootstrap(): void {
    if (!this.config.get('JOBS_SCHEDULER_ENABLED', { infer: true })) {
      this.logger.log('Job scheduler disabled on this instance (JOBS_SCHEDULER_ENABLED=false)');
      return;
    }
    const unknown = this.recurring().filter((r) => !this.registry.get(r.type));
    if (unknown.length) throw new Error(`Recurring jobs without a handler: ${unknown.map((u) => u.type).join(', ')}`);
    this.logger.log(`Job scheduler started: ${this.recurring().filter((r) => r.enabled).map((r) => `${r.type} (${r.schedule})`).join(', ')}`);
    const loop = () => {
      void this.tick().finally(() => {
        this.timer = setTimeout(loop, TICK_MS);
        this.timer.unref();
      });
    };
    loop();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Enqueue the current slot of every enabled schedule. Returns the types that got a new job. */
  async tick(now = new Date()): Promise<string[]> {
    if (this.ticking) return [];
    this.ticking = true;
    const created: string[] = [];
    try {
      for (const r of this.recurring()) {
        if (!r.enabled) continue;
        try {
          const slot = r.slot(now);
          if (slot.runAt > now) continue;
          const res = await this.queue.enqueue({ type: r.type, payload: slot.payload, idempotencyKey: `${r.type}@${slot.key}`, runAt: slot.runAt, priority: r.priority, createdBy: 'SCHEDULER' });
          if (res.created) created.push(r.type);
        } catch (err) {
          this.logger.error(`Scheduling ${r.type} failed: ${(err as Error).message}`);
        }
      }
    } finally {
      this.ticking = false;
    }
    return created;
  }

  /** Owner view: every schedule with its latest job and next run. */
  async overview(now = new Date()) {
    const list = this.recurring();
    const latest = await Promise.all(
      list.map((r) =>
        this.prisma.backgroundJob.findFirst({
          where: { type: r.type, createdBy: 'SCHEDULER' },
          orderBy: { runAt: 'desc' },
          select: { id: true, status: true, runAt: true, finishedAt: true, lastError: true },
        }),
      ),
    );
    const lastSuccess = await Promise.all(
      list.map((r) => this.prisma.backgroundJob.findFirst({ where: { type: r.type, status: JobStatus.COMPLETED }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true } })),
    );
    return list.map((r, i) => {
      const slot = r.slot(now);
      return {
        type: r.type,
        description: this.registry.get(r.type)?.description ?? null,
        schedule: r.schedule,
        enabled: r.enabled,
        disabledReason: r.disabledReason ?? null,
        nextRunAt: r.enabled ? (slot.runAt > now ? slot.runAt : slot.next) : null,
        lastJob: latest[i],
        lastSucceededAt: lastSuccess[i]?.finishedAt ?? null,
      };
    });
  }
}
