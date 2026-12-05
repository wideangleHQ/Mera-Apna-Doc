import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { AdminRetentionController } from './admin-retention.controller';
import { AuditRetentionService } from './audit-retention.service';
import { LegalHoldService } from './legal-hold.service';
import { RetentionEligibilityService } from './retention-eligibility.service';
import { RetentionExecutionService } from './retention-execution.service';
import { RetentionPolicyService } from './retention-policy.service';

/**
 * Data retention & deletion (Phase 13): policy catalogue, eligibility engine, legal holds, and deletion execution
 * through the Phase 12 job system (retention.scan + files.retention-delete). Access expiry stays in
 * documents/document-access.policy.ts (request-time, TR-07).
 */
@Module({
  imports: [JobsModule],
  controllers: [AdminRetentionController],
  providers: [RetentionPolicyService, LegalHoldService, RetentionEligibilityService, RetentionExecutionService, AuditRetentionService],
  exports: [RetentionPolicyService, RetentionEligibilityService, LegalHoldService],
})
export class RetentionModule {}
