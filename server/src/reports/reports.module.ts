import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RetentionModule } from '../retention/retention.module';
import { MonthlyReportAccessService } from './monthly-report-access.service';
import { MonthlyReportService } from './monthly-report.service';
import { AdminMonthlyReportsController, DoctorMonthlyReportsController } from './monthly-reports.controller';

/** Phase 14 — monthly ZIP and reporting (RET-07..RET-10, BR-24, NOT-09), on the Phase 12 job system. */
@Module({
  imports: [JobsModule, NotificationsModule, RetentionModule],
  controllers: [DoctorMonthlyReportsController, AdminMonthlyReportsController],
  providers: [MonthlyReportService, MonthlyReportAccessService],
  exports: [MonthlyReportService],
})
export class ReportsModule {}
