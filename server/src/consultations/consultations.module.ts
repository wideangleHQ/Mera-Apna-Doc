import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { ABSOLUTE_MAX_UPLOAD_BYTES } from '../file-storage/file-types';
import { AuthModule } from '../auth/auth.module';
import type { Env } from '../config/env';
import { CONTENT_CHECKER, ContentChecker, NoContentChecker } from './content-checker';
import { ConsultationQueriesService } from './consultation-queries.service';
import { ConsultationWorkflowService } from './consultation-workflow.service';
import { DoctorConsultationsController, PatientConsultationLifecycleController } from './consultations.controller';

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
  // BR-19 auto-close runs as the background job "consultation.auto-close" (src/jobs, Phase 12).
  controllers: [PatientConsultationLifecycleController, DoctorConsultationsController],
  providers: [
    ConsultationWorkflowService,
    ConsultationQueriesService,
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
