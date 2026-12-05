import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { createAppLogger, installProcessHandlers } from './common/app-logger';

/**
 * Background-job worker process (Phase 12): the same application without the HTTP server. Run it with
 * `npm run start:worker` and set JOBS_WORKER_ENABLED=false on API instances to keep request latency independent of
 * job load. Any number of workers may run; PostgreSQL row locks keep each job on one worker.
 * Health: the container is healthy while this process runs (no HTTP port); the platform restarts it if it exits.
 */
async function bootstrap() {
  installProcessHandlers('Worker');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: createAppLogger() });
  app.enableShutdownHooks(); // SIGTERM: stop claiming, let running jobs finish (JOB_SHUTDOWN_GRACE_SECONDS)
  Logger.log('Background worker running (no HTTP server)', 'Worker');
}

void bootstrap();
