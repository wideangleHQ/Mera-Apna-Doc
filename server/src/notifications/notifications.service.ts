import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Notification, Prisma, UserRole } from '@prisma/client';
import { Observable, Subject, defer, filter, finalize } from 'rxjs';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { Env } from '../config/env';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';
import { EmailOutboxService } from './email/email-outbox.service';
import { NotificationCategory, notificationSpec, typesFor } from './notification-catalogue';

/** Notification types. Each maps to a NOT-xx requirement. */
export const NotificationType = {
  DOCTOR_REGISTERED: 'DOCTOR_REGISTERED', // NOT-01 → owner
  NMC_REJECTED: 'NMC_REJECTED', // NOT-02 → doctor
  CONSULTATION_ACTIVATED: 'CONSULTATION_ACTIVATED', // NOT-03 → doctor
  PAYMENT_FAILED: 'PAYMENT_FAILED', // NOT-04 → patient
  PAYMENT_NEEDS_REVIEW: 'PAYMENT_NEEDS_REVIEW', // OPS-02 → owner
  TESTS_REQUESTED: 'TESTS_REQUESTED', // NOT-05 → patient
  TEST_RESULTS_SUBMITTED: 'TEST_RESULTS_SUBMITTED', // → doctor
  CONSULTATION_CLOSED: 'CONSULTATION_CLOSED', // → patient
  CONSULTATION_AUTO_CLOSED: 'CONSULTATION_AUTO_CLOSED', // NOT-07 → patient
  CONSULTATION_DOCUMENTS_ADDED: 'CONSULTATION_DOCUMENTS_ADDED', // → doctor, at most one unread per consultation
  PRESCRIPTION_ISSUED: 'PRESCRIPTION_ISSUED', // → patient (issue and amendment)
  SUBSCRIPTION_PAYMENT_SUCCEEDED: 'SUBSCRIPTION_PAYMENT_SUCCEEDED', // → doctor (onboarding fee / plan paid)
  SUBSCRIPTION_PAYMENT_FAILED: 'SUBSCRIPTION_PAYMENT_FAILED', // SUB-04 → doctor
  SUBSCRIPTION_REMINDER: 'SUBSCRIPTION_REMINDER', // SUB-02, NOT-08 → doctor
  SUBSCRIPTION_BUFFER_STARTED: 'SUBSCRIPTION_BUFFER_STARTED', // SUB-05 → doctor
  SUBSCRIPTION_HARD_PAUSED: 'SUBSCRIPTION_HARD_PAUSED', // BR-14 → doctor
  SUBSCRIPTION_RESTORED: 'SUBSCRIPTION_RESTORED', // SUB-07 → doctor
  MONTHLY_ZIP_READY: 'MONTHLY_ZIP_READY', // NOT-09 → doctor + owner, the only email-eligible type (DL-13)
} as const;
export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

export interface Recipient {
  role: UserRole;
  id: string;
}

export interface NewNotification {
  type: NotificationType;
  title: string;
  body: string;
  data?: Prisma.InputJsonValue;
  /**
   * Idempotency key for the event (e.g. `consultation-activated:<id>`). Combined with each recipient, so the same
   * event can never notify the same person twice — retries, duplicate webhooks and racing requests included.
   */
  dedupeKey?: string;
}

export interface NotificationView {
  id: string;
  type: string;
  category: NotificationCategory | null;
  title: string;
  body: string;
  data: unknown;
  createdAt: string;
  readAt: string | null;
}

export const toNotificationView = (n: Notification): NotificationView => ({
  id: n.id,
  type: n.type,
  category: notificationSpec(n.type)?.category ?? null,
  title: n.title,
  body: n.body,
  data: n.data ?? null,
  createdAt: n.createdAt.toISOString(),
  readAt: n.readAt ? n.readAt.toISOString() : null,
});

export interface ListQuery {
  unreadOnly: boolean;
  page: number;
  pageSize: number;
  type?: string;
  category?: NotificationCategory;
  from?: Date;
  to?: Date;
}

const key = (r: Recipient) => `${r.role}:${r.id}`;
const utc = (d: Date) => d.toISOString().replace('Z', '');

