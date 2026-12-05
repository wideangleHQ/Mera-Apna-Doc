import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard, RolesGuard } from './auth/guards';
import { CommonModule } from './common/common.module';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { Env, validateEnv } from './config/env';
import { DoctorFilesModule } from './doctors/doctor-files.module';
import { FileStorageModule } from './file-storage/file-storage.module';
import { HealthController } from './health/health.controller';
import { LifecycleService } from './health/lifecycle.service';
import { NmcModule } from './nmc/nmc.module';
import { PatientsModule } from './patients/patients.module';
import { PaymentsModule } from './payments/payments.module';
import { ConsultationLifecycleModule } from './consultations/consultation-lifecycle.service';
import { ConsultationsModule } from './consultations/consultations.module';
import { DocumentsModule } from './documents/documents.module';
import { PrescriptionsModule } from './prescriptions/prescriptions.module';
import { ReferralsModule } from './referrals/referrals.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PrismaModule } from './prisma/prisma.module';
import { JobsModule } from './jobs/jobs.module';
import { RetentionModule } from './retention/retention.module';
import { ReportsModule } from './reports/reports.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv, cache: true }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        // Default: 120 requests / minute / IP. Auth endpoints set stricter limits with @Throttle.
        throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
        skipIf: () => !config.get('RATE_LIMIT_ENABLED', { infer: true }),
      }),
    }),
    EventEmitterModule.forRoot(),
    PrismaModule,
    CommonModule,
    AuditModule,
    AuthModule,
    NotificationsModule,
    NmcModule,
    FileStorageModule,
    DoctorFilesModule,
    ReferralsModule,
    PatientsModule,
    PaymentsModule,
    ConsultationLifecycleModule,
    ConsultationsModule,
    DocumentsModule,
    PrescriptionsModule,
    SubscriptionsModule,
    JobsModule,
    RetentionModule,
    ReportsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: rate limit → authenticate → authorise.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: JwtAuthGuard },
    { provide: APP_GUARD, useExisting: RolesGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    LifecycleService,
  ],
})
export class AppModule {}
