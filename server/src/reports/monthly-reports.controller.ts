import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { MonthlyReportStatus, UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { MonthlyReportAccessService } from './monthly-report-access.service';

class Paging {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 24, maximum: 100 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 24;
}

export class OwnerReportsQuery extends Paging {
  @ApiPropertyOptional({ example: '2026-11' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  period?: string;

  @ApiPropertyOptional({ enum: MonthlyReportStatus })
  @IsOptional()
  @IsEnum(MonthlyReportStatus)
  status?: MonthlyReportStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  doctorId?: string;
}

export class RunMonthlyReportsDto {
  @ApiProperty({ example: '2026-11', description: 'A month that has already ended (YYYY-MM)' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  period!: string;
}

function zipResponse(file: { stream: NodeJS.ReadableStream; sizeBytes: number; fileName: string }, res: Response): StreamableFile {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  return new StreamableFile(file.stream as never, { type: 'application/zip', length: file.sizeBytes, disposition: `attachment; filename="${file.fileName}"` });
}

/** The doctor's own monthly archives (RET-07). Ownership comes from the session, never from the request. */
@ApiTags('Doctor: monthly reports')
@ApiBearerAuth()
@Roles(UserRole.DOCTOR)
@Controller('doctors/me/monthly-reports')
export class DoctorMonthlyReportsController {
  constructor(private readonly reports: MonthlyReportAccessService) {}

  @Get()
  @ApiOperation({ summary: 'My monthly reports (newest first)' })
  list(@CurrentUser() user: AuthUser, @Query() q: Paging) {
    return this.reports.listForDoctor(user.id, q);
  }

  @Get(':id')
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'MONTHLY_REPORT_NOT_FOUND (also for other doctors’ reports)' })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.getForDoctor(user.id, id);
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Download my monthly ZIP (audited)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'MONTHLY_REPORT_NOT_READY' })
  async download(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    return zipResponse(await this.reports.downloadForDoctor(user.id, id, { role: user.role, id: user.id }), res);
  }
}

/** Owner ("Deepak Sir", RET-09): every doctor's archives, generation status, delivery, regenerate and backfill. */
@ApiTags('Backend: monthly reports')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('admin/monthly-reports')
export class AdminMonthlyReportsController {
  constructor(private readonly reports: MonthlyReportAccessService) {}

  @Get()
  list(@Query() q: OwnerReportsQuery) {
    return this.reports.list(q);
  }

  @Post('runs')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Generate reports for an ended month now (idempotent per doctor + month; audited)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'PERIOD_NOT_CLOSED' })
  run(@CurrentUser() user: AuthUser, @Body() dto: RunMonthlyReportsDto) {
    return this.reports.run(dto.period, { role: user.role, id: user.id });
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.get(id, { role: user.role, id: user.id });
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Download a doctor’s monthly ZIP (audited)' })
  async download(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    return zipResponse(await this.reports.download(id, { role: user.role, id: user.id }), res);
  }

  @Post(':id/regenerate')
  @HttpCode(HttpStatus.OK)
  @ApiConflictResponse({ type: ErrorResponse, description: 'MONTHLY_REPORT_NOT_FAILED' })
  regenerate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.regenerate(id, { role: user.role, id: user.id });
  }
}
