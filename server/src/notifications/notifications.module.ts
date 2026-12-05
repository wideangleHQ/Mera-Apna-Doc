import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import type { Env } from '../config/env';
import { AdminNotificationsController } from './admin-notifications.controller';
import { EmailOutboxService } from './email/email-outbox.service';
import { EMAIL_TRANSPORT, EmailTransport, LogEmailTransport } from './email/email-transport';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [NotificationsController, AdminNotificationsController],
  providers: [
    {
      provide: EMAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): EmailTransport | null => {
        const provider = config.get('EMAIL_PROVIDER', { infer: true });
        if (provider === 'log') return new LogEmailTransport();
        new Logger('Email').log('Email disabled (EMAIL_PROVIDER=none): queued emails are recorded as SKIPPED.');
        return null;
      },
    },
    EmailOutboxService,
    NotificationsService,
  ],
  exports: [NotificationsService, EmailOutboxService],
})
export class NotificationsModule {}
