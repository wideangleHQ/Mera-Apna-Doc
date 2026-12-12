import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { LegalHoldTarget, RetentionDeletionStatus, UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { LegalHoldService } from './legal-hold.service';
import { RetentionEligibilityService } from './retention-eligibility.service';
import { RetentionExecutionService } from './retention-execution.service';
import { RetentionPolicyService } from './retention-policy.service';

class Paging {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 25;
}

export class ListDeletionsQuery extends Paging {
  @ApiPropertyOptional({ enum: RetentionDeletionStatus })
  @IsOptional()
  @IsEnum(RetentionDeletionStatus)
  status?: RetentionDeletionStatus;

  @ApiPropertyOptional({ example: 'RET-03' })
  @IsOptional()
  @Matches(/^[A-Z0-9-]{3,40}$/)
  policyId?: string;
}

export class ListHoldsQuery extends Paging {
  @ApiPropertyOptional({ description: 'true = active only, false = released only' })
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ enum: LegalHoldTarget })
  @IsOptional()
  @IsEnum(LegalHoldTarget)
  targetType?: LegalHoldTarget;
}

export class ApplyHoldDto {
  @ApiProperty({ enum: LegalHoldTarget })
  @IsEnum(LegalHoldTarget)
  targetType!: LegalHoldTarget;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  targetId!: string;

  @ApiProperty({ minLength: 10, maxLength: 500, example: 'Patient complaint under review — preserve all files' })
  @IsString()
  @Length(10, 500)
  reason!: string;
}

export class ReleaseHoldDto {
  @ApiProperty({ minLength: 10, maxLength: 500 })
  @IsString()
  @Length(10, 500)
  reason!: string;
}

export class EligibilityQuery {
  @ApiProperty({ example: 'RET-03' })
  @Matches(/^[A-Z0-9-]{3,40}$/)
  policyId!: string;
}

/**
 * Data-retention administration for the platform owner. Policies are read-only here (deployment-controlled); the
 * owner can preview their impact, inspect deletion history, retry failed deletions and manage legal holds. There is
 * deliberately no endpoint that deletes a file directly — every deletion goes through the eligibility engine.
 */
@ApiTags('Backend: retention')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('admin/retention')
export class AdminRetentionController {
  constructor(
    private readonly policies: RetentionPolicyService,
    private readonly execution: RetentionExecutionService,
    private readonly eligibility: RetentionEligibilityService,
    private readonly holds: LegalHoldService,
  ) {}

  @Get('policies')
  @ApiOperation({ summary: 'Every data class: access rule, retention / deletion rule, approval status, whether deletion is enabled' })
  list() {
    return { items: this.policies.all() };
  }

  @Get('policies/:id/preview')
  @ApiOperation({ summary: 'Impact preview: files due now / within 7 days, held, protected (read-only, also while disabled)' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'RETENTION_POLICY_NOT_FOUND' })
  preview(@Param('id') id: string) {
    return this.execution.preview(id);
  }

  @Get('files/:fileId/eligibility')
  @ApiOperation({ summary: 'Why a file is or is not deletable under a policy (read-only)' })
  async fileEligibility(@Param('fileId', ParseUUIDPipe) fileId: string, @Query() q: EligibilityQuery) {
    this.policies.get(q.policyId);
    const d = await this.eligibility.evaluate(fileId, q.policyId, new Date(), undefined, { ignoreEnabled: true });
    return { ...d, policyEnabled: this.policies.get(q.policyId).deletionEnabled };
  }

  @Get('deletions')
  @ApiOperation({ summary: 'Deletion history and queue (filter by status / policy)' })
  deletions(@Query() q: ListDeletionsQuery) {
    return this.execution.list(q);
  }

  @Get('deletions/:id')
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'RETENTION_DELETION_NOT_FOUND' })
  deletion(@Param('id', ParseUUIDPipe) id: string) {
    return this.execution.get(id);
  }

  @Post('deletions/:id/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Re-queue a FAILED or BLOCKED deletion (eligibility is re-checked when it runs; audited)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'RETENTION_DELETION_NOT_RETRYABLE / RETENTION_POLICY_DISABLED' })
  retry(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.execution.retry(id, { role: user.role, id: user.id });
  }

  @Get('holds')
  @ApiOperation({ summary: 'Legal holds (active / released)' })
  listHolds(@Query() q: ListHoldsQuery) {
    return this.holds.list(q);
  }

  @Post('holds')
  @ApiOperation({ summary: 'Place a legal hold on a file, consultation, patient or doctor — blocks all automatic deletion (audited)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'LEGAL_HOLD_ALREADY_ACTIVE' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'LEGAL_HOLD_TARGET_NOT_FOUND' })
  applyHold(@CurrentUser() user: AuthUser, @Body() dto: ApplyHoldDto) {
    return this.holds.apply(dto, { role: user.role, id: user.id });
  }

  @Post('holds/:id/release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release a legal hold (once; audited)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'LEGAL_HOLD_ALREADY_RELEASED' })
  releaseHold(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseHoldDto) {
    return this.holds.release(id, dto.reason, { role: user.role, id: user.id });
  }
}
