import { Injectable, Logger, Module, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { ABSOLUTE_MAX_UPLOAD_BYTES } from '../file-storage/file-types';
import { AuthModule } from '../auth/auth.module';
import type { Env } from '../config/env';
import { CONTENT_CHECKER, ContentChecker, NoContentChecker } from './content-checker';
import { ConsultationQueriesService } from './consultation-queries.service';
import { ConsultationWorkflowService } from './consultation-workflow.service';
import { DoctorConsultationsController, PatientConsultationLifecycleController } from './consultations.controller';

/**
 * In-process sweep for BR-19 auto-closure. No scheduler dependency; overlapping runs are skipped.
 * With several API instances, enable it on one only (AUTO_CLOSE_JOB_ENABLED) — the per-row lock keeps it safe anyway.
 */
@Injectable()
export class AutoCloseJob implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AutoCloseJob.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly workflow: ConsultationWorkflowService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.get('AUTO_CLOSE_JOB_ENABLED', { infer: true })) {
      this.logger.log('Auto-close job disabled (AUTO_CLOSE_JOB_ENABLED=false)');
      return;
    }
    const minutes = this.config.get('AUTO_CLOSE_INTERVAL_MINUTES', { infer: true });
    this.timer = setInterval(() => void this.runOnce(), minutes * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(): Promise<string[]> {
    if (this.running) return [];
    this.running = true;
    try {
      return await this.workflow.autoCloseExpired();
    } catch (err) {
      this.logger.error(`Auto-close sweep failed: ${(err as Error).message}`);
      return [];
    } finally {
      this.running = false;
    }
  }
}

@Module({
  imports: [
    AuthModule,
    // Multipart parsing stops as soon as the configured size is exceeded (one file, no other fields).
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        limits: {
          fileSize: config.get('PATIENT_DOCUMENT_MAX_BYTES', { infer: true }) ?? ABSOLUTE_MAX_UPLOAD_BYTES,
          files: 1,
          fields: 0,
          parts: 1,
          headerPairs: 50,
        },
      }),
    }),
  ],
  controllers: [PatientConsultationLifecycleController, DoctorConsultationsController],
  providers: [
    ConsultationWorkflowService,
    ConsultationQueriesService,
    AutoCloseJob,
    {
      provide: CONTENT_CHECKER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): ContentChecker => {
        switch (config.get('CONTENT_CHECK_PROVIDER', { infer: true })) {
          case 'none':
            return new NoContentChecker();
        }
      },
    },
  ],
  exports: [ConsultationWorkflowService, ConsultationQueriesService, CONTENT_CHECKER],
})
export class ConsultationsModule {}
