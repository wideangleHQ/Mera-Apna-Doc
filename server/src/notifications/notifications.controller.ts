import { Body, Controller, Get, HttpCode, HttpStatus, MessageEvent, Param, ParseUUIDPipe, Post, Put, Query, Sse } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDate, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator';
import { Observable, filter, from, interval, map, merge, switchMap, take, takeUntil } from 'rxjs';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { TokenService } from '../auth/token.service';
import { ALL_CATEGORIES, NotificationCategory } from './notification-catalogue';
import { NotificationsService, NotificationView, toNotificationView } from './notifications.service';

const HEARTBEAT_MS = 25_000;

export class ListNotificationsQuery {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  unreadOnly: boolean = false;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize: number = 20;

  @ApiPropertyOptional({ example: 'CONSULTATION_ACTIVATED' })
  @IsOptional()
  @Matches(/^[A-Z_]{3,64}$/, { message: 'type is invalid' })
  type?: string;

  @ApiPropertyOptional({ enum: ALL_CATEGORIES })
  @IsOptional()
  @IsIn(ALL_CATEGORIES as unknown as string[])
  category?: NotificationCategory;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

export class MarkManyReadDto {
  @ApiProperty({ type: [String], format: 'uuid', maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids: string[];
}

export class ReadAllQuery {
  @ApiPropertyOptional({ enum: ALL_CATEGORIES, description: 'Only this category' })
  @IsOptional()
  @IsIn(ALL_CATEGORIES as unknown as string[])
  category?: NotificationCategory;
}

export class PreferenceChangeDto {
  @ApiProperty({ example: 'TESTS_REQUESTED' })
  @IsString()
  @Matches(/^[A-Z_]{3,64}$/, { message: 'type is invalid' })
  type: string;

  @ApiPropertyOptional({ description: 'Live browser alert for this type (the in-app record is always kept)' })
  @IsOptional()
  @IsBoolean()
  browserPush?: boolean;

  @ApiPropertyOptional({ description: 'Email, only for email-eligible types that allow opting out' })
  @IsOptional()
  @IsBoolean()
  email?: boolean;
}

export class UpdatePreferencesDto {
  @ApiProperty({ type: [PreferenceChangeDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PreferenceChangeDto)
  items: PreferenceChangeDto[];
}

class NotificationResponse implements NotificationView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'DOCTOR_REGISTERED' }) type: string;
  @ApiPropertyOptional({ enum: ALL_CATEGORIES, nullable: true }) category: NotificationCategory | null;
  @ApiProperty() title: string;
  @ApiProperty() body: string;
  @ApiPropertyOptional({ type: Object, nullable: true }) data: unknown;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiPropertyOptional({ format: 'date-time', nullable: true, type: String }) readAt: string | null;
}

class NotificationPage {
  @ApiProperty({ type: [NotificationResponse] }) items: NotificationResponse[];
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
  @ApiProperty() total: number;
  @ApiProperty({ description: 'Unread count across all pages' }) unread: number;
}

/** Notifications for whoever is signed in — doctor, patient, verifier or owner. */
@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly tokens: TokenService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List my notifications, newest first' })
  @ApiOkResponse({ type: NotificationPage })
  list(@CurrentUser() user: AuthUser, @Query() q: ListNotificationsQuery) {
    return this.notifications.list({ role: user.role, id: user.id }, q);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Badge count (total and per category)' })
  async unreadCount(@CurrentUser() user: AuthUser): Promise<{ unread: number; byCategory: Record<string, number> }> {
    const me = { role: user.role, id: user.id };
    const [unread, byCategory] = await Promise.all([this.notifications.unreadCount(me), this.notifications.unreadByCategory(me)]);
    return { unread, byCategory };
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all my notifications as read (optionally one category)' })
  markAllRead(@CurrentUser() user: AuthUser, @Query() q: ReadAllQuery) {
    return this.notifications.markAllRead({ role: user.role, id: user.id }, q.category);
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark several of my notifications as read (ids that are not mine are ignored)' })
  markManyRead(@CurrentUser() user: AuthUser, @Body() dto: MarkManyReadDto) {
    return this.notifications.markManyRead({ role: user.role, id: user.id }, dto.ids);
  }

  @Get('preferences')
  @ApiOperation({
    summary: 'My notification settings',
    description: 'Every notification is always kept in the list. Settings control the live browser alert, and email for the few email-eligible types (monthly ZIP).',
  })
  preferences(@CurrentUser() user: AuthUser) {
    return this.notifications.preferences({ role: user.role, id: user.id });
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Change my notification settings' })
  updatePreferences(@CurrentUser() user: AuthUser, @Body() dto: UpdatePreferencesDto) {
    return this.notifications.updatePreferences({ role: user.role, id: user.id }, dto.items);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark one notification as read' })
  @ApiOkResponse({ type: NotificationResponse })
  markRead(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead({ role: user.role, id: user.id }, id);
  }

  /**
   * Live stream (Server-Sent Events). Send the Bearer token in the Authorization header — use a fetch-based
   * SSE client (e.g. @microsoft/fetch-event-source), since the browser's EventSource cannot set headers.
   * Events: `notification` (payload = notification) and `ping` every 25 s. The stream ends when the session ends.
   * The frontend turns `notification` events into browser notifications (Notification API).
   */
  @Sse('stream')
  @SkipThrottle()
  @ApiOperation({ summary: 'Live notification stream (SSE)' })
  stream(@CurrentUser() user: AuthUser): Observable<MessageEvent> {
    const notifications$ = this.notifications
      .streamFor({ role: user.role, id: user.id })
      .pipe(map((n): MessageEvent => ({ type: 'notification', id: n.id, data: toNotificationView(n) })));

    // Heartbeat keeps proxies from closing the connection.
    const ping$ = interval(HEARTBEAT_MS).pipe(
      map((): MessageEvent => ({ type: 'ping', data: { at: new Date().toISOString() } })),
    );
    // Close the stream once the session is revoked (logout, account deletion). Checked on the heartbeat,
    // so a notification published at revocation time (e.g. NMC rejection) is still delivered first.
    const sessionEnded$ = interval(HEARTBEAT_MS).pipe(
      switchMap(() => from(this.tokens.isSessionActive(user.sessionId, user.role, user.id))),
      filter((active) => !active),
      take(1),
    );

    return merge(notifications$, ping$).pipe(takeUntil(sessionEnded$));
  }

  // Declared after the static routes (including the SSE stream) so they are matched first.
  @Get(':id')
  @ApiOperation({ summary: 'One of my notifications' })
  @ApiOkResponse({ type: NotificationResponse })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.get({ role: user.role, id: user.id }, id);
  }
}
