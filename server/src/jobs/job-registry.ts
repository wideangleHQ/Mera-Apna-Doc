import { Injectable } from '@nestjs/common';
import { JOB_TYPE_PATTERN, JobHandler } from './job.types';

export interface ModuleSchedule {
  type: string;
  everyMinutes: number;
  priority?: number;
  /** Evaluated at each tick, so configuration is respected. */
  enabled: () => boolean;
  disabledReason?: () => string | undefined;
}

/** Every job type the application can run. Handlers register themselves at module start-up. */
@Injectable()
export class JobRegistry {
  private readonly handlers = new Map<string, JobHandler<object>>();
  private readonly schedules: ModuleSchedule[] = [];

  /** Recurring schedule contributed by a feature module (merged into the scheduler's list). */
  registerSchedule(s: ModuleSchedule): void {
    if (this.schedules.some((x) => x.type === s.type)) throw new Error(`Schedule for "${s.type}" is registered twice`);
    if (!Number.isInteger(s.everyMinutes) || s.everyMinutes < 1) throw new Error(`Schedule for "${s.type}": everyMinutes must be a positive integer`);
    this.schedules.push(s);
  }

  moduleSchedules(): readonly ModuleSchedule[] {
    return this.schedules;
  }

  register<P extends object>(handler: JobHandler<P>): void {
    if (!JOB_TYPE_PATTERN.test(handler.type)) throw new Error(`Invalid job type "${handler.type}"`);
    if (this.handlers.has(handler.type)) throw new Error(`Job type "${handler.type}" is registered twice`);
    if (handler.timeoutMs < 1000) throw new Error(`Job type "${handler.type}": timeout must be at least 1 s`);
    this.handlers.set(handler.type, handler as unknown as JobHandler<object>);
  }

  get(type: string): JobHandler<object> | undefined {
    return this.handlers.get(type);
  }

  types(): string[] {
    return [...this.handlers.keys()].sort();
  }

  all(): JobHandler<object>[] {
    return this.types().map((t) => this.handlers.get(t)!);
  }
}
