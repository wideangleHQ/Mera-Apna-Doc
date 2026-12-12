import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiNotFoundResponse, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { AuditLog, Prisma, UserRole } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsDate, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditAction, AuditService } from './audit.service';

export class AuditLogQuery {
  @ApiPropertyOptional({ example: 'PAYMENT_CAPTURED' })
  @IsOptional()
  @Matches(/^[A-Z_]{3,64}$/, { message: 'action is invalid' })
  action?: string;

  @ApiPropertyOptional({ enum: UserRole })
  @IsOptional()
  @IsEnum(UserRole)
  actorRole?: UserRole;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  actorId?: string;

  @ApiPropertyOptional({ example: 'Payment' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  targetId?: string;

  @ApiPropertyOptional({ enum: ['SUCCESS', 'FAILURE', 'DENIED'] })
  @IsOptional()
  @IsIn(['SUCCESS', 'FAILURE', 'DENIED'])
  outcome?: 'SUCCESS' | 'FAILURE' | 'DENIED';

  @ApiPropertyOptional({ description: 'Correlation id (X-Request-Id) — every entry written while serving one request' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9._:-]{8,64}$/, { message: 'requestId is invalid' })
  requestId?: string;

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

  @ApiPropertyOptional({ description: 'Keyset cursor: return entries older than this id (from nextCursor)' })
  @IsOptional()
  @Matches(/^\d{1,19}$/, { message: 'before is invalid' })
  before?: string;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(200)
  limit: number = 50;
}

const view = (a: AuditLog) => ({
  id: a.id.toString(),
  action: a.action,
  outcome: a.outcome,
  actor: a.actorRole ? { role: a.actorRole, id: a.actorId } : { role: 'SYSTEM', id: null },
  target: a.targetType ? { type: a.targetType, id: a.targetId } : null,
  metadata: a.metadata,
  ipAddress: a.ipAddress,
  userAgent: a.userAgent,
  requestId: a.requestId,
  createdAt: a.createdAt.toISOString(),
});

/**
 * Audit history (OPS-04, NFR-07). Owner only, read-only (the table is append-only in the database). Newest first,
 * keyset-paginated so it stays fast on a large table. Every search is itself audited.
 */
@ApiTags('Backend: audit')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('admin/audit-logs')
export class AuditLogsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Search the audit log (filters, newest first, keyset pagination via before / nextCursor)' })
  async list(@CurrentUser() user: AuthUser, @Query() q: AuditLogQuery) {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.action ? { action: q.action } : {}),
      ...(q.actorRole ? { actorRole: q.actorRole } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.targetType ? { targetType: q.targetType } : {}),
      ...(q.targetId ? { targetId: q.targetId } : {}),
      ...(q.outcome ? { outcome: q.outcome } : {}),
      ...(q.requestId ? { requestId: q.requestId } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {}),
      ...(q.before ? { id: { lt: BigInt(q.before) } } : {}),
    };
    const rows = await this.prisma.auditLog.findMany({ where, orderBy: { id: 'desc' }, take: q.limit + 1 });
    const more = rows.length > q.limit;
    const items = rows.slice(0, q.limit);
    const { before: _cursor, limit: _limit, ...filters } = q;
    await this.audit.recordSafely({ action: AuditAction.AUDIT_LOG_VIEWED, actorRole: user.role, actorId: user.id, targetType: 'AuditLog', metadata: { filters: JSON.parse(JSON.stringify(filters)), returned: items.length } });
    return { items: items.map(view), nextCursor: more ? items[items.length - 1].id.toString() : null, limit: q.limit };
  }

  @Get('actions')
  @ApiOperation({ summary: 'Known audit actions (for the filter dropdown)' })
  actions() {
    return { actions: Object.values(AuditAction).sort() };
  }

  @Get(':id')
  @ApiOperation({ summary: 'One audit entry' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'AUDIT_LOG_NOT_FOUND' })
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const notFound = () => new NotFoundException({ code: 'AUDIT_LOG_NOT_FOUND', message: 'Audit entry not found.' });
    if (!/^\d{1,19}$/.test(id)) throw notFound();
    const row = await this.prisma.auditLog.findUnique({ where: { id: BigInt(id) } });
    if (!row) throw notFound();
    await this.audit.recordSafely({ action: AuditAction.AUDIT_LOG_VIEWED, actorRole: user.role, actorId: user.id, targetType: 'AuditLog', targetId: id });
    return view(row);
  }
}
