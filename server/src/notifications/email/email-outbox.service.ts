import { Inject, Injectable, Logger, NotFoundException, ConflictException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailOutbox, EmailStatus, Prisma, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../../audit/audit.service';
import type { Env } from '../../config/env';
import { PrismaService, PrismaTx } from '../../prisma/prisma.service';
import { EMAIL_TRANSPORT, EmailPermanentError, EmailTransport, maskEmail } from './email-transport';

/** Retry schedule after the n-th failed attempt (then the last value repeats). */
export const EMAIL_BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000];
/** A row claimed by a worker that crashed is reclaimed after this long. */
const STUCK_SENDING_MS = 10 * 60_000;

export interface EnqueueEmail {
  to: string | null | undefined;
  template: string;
  subject: string;
  text: string;
  recipient?: { role: UserRole; id: string };
  notificationId?: string;
  /** Idempotency: the same key never queues a second email. */
  dedupeKey?: string;
  /** Set to false when the recipient opted out — recorded as SKIPPED, never sent. */
  allowed?: boolean;
}

export interface OutboxRunReport {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
}

export const nextBackoffMs = (attempts: number) => EMAIL_BACKOFF_MS[Math.min(Math.max(attempts, 1), EMAIL_BACKOFF_MS.length) - 1];

/**
 * Transactional email outbox (Phase 11). Producers queue rows inside their own transaction (so an email exists iff
 * the business change committed); a worker sends them later with retries, exponential backoff and delivery
 * tracking. processOutbox() is the entry point for the Phase 12 scheduler — it claims rows with
 * FOR UPDATE SKIP LOCKED, so several workers can run at once without sending anything twice.
 */
