import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Notification, Prisma, UserRole } from '@prisma/client';
import { Observable, Subject, filter } from 'rxjs';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';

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
}

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  data: unknown;
  createdAt: string;
  readAt: string | null;
}

export const toNotificationView = (n: Notification): NotificationView => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  data: n.data ?? null,
  createdAt: n.createdAt.toISOString(),
  readAt: n.readAt ? n.readAt.toISOString() : null,
});

/**
 * In-software / browser notifications. Every notification is persisted first (so nothing is lost if the
 * user is offline), then pushed live to any open stream for that recipient.
 *
 * Usage inside a business transaction:
 *   const created = await notifications.create(tx, recipients, n);   // in the transaction
 *   notifications.publish(created);                                  // after commit
 *
 * Live delivery is in-process. Running more than one API instance needs a shared bus (e.g. Redis pub/sub).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly live = new Subject<Notification>();

  constructor(private readonly prisma: PrismaService) {}

  async create(tx: PrismaTx | null, recipients: Recipient[], n: NewNotification): Promise<Notification[]> {
    if (recipients.length === 0) {
      this.logger.warn(`Notification ${n.type} has no recipients`);
      return [];
    }
    const db = tx ?? this.prisma;
    return Promise.all(
      recipients.map((r) =>
        db.notification.create({
          data: { recipientRole: r.role, recipientId: r.id, type: n.type, title: n.title, body: n.body, data: n.data },
        }),
      ),
    );
  }

  /** Push already-committed notifications to connected clients. */
  publish(notifications: Notification[]): void {
    for (const n of notifications) this.live.next(n);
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
    return this.live.pipe(filter((n) => n.recipientRole === recipient.role && n.recipientId === recipient.id));
  }

  async list(recipient: Recipient, opts: { unreadOnly: boolean; page: number; pageSize: number }) {
    const where: Prisma.NotificationWhereInput = {
      recipientRole: recipient.role,
      recipientId: recipient.id,
      ...(opts.unreadOnly ? { readAt: null } : {}),
    };
    const [items, total, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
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

  async markRead(recipient: Recipient, id: string): Promise<NotificationView> {
    // Scoped by recipient: you can only touch your own notifications (NFR-02).
    const n = await this.prisma.notification.findFirst({
      where: { id, recipientRole: recipient.role, recipientId: recipient.id },
    });
    if (!n) throw new NotFoundException('Notification not found');
    if (n.readAt) return toNotificationView(n);
    return toNotificationView(await this.prisma.notification.update({ where: { id }, data: { readAt: new Date() } }));
  }

  async markAllRead(recipient: Recipient): Promise<{ updated: number }> {
    const { count } = await this.prisma.notification.updateMany({
      where: { recipientRole: recipient.role, recipientId: recipient.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }
}
