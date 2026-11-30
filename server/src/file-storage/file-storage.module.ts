import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { FileStorageService } from './file-storage.service';
import { LocalStorageProvider } from './local-storage.provider';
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
          // case 's3': … added when the client selects a cloud provider.
        }
      },
    },
    FileStorageService,
  ],
  exports: [FileStorageService, STORAGE_PROVIDER],
})
export class FileStorageModule {}
