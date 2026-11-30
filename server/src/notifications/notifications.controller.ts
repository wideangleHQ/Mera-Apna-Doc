import { Controller, Get, HttpCode, HttpStatus, MessageEvent, Param, ParseUUIDPipe, Post, Query, Sse } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Observable, filter, from, interval, map, merge, switchMap, take, takeUntil } from 'rxjs';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { TokenService } from '../auth/token.service';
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
}

class NotificationResponse implements NotificationView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'DOCTOR_REGISTERED' }) type: string;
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
  @ApiOperation({ summary: 'Badge count' })
  async unreadCount(@CurrentUser() user: AuthUser): Promise<{ unread: number }> {
    return { unread: await this.notifications.unreadCount({ role: user.role, id: user.id }) };
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all my notifications as read' })
  markAllRead(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead({ role: user.role, id: user.id });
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
}