/**
 * Central notification service (Phase 11). Separates:
 * - generation: producers call create() inside their business transaction (transactional outbox: a notification
 *   exists iff the change committed) and publish() after commit;
 * - routing rules: the catalogue (audience, category, channels) — misrouted types are refused outside production;
 * - preferences: per user and type, for the live browser alert and email-eligible types (in-app always kept);
 * - delivery: persisted in-app record → live push (tracked in liveDeliveredAt) → email outbox where eligible;
 * - duplicate prevention: optional dedupe key per event and recipient (unique in the database).
 *
 * Live delivery is in-process. Running more than one API instance needs a shared bus (e.g. Redis pub/sub).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly live = new Subject<Notification>();
  /** Open live streams per recipient, so a push can be recorded as delivered (or not). */
  private readonly listeners = new Map<string, number>();
  private readonly strict: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly email: EmailOutboxService,
    config: ConfigService<Env, true>,
  ) {
    this.strict = config.get('NODE_ENV', { infer: true }) !== 'production';
  }

  // ------------------------------------------------------------------------------------------------- generation

  async create(tx: PrismaTx | null, recipients: Recipient[], n: NewNotification): Promise<Notification[]> {
    if (recipients.length === 0) {
      this.logger.warn(`Notification ${n.type} has no recipients`);
      return [];
    }
    const spec = notificationSpec(n.type);
    const misrouted = !spec ? 'unknown type' : recipients.find((r) => !spec.audience.includes(r.role)) ? 'recipient role not in audience' : null;
    if (misrouted) {
      // A programming error: fail loudly in development/tests; never break a business transaction in production.
      const msg = `Notification ${n.type} refused: ${misrouted} (${recipients.map((r) => r.role).join(',')})`;
      if (this.strict) throw new Error(msg);
      this.logger.error(msg);
    }
    const db = tx ?? this.prisma;
    const created: Notification[] = [];
    for (const r of recipients) {
      const row = n.dedupeKey ? await this.insertOnce(db, r, n, `${n.dedupeKey}:${key(r)}`) : await db.notification.create({
        data: { recipientRole: r.role, recipientId: r.id, type: n.type, title: n.title, body: n.body, data: n.data },
      });
      if (!row) continue; // already notified for this event
      created.push(row);
      if (spec && spec.email !== 'never') await this.queueEmail(db, row, spec.email);
    }
    return created;
  }

  /** INSERT … ON CONFLICT DO NOTHING: concurrent duplicates collapse into one row; returns null for a duplicate. */
  private async insertOnce(db: PrismaTx | PrismaService, r: Recipient, n: NewNotification, dedupeKey: string): Promise<Notification | null> {
    const rows = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO notifications (id, recipient_role, recipient_id, type, title, body, data, dedupe_key, created_at)
      VALUES (gen_random_uuid(), ${r.role}::"UserRole", ${r.id}::uuid, ${n.type}, ${n.title}, ${n.body},
              ${n.data === undefined ? null : JSON.stringify(n.data)}::jsonb, ${dedupeKey}, ${utc(new Date())}::timestamp)
      ON CONFLICT (dedupe_key) DO NOTHING
      RETURNING id`;
    if (rows.length === 0) return null;
    return db.notification.findUniqueOrThrow({ where: { id: rows[0].id } });
  }

  private async queueEmail(db: PrismaTx | PrismaService, n: Notification, policy: 'optional' | 'required') {
    const pref = await db.notificationPreference.findUnique({
      where: { recipientRole_recipientId_type: { recipientRole: n.recipientRole, recipientId: n.recipientId, type: n.type } },
    });
    const to = await this.addressOf(db, { role: n.recipientRole, id: n.recipientId });
    await this.email.enqueue(
      {
        to,
        template: n.type,
        subject: n.title,
        text: `${n.body}\n\n— MeraApnaDoc`,
        recipient: { role: n.recipientRole, id: n.recipientId },
        notificationId: n.id,
        dedupeKey: `notification:${n.id}:email`,
        allowed: policy === 'required' || pref?.email !== false,
      },
      db as PrismaTx,
    );
  }

  /** Email address on file. Patients have none (mobile-only accounts). */
  private async addressOf(db: PrismaTx | PrismaService, r: Recipient): Promise<string | null> {
    if (r.role === UserRole.DOCTOR) return (await db.doctor.findUnique({ where: { id: r.id }, select: { email: true } }))?.email ?? null;
    if (r.role === UserRole.OWNER || r.role === UserRole.VERIFIER) {
      return (await db.staffUser.findUnique({ where: { id: r.id }, select: { email: true } }))?.email ?? null;
    }
    return null;
  }

  /**
   * Push already-committed notifications to connected clients, honouring each recipient's live-alert preference,
   * and record live delivery. Never throws: a push failure must not affect the caller (the record is already safe).
   */
  publish(notifications: Notification[]): void {
    if (notifications.length === 0) return;
    void this.deliverLive(notifications).catch((err) => this.logger.warn(`Live delivery failed: ${(err as Error).message}`));
  }

  private async deliverLive(notifications: Notification[]): Promise<void> {
    for (const n of notifications) {
      if ((this.listeners.get(key({ role: n.recipientRole, id: n.recipientId })) ?? 0) === 0) continue; // offline
      const pref = await this.prisma.notificationPreference.findUnique({
        where: { recipientRole_recipientId_type: { recipientRole: n.recipientRole, recipientId: n.recipientId, type: n.type } },
        select: { browserPush: true },
      });
      if (pref && !pref.browserPush) continue; // muted: stays in the in-app list only
      this.live.next(n);
      await this.prisma.notification.update({ where: { id: n.id }, data: { liveDeliveredAt: new Date() } });
    }
  }

  /** Create outside any transaction and publish immediately. */
  async send(recipients: Recipient[], n: NewNotification): Promise<Notification[]> {
    const created = await this.create(null, recipients, n);
    this.publish(created);
    return created;
  }

  /** Every active platform owner (Deepak Rohella) — recipients of NOT-01. */
  async owners(tx?: PrismaTx): Promise<Recipient[]> {
    const db = tx ?? this.prisma;
    const owners = await db.staffUser.findMany({ where: { role: 'OWNER', active: true }, select: { id: true } });
    return owners.map((o) => ({ role: UserRole.OWNER, id: o.id }));
  }

  streamFor(recipient: Recipient): Observable<Notification> {
    const k = key(recipient);
    // Counted while subscribed only (defer → on subscribe, finalize → on unsubscribe / disconnect).
    return defer(() => {
      this.listeners.set(k, (this.listeners.get(k) ?? 0) + 1);
      return this.live.pipe(
        filter((n) => n.recipientRole === recipient.role && n.recipientId === recipient.id),
        finalize(() => {
          const left = (this.listeners.get(k) ?? 1) - 1;
          if (left <= 0) this.listeners.delete(k);
          else this.listeners.set(k, left);
        }),
      );
    });
  }

  // ----------------------------------------------------------------------------------------------- history / read

  private where(recipient: Recipient, q: Partial<ListQuery> = {}): Prisma.NotificationWhereInput {
    // Allowed types = the requested type and/or every type in the requested category (intersection when both).
    let types: string[] | null = q.type ? [q.type] : null;
    if (q.category) {
      const inCategory = typesFor(recipient.role).filter((t) => t.spec.category === q.category).map((t) => t.type);
      types = types ? types.filter((t) => inCategory.includes(t)) : inCategory;
    }
    return {
      recipientRole: recipient.role,
      recipientId: recipient.id,
      ...(q.unreadOnly ? { readAt: null } : {}),
      ...(types ? { type: { in: types } } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {}),
    };
  }

  async list(recipient: Recipient, opts: ListQuery) {
    const where = this.where(recipient, opts);
    const [items, total, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
      }),
      this.prisma.notification.count({ where }),
      this.unreadCount(recipient),
    ]);
    return { items: items.map(toNotificationView), page: opts.page, pageSize: opts.pageSize, total, unread };
  }

  unreadCount(recipient: Recipient): Promise<number> {
    return this.prisma.notification.count({
      where: { recipientRole: recipient.role, recipientId: recipient.id, readAt: null },
    });
  }

  /** Unread counts per category (for tabs / badges). */
  async unreadByCategory(recipient: Recipient): Promise<Record<string, number>> {
    const rows = await this.prisma.notification.groupBy({
      by: ['type'],
      where: { recipientRole: recipient.role, recipientId: recipient.id, readAt: null },
      _count: { _all: true },
    });
    const out: Record<string, number> = {};
    for (const r of rows) {
      const c = notificationSpec(r.type)?.category ?? 'OTHER';
      out[c] = (out[c] ?? 0) + r._count._all;
    }
    return out;
  }

  async get(recipient: Recipient, id: string): Promise<NotificationView> {
    const n = await this.prisma.notification.findFirst({ where: { id, recipientRole: recipient.role, recipientId: recipient.id } });
    if (!n) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found' });
    return toNotificationView(n);
  }

  async markRead(recipient: Recipient, id: string): Promise<NotificationView> {
    // Scoped by recipient: you can only touch your own notifications (NFR-02).
    const n = await this.prisma.notification.findFirst({
      where: { id, recipientRole: recipient.role, recipientId: recipient.id },
    });
    if (!n) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found' });
    if (n.readAt) return toNotificationView(n);
    // Conditional update: a concurrent read keeps the first read time.
    await this.prisma.notification.updateMany({ where: { id, readAt: null }, data: { readAt: new Date() } });
    return toNotificationView(await this.prisma.notification.findUniqueOrThrow({ where: { id } }));
  }

  /** Mark several of MY notifications read. Ids that are not mine are ignored (never revealed). */
  async markManyRead(recipient: Recipient, ids: string[]): Promise<{ updated: number }> {
    const { count } = await this.prisma.notification.updateMany({
      where: { id: { in: ids }, recipientRole: recipient.role, recipientId: recipient.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }

  async markAllRead(recipient: Recipient, category?: NotificationCategory): Promise<{ updated: number }> {
    const { count } = await this.prisma.notification.updateMany({
      where: { ...this.where(recipient, { category }), readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }

  // ------------------------------------------------------------------------------------------------ preferences

  /** Every type this user can receive, with the current settings and what may be changed. */
  async preferences(recipient: Recipient) {
    const saved = await this.prisma.notificationPreference.findMany({ where: { recipientRole: recipient.role, recipientId: recipient.id } });
    return {
      inApp: 'Every notification is always kept in your notification list; settings below only control alerts.',
      items: typesFor(recipient.role).map(({ type, spec }) => {
        const p = saved.find((s) => s.type === type);
        return {
          type,
          category: spec.category,
          description: spec.description,
          inApp: true,
          browserPush: p?.browserPush ?? true,
          email: spec.email === 'never' ? false : spec.email === 'required' ? true : (p?.email ?? true),
          emailAvailable: spec.email !== 'never',
          emailChangeable: spec.email === 'optional',
        };
      }),
    };
  }

  async updatePreferences(recipient: Recipient, changes: { type: string; browserPush?: boolean; email?: boolean }[]) {
    const allowed = new Map(typesFor(recipient.role).map((t) => [t.type, t.spec]));
    const errors: { field: string; errors: string[] }[] = [];
    changes.forEach((c, i) => {
      const spec = allowed.get(c.type);
      if (!spec) errors.push({ field: `items.${i}.type`, errors: [`${c.type} is not a notification you can receive`] });
      else if (c.email !== undefined && spec.email !== 'optional') {
        errors.push({ field: `items.${i}.email`, errors: [spec.email === 'never' ? 'this notification is never emailed' : 'this email cannot be turned off'] });
      }
    });
    if (new Set(changes.map((c) => c.type)).size !== changes.length) errors.push({ field: 'items', errors: ['each type may appear once'] });
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', details: errors });

    await this.prisma.$transaction(async (tx) => {
      for (const c of changes) {
        const data = { ...(c.browserPush !== undefined ? { browserPush: c.browserPush } : {}), ...(c.email !== undefined ? { email: c.email } : {}) };
        await tx.notificationPreference.upsert({
          where: { recipientRole_recipientId_type: { recipientRole: recipient.role, recipientId: recipient.id, type: c.type } },
          create: { recipientRole: recipient.role, recipientId: recipient.id, type: c.type, ...data },
          update: data,
        });
      }
      await this.audit.record(
        { action: AuditAction.NOTIFICATION_PREFERENCES_UPDATED, actorRole: recipient.role, actorId: recipient.id, targetType: recipient.role, targetId: recipient.id, metadata: { changes } },
        tx,
      );
    });
    return this.preferences(recipient);
  }
}
