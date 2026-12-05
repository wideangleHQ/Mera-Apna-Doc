import { Module } from '@nestjs/common';
import { ConsultationsModule } from '../consultations/consultations.module';
import { PaymentsModule } from '../payments/payments.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AdminJobsController } from './admin-jobs.controller';
import { JobExtensions } from './job-extensions';
import { BuiltInJobHandlers } from './job-handlers';
import { JobQueueService } from './job-queue.service';
import { JobRegistry } from './job-registry';
import { JobSchedulerService } from './job-scheduler.service';
import { JobWorkerService } from './job-worker.service';

/**
 * Background jobs (Phase 12). Infrastructure: registry, queue (PostgreSQL), worker, scheduler, owner monitoring.
 * Business work: BuiltInJobHandlers, thin adapters over existing services. Later phases add job types with
 * JobRegistry.register() and plug into JobExtensions (monthly report generator, retention policy).
 */
@Module({
  imports: [ConsultationsModule, PaymentsModule, SubscriptionsModule],
  controllers: [AdminJobsController],
  providers: [JobRegistry, JobExtensions, JobQueueService, BuiltInJobHandlers, JobWorkerService, JobSchedulerService],
  exports: [JobRegistry, JobExtensions, JobQueueService],
})
export class JobsModule {}