@Injectable()
export class EmailOutboxService {
  private readonly logger = new Logger(EmailOutboxService.name);
  private readonly from: string | undefined;
  private readonly maxAttempts: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() @Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport | null,
    config: ConfigService<Env, true>,
  ) {
    this.from = config.get('EMAIL_FROM', { infer: true });
    this.maxAttempts = config.get('EMAIL_MAX_ATTEMPTS', { infer: true });
  }

  get enabled(): boolean {
    return !!this.transport && !!this.from;
  }

  /** Queue an email (inside the caller's transaction when `tx` is given). Returns null when deduplicated. */
  async enqueue(e: EnqueueEmail, tx?: PrismaTx): Promise<EmailOutbox | null> {
    const db = tx ?? this.prisma;
    let skip: string | null = null;
    if (!this.enabled) skip = 'EMAIL_DISABLED';
    else if (!e.to) skip = 'NO_ADDRESS';
    else if (e.allowed === false) skip = 'OPTED_OUT';
    const data: Prisma.EmailOutboxCreateManyInput = {
      recipientRole: e.recipient?.role ?? null,
      recipientId: e.recipient?.id ?? null,
      toAddress: e.to ?? '',
      template: e.template,
      subject: e.subject.slice(0, 250),
      bodyText: e.text,
      notificationId: e.notificationId ?? null,
      dedupeKey: e.dedupeKey ?? null,
      status: skip ? EmailStatus.SKIPPED : EmailStatus.PENDING,
      lastError: skip,
      maxAttempts: this.maxAttempts,
      provider: this.transport?.name ?? null,
    };
    if (e.dedupeKey) {
      const r = await db.emailOutbox.createMany({ data: [data], skipDuplicates: true });
      if (r.count === 0) return null;
      return db.emailOutbox.findUniqueOrThrow({ where: { dedupeKey: e.dedupeKey } });
    }
    return db.emailOutbox.create({ data: data as Prisma.EmailOutboxUncheckedCreateInput });
  }

  /** Send due emails. Safe to run concurrently and repeatedly (Phase 12 scheduler entry point). */
  async processOutbox(limit = 50, now = new Date()): Promise<OutboxRunReport> {
    const report: OutboxRunReport = { claimed: 0, sent: 0, retried: 0, failed: 0 };
    if (!this.enabled) return report;
    // Timestamp columns hold UTC wall-clock values; pass explicit UTC literals so the session time zone never shifts them.
    const utc = (d: Date) => d.toISOString().replace('Z', '');
    const nowUtc = utc(now);
    const stuckBefore = utc(new Date(now.getTime() - STUCK_SENDING_MS));
    // Claim atomically: concurrent workers skip each other's rows.
    const claimed = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE email_outbox SET status = 'SENDING', locked_at = ${nowUtc}::timestamp, attempts = attempts + 1, updated_at = ${nowUtc}::timestamp
      WHERE id IN (
        SELECT id FROM email_outbox
        WHERE (status = 'PENDING' AND next_attempt_at <= ${nowUtc}::timestamp)
           OR (status = 'SENDING' AND locked_at < ${stuckBefore}::timestamp)
        ORDER BY next_attempt_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    report.claimed = claimed.length;

    for (const { id } of claimed) {
      const row = await this.prisma.emailOutbox.findUniqueOrThrow({ where: { id } });
      try {
        // The network call happens outside any transaction.
        const { messageId } = await this.transport!.send({ from: this.from!, to: row.toAddress, subject: row.subject, text: row.bodyText, idempotencyKey: row.id });
        await this.prisma.emailOutbox.update({
          where: { id },
          data: { status: EmailStatus.SENT, sentAt: new Date(), providerMessageId: messageId, lockedAt: null, lastError: null, provider: this.transport!.name },
        });
        report.sent++;
      } catch (err) {
        const permanent = err instanceof EmailPermanentError;
        const message = ((err as Error).message ?? 'unknown error').slice(0, 500);
        const giveUp = permanent || row.attempts >= row.maxAttempts;
        await this.prisma.emailOutbox.update({
          where: { id },
          data: giveUp
            ? { status: EmailStatus.FAILED, lockedAt: null, lastError: message }
            : { status: EmailStatus.PENDING, lockedAt: null, lastError: message, nextAttemptAt: new Date(Date.now() + nextBackoffMs(row.attempts)) },
        });
        if (giveUp) {
          report.failed++;
          this.logger.warn(`Email ${id} to ${maskEmail(row.toAddress)} failed permanently: ${message}`);
          await this.audit.recordSafely({
            action: AuditAction.EMAIL_DELIVERY_FAILED,
            targetType: 'EmailOutbox',
            targetId: id,
            metadata: { template: row.template, attempts: row.attempts, permanent, error: message },
          });
        } else report.retried++;
      }
    }
    if (report.claimed > 0) await this.audit.recordSafely({ action: AuditAction.EMAIL_OUTBOX_RUN, targetType: 'EmailOutbox', metadata: { ...report } });
    return report;
  }

  /** Owner: put a FAILED email back in the queue (fresh attempt budget). */
  async retry(id: string, actor: { role: UserRole; id: string }): Promise<EmailOutbox> {
    const row = await this.prisma.emailOutbox.findUnique({ where: { id } });
    if (!row) throw new NotFoundException({ code: 'EMAIL_NOT_FOUND', message: 'Email not found.' });
    if (row.status !== EmailStatus.FAILED) throw new ConflictException({ code: 'EMAIL_NOT_RETRYABLE', message: `Only FAILED emails can be retried (this one is ${row.status}).` });
    const updated = await this.prisma.emailOutbox.update({
      where: { id, status: EmailStatus.FAILED },
      data: { status: EmailStatus.PENDING, attempts: 0, nextAttemptAt: new Date(), lastError: null },
    });
    await this.audit.recordSafely({ action: AuditAction.EMAIL_RETRY_REQUESTED, actorRole: actor.role, actorId: actor.id, targetType: 'EmailOutbox', targetId: id, metadata: { template: row.template } });
    return updated;
  }

  async list(q: { status?: EmailStatus; page: number; pageSize: number }) {
    const where: Prisma.EmailOutboxWhereInput = q.status ? { status: q.status } : {};
    const [rows, total, counts] = await Promise.all([
      this.prisma.emailOutbox.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.emailOutbox.count({ where }),
      this.prisma.emailOutbox.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    return {
      enabled: this.enabled,
      byStatus: Object.fromEntries(Object.values(EmailStatus).map((s) => [s, counts.find((c) => c.status === s)?._count._all ?? 0])),
      // Bodies are never listed (they may contain personal or health data); addresses are masked.
      items: rows.map((r) => ({
        id: r.id,
        template: r.template,
        subject: r.subject,
        to: maskEmail(r.toAddress),
        recipient: r.recipientRole ? { role: r.recipientRole, id: r.recipientId } : null,
        status: r.status,
        attempts: r.attempts,
        maxAttempts: r.maxAttempts,
        nextAttemptAt: r.status === 'PENDING' ? r.nextAttemptAt.toISOString() : null,
        lastError: r.lastError,
        provider: r.provider,
        sentAt: r.sentAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }
}
