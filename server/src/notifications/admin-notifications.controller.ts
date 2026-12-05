import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { EmailStatus, UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { EmailOutboxService } from './email/email-outbox.service';
import { NOTIFICATION_CATALOGUE } from './notification-catalogue';

export class EmailOutboxQuery {
  @ApiPropertyOptional({ enum: EmailStatus })
  @IsOptional()
  @IsEnum(EmailStatus)
  status?: EmailStatus;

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

/** Notification operations for the platform owner: channel catalogue and email delivery tracking. */
@ApiTags('Backend: notifications')
@ApiBearerAuth()
@Roles(UserRole.OWNER)
@Controller('admin/notifications')
export class AdminNotificationsController {
  constructor(private readonly email: EmailOutboxService) {}

  @Get('catalogue')
  @ApiOperation({ summary: 'Every notification type: audience, category and channels (DL-13: email only for the monthly ZIP)' })
  catalogue() {
    return { types: Object.entries(NOTIFICATION_CATALOGUE).map(([type, spec]) => ({ type, ...spec })) };
  }

  @Get('emails')
  @ApiOperation({ summary: 'Email outbox: delivery status, attempts and errors (bodies never shown; addresses masked)' })
  emails(@Query() q: EmailOutboxQuery) {
    return this.email.list(q);
  }

  @Post('emails/:id/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Queue a FAILED email again (audited)' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'EMAIL_NOT_FOUND' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'EMAIL_NOT_RETRYABLE' })
  async retry(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const row = await this.email.retry(id, { role: user.role, id: user.id });
    return { id: row.id, status: row.status, attempts: row.attempts };
  }
}
