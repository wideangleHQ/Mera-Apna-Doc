import { BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';

/**
 * Tracks whether this instance is shutting down (Phase 16).
 *
 * On SIGTERM, Nest calls beforeApplicationShutdown BEFORE closing the HTTP server. We flip to "draining" so
 * GET /health/ready answers 503 — the load balancer stops sending new requests — then wait SHUTDOWN_DRAIN_SECONDS
 * (set it a little above the load balancer's health-check interval × unhealthy threshold) before Nest stops accepting
 * connections and the job worker gets its own JOB_SHUTDOWN_GRACE_SECONDS. Liveness is unaffected, so the platform does
 * not kill the process early.
 */
@Injectable()
export class LifecycleService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(LifecycleService.name);
  private drainingSince: Date | null = null;
  readonly startedAt = new Date();

  constructor(private readonly config: ConfigService<Env, true>) {}

  get draining(): boolean {
    return this.drainingSince !== null;
  }

  async beforeApplicationShutdown(signal?: string): Promise<void> {
    if (this.drainingSince) return;
    this.drainingSince = new Date();
    const seconds = this.config.get('SHUTDOWN_DRAIN_SECONDS', { infer: true });
    this.logger.log(`Shutdown (${signal ?? 'app close'}): readiness now 503; draining for ${seconds}s`);
    if (seconds > 0) await new Promise((r) => setTimeout(r, seconds * 1000));
  }
}
