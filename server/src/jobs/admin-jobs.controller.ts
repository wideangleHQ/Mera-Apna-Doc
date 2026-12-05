import { ConflictException, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { JobStatus, UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsDate, IsEnum, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { JobQueueService, toJobView } from './job-queue.service';
import { JobSchedulerService } from './job-scheduler.service';

export class ListJobsQuery {
  @ApiPropertyOptional({ example: 'payments.reconcile' })
  @IsOptional()
  @Matches(/^[a-z][a-z0-9.-]{2,63}$/)
  type?: string;

  @ApiPropertyOptional({ enum: JobStatus })
  @IsOptional()
  @IsEnum(JobStatus)
  status?: JobStatus;

  @ApiPropertyOptional({ description: 'Created at or after (ISO 8601)' })
  @IsOptional()
  @Transform(({ value }) => new Date(value))
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ description: 'Created at or before (ISO 8601)' })
  @IsOptional()
  @Transform(({ value }) => new Date(value))
  @IsDate()
  to?: Date;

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

/**
 * Background-job monitoring for the platform owner. Read-only except three audited actions: run a schedule now,
 * retry a dead-lettered job, cancel a pending one. Payloads are never shown or editable.
 */
@ApiTags('Backend: jobs')
@ApiBearerAuth()
@Roles(UserRole.OWNER)
@Controller('admin/jobs')
export class AdminJobsController {
  constructor(
    private readonly queue: JobQueueService,
    private readonly scheduler: JobSchedulerService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Job history, newest first (filter by type, status, created date)' })
  list(@Query() q: ListJobsQuery) {
    return this.queue.list(q);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Counts by status, backlog, oldest waiting job, last-24h runs / failures / durations per type' })
  stats() {
    return this.queue.stats();
  }

  @Get('schedules')
  @ApiOperation({ summary: 'Recurring jobs: schedule, enabled, last run, last success, next run' })
  async schedules() {
    return { items: await this.scheduler.overview() };
  }

  @Post('schedules/:type/run')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run a recurring job now (one request per minute per type; audited)' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'JOB_SCHEDULE_NOT_FOUND' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'JOB_SCHEDULE_DISABLED' })
  async runNow(@CurrentUser() user: AuthUser, @Param('type') type: string) {
    const schedule = this.scheduler.recurring().find((r) => r.type === type);
    if (!schedule) throw new NotFoundException({ code: 'JOB_SCHEDULE_NOT_FOUND', message: 'No recurring job of that type' });
    if (!schedule.enabled) throw new ConflictException({ code: 'JOB_SCHEDULE_DISABLED', message: `This job is switched off (${schedule.disabledReason})` });
    const now = new Date();
    const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString();
    const { job, created } = await this.queue.enqueue({
      type,
      payload: schedule.slot(now).payload,
      idempotencyKey: `${type}@manual:${minute}`,
      priority: 20,
      createdBy: user.id,
    });
    if (created) {
      await this.audit.record({ action: AuditAction.JOB_RUN_REQUESTED, actorRole: user.role, actorId: user.id, targetType: 'BackgroundJob', targetId: job.id, metadata: { type } });
    }
    return { created, job: toJobView(job) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'One job with its attempts (worker, duration, outcome, sanitized error)' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'JOB_NOT_FOUND' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.queue.get(id);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Re-queue a DEAD_LETTER job with a fresh set of attempts (audited)' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'JOB_NOT_FOUND' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'JOB_NOT_RETRYABLE' })
  async retry(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return toJobView(await this.queue.retry(id, { role: user.role, id: user.id }));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a PENDING / RETRY_PENDING job (audited). Running jobs cannot be cancelled.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'JOB_NOT_FOUND' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'JOB_NOT_CANCELLABLE' })
  async cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return toJobView(await this.queue.cancel(id, { role: user.role, id: user.id }));
  }
}
