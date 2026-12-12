import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { FileStorageService } from './file-storage.service';
import { LocalStorageProvider } from './local-storage.provider';
import { S3StorageProvider } from './s3-storage.provider';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

@Global()
@Module({
  providers: [
    {
      provide: STORAGE_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): StorageProvider => {
        const provider = config.get('STORAGE_PROVIDER', { infer: true });
        switch (provider) {
          case 'local': {
            const dir = config.get('STORAGE_LOCAL_DIR', { infer: true })!;
            new Logger('FileStorage').log(`Using local file storage (development only) at ${dir}`);
            return new LocalStorageProvider(dir);
          }
          case 's3': {
            const bucket = config.get('AWS_S3_BUCKET', { infer: true })!;
            const region = config.get('AWS_REGION', { infer: true })!;
            new Logger('FileStorage').log(`Using AWS S3 storage (bucket ${bucket}, ${region})`);
            return new S3StorageProvider(bucket, region);
          }
        }
      },
    },
    FileStorageService,
  ],
  exports: [FileStorageService, STORAGE_PROVIDER],
})
export class FileStorageModule {}
