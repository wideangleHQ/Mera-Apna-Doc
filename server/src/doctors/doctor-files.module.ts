import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import type { Env } from '../config/env';
import { ABSOLUTE_MAX_UPLOAD_BYTES } from '../file-storage/file-types';
import { AdminDoctorFilesController, DoctorFilesController } from './doctor-files.controller';
import { DoctorFilesService } from './doctor-files.service';

@Module({
  imports: [
    // Multipart parsing: in memory (files are small and validated before anything is stored), one file,
    // no other fields. The parser stops reading as soon as the largest configured limit is exceeded.
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const configured = [config.get('DOCTOR_PHOTO_MAX_BYTES', { infer: true }), config.get('DOCTOR_SIGNATURE_MAX_BYTES', { infer: true })]
          .filter((n): n is number => typeof n === 'number');
        return {
          limits: {
            fileSize: configured.length ? Math.max(...configured) : ABSOLUTE_MAX_UPLOAD_BYTES,
            files: 1,
            fields: 0,
            parts: 1,
            headerPairs: 50,
          },
        };
      },
    }),
  ],
  controllers: [DoctorFilesController, AdminDoctorFilesController],
  providers: [DoctorFilesService],
  exports: [DoctorFilesService],
})
export class DoctorFilesModule {}
