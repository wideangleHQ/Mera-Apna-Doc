import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { AuthModule } from '../auth/auth.module';
import type { Env } from '../config/env';
import { ConsultationsModule } from '../consultations/consultations.module';
import { ABSOLUTE_MAX_UPLOAD_BYTES } from '../file-storage/file-types';
import { PatientDocumentsController } from './documents.controller';
import { PatientDocumentsService } from './patient-documents.service';

@Module({
  imports: [
    AuthModule,
    ConsultationsModule, // content checker; consultation lock comes from the global lifecycle module
    // One file plus a few small text fields (category, title, familyMemberId, consultationId / expectedVersion).
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        limits: {
          fileSize: config.get('PATIENT_DOCUMENT_MAX_BYTES', { infer: true }) ?? ABSOLUTE_MAX_UPLOAD_BYTES,
          files: 1,
          fields: 4,
          fieldSize: 1024,
          parts: 5,
          headerPairs: 50,
        },
      }),
    }),
  ],
  controllers: [PatientDocumentsController],
  providers: [PatientDocumentsService],
  exports: [PatientDocumentsService],
})
export class DocumentsModule {}
