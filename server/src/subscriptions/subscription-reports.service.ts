import { Injectable, NotFoundException } from '@nestjs/common';
import { Doctor, DoctorPaymentPurpose, DoctorServiceStatus, PaymentStatus, Prisma, SubscriptionFeeType } from '@prisma/client';
import { doctorDisplayName } from '../doctors/doctor.presenter';
import { PrismaService } from '../prisma/prisma.service';
import { days, serviceStatusWhere } from './subscription-policy';
import { SubscriptionStateService } from './subscription-state.service';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const ALL_STATUSES = Object.values(DoctorServiceStatus);

export interface Page {
  page: number;
  pageSize: number;
}

/**
 * Owner reports and lists (Phase 10, approved scope: read-only). Statuses shown are COMPUTED from the stored
 * deadlines at request time, so they are correct whether or not the state evaluator has run yet; the stored column
 * is shown alongside for transparency. Revenue counts only verified, granted payments (captured at the gateway and
 * applied to a subscription) — payments under review are reported separately, never as revenue.
 */
@Injectable()
export class SubscriptionReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly state: SubscriptionStateService,
  ) {}

  private liveWhere(status?: DoctorServiceStatus | DoctorServiceStatus[], now = new Date()): Prisma.DoctorWhereInput {
    const statuses = status === undefined ? [] : Array.isArray(status) ? status : [status];
    return {
      deletedAt: null,
      ...(statuses.length > 0 ? { OR: statuses.map((s) => serviceStatusWhere(s, now, this.state.bufferMs)) } : {}),
    };
  }

  private doctorRow(d: Doctor, now: Date) {
    const ev = this.state.evaluate(d, now);
    const next = ev.upcoming[0] ?? null;
    return {
      doctorId: d.id,
      displayName: doctorDisplayName(d.name),
      department: d.department,
      mobile: d.mobile,
      nmcStatus: d.nmcStatus,
      status: ev.status,
      storedStatus: d.serviceStatus,
      statusChangedAt: iso(d.serviceStatusChangedAt),
      trialEndsAt: d.trialEndsAt.toISOString(),
      onboarding: { dueAt: d.onboardingDueAt.toISOString(), paidAt: iso(d.onboardingPaidAt) },
      planPaidThrough: iso(d.planPaidThrough),
      overdue: ev.overdue.map((o) => ({ obligation: o.obligation, dueAt: o.dueAt.toISOString(), bufferEndsAt: o.bufferEndsAt.toISOString() })),
      nextDue: next ? { obligation: next.obligation, dueAt: next.dueAt.toISOString() } : null,
    };
  }

  async listDoctors(q: Page & { status?: DoctorServiceStatus; search?: string }) {
    const now = new Date();
    const where: Prisma.DoctorWhereInput = {
      AND: [
        this.liveWhere(q.status, now),
        q.search
          ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { mobile: { contains: q.search } }, { email: { contains: q.search, mode: 'insensitive' } }] }
          : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.doctor.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.doctor.count({ where }),
    ]);
    return { items: rows.map((d) => this.doctorRow(d, now)), page: q.page, pageSize: q.pageSize, total };
  }

  /** Doctors whose next payment falls due within `withinDays` (and is not yet overdue), soonest first. */
  async expiring(q: Page & { withinDays: number }) {
    const now = new Date();
    const until = new Date(now.getTime() + days(q.withinDays));
    const where: Prisma.DoctorWhereInput = {
      AND: [
        this.liveWhere([DoctorServiceStatus.TRIAL, DoctorServiceStatus.ACTIVE], now),
        {
          OR: [
            // plan due (= latest paid period end, or trial end when none) inside [now, until)
            { planPaidThrough: null, trialEndsAt: { gte: now, lt: until } },
            { planPaidThrough: { gte: now, lt: until }, trialEndsAt: { lt: until } },
            { onboardingPaidAt: null, onboardingDueAt: { gte: now, lt: until } },
          ],
        },
      ],
    };
    const rows = await this.prisma.doctor.findMany({ where });
    const items = rows
      .map((d) => this.doctorRow(d, now))
      .sort((a, b) => (a.nextDue?.dueAt ?? '').localeCompare(b.nextDue?.dueAt ?? ''));
    return { withinDays: q.withinDays, items: items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), page: q.page, pageSize: q.pageSize, total: items.length };
  }

  /** Doctors not accepting new consultations because of billing (BUFFER or HARD_PAUSED). */
  async paused(q: Page & { status?: 'BUFFER' | 'HARD_PAUSED' }) {
    const now = new Date();
    const where = this.liveWhere(q.status ?? [DoctorServiceStatus.BUFFER, DoctorServiceStatus.HARD_PAUSED], now);
    const [rows, total] = await Promise.all([
      this.prisma.doctor.findMany({ where, orderBy: { createdAt: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.doctor.count({ where }),
    ]);
    return { items: rows.map((d) => this.doctorRow(d, now)), page: q.page, pageSize: q.pageSize, total };
  }

  async doctorDetail(doctorId: string) {
    const now = new Date();
    const d = await this.prisma.doctor.findUnique({ where: { id: doctorId } });
    if (!d) throw new NotFoundException({ code: 'DOCTOR_NOT_FOUND', message: 'Doctor not found.' });
    const [charges, payments, events] = await Promise.all([
      this.prisma.doctorSubscription.findMany({ where: { doctorId }, orderBy: { paidAt: 'desc' }, include: { doctorPayment: { select: { reference: true } } } }),
      this.prisma.doctorPayment.findMany({ where: { doctorId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.subscriptionEvent.findMany({ where: { doctorId }, orderBy: { id: 'desc' }, take: 50 }),
    ]);
    return {
      ...this.doctorRow(d, now),
      deleted: !!d.deletedAt,
      charges: charges.map((c) => ({
        feeType: c.feeType,
        paymentReference: c.doctorPayment.reference,
        planCode: c.planCode,
        amountPaise: c.amountPaise,
        periodStart: iso(c.periodStart),
        periodEnd: iso(c.periodEnd),
        paidAt: c.paidAt.toISOString(),
      })),
      payments: payments.map((p) => this.paymentRow(p)),
      events: events.map((e) => ({ type: e.type, from: e.fromStatus, to: e.toStatus, reason: e.reason, at: e.createdAt.toISOString() })),
    };
  }

  async listPayments(
    q: Page & { status?: PaymentStatus; feeType?: SubscriptionFeeType; purpose?: DoctorPaymentPurpose; requiresReview?: boolean; from?: Date; to?: Date },
  ) {
    const where: Prisma.DoctorPaymentWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.feeType ? { feeType: q.feeType } : {}),
      ...(q.purpose ? { purpose: q.purpose } : {}),
      ...(q.requiresReview !== undefined ? { requiresReview: q.requiresReview } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.doctorPayment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { doctor: { select: { id: true, name: true } }, events: { orderBy: { id: 'asc' } } },
      }),
      this.prisma.doctorPayment.count({ where }),
    ]);
    return {
      items: rows.map((p) => ({
        ...this.paymentRow(p),
        doctor: { id: p.doctor.id, displayName: doctorDisplayName(p.doctor.name) },
        history: p.events.map((e) => ({ from: e.fromStatus, to: e.toStatus, source: e.source, note: e.note, at: e.createdAt.toISOString() })),
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /** Revenue from verified payments only, by charge type and by plan, for [from, to) on the payment time. */
  async revenue(q: { from?: Date; to?: Date }) {
    const paidAt = q.from || q.to ? { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } : undefined;
    const where: Prisma.DoctorSubscriptionWhereInput = paidAt ? { paidAt } : {};
    const [byType, byPlan, review] = await Promise.all([
      this.prisma.doctorSubscription.groupBy({ by: ['feeType'], where, _sum: { amountPaise: true }, _count: { _all: true } }),
      this.prisma.doctorSubscription.groupBy({ by: ['planCode'], where: { ...where, feeType: 'PLAN' }, _sum: { amountPaise: true }, _count: { _all: true } }),
      // Captured at the gateway but NOT applied (e.g. duplicate onboarding): money held, pending a staff decision.
      this.prisma.doctorPayment.aggregate({
        where: { status: 'CAPTURED', requiresReview: true, subscription: null, ...(paidAt ? { paidAt } : {}) },
        _sum: { amountPaise: true },
        _count: { _all: true },
      }),
    ]);
    const sum = (t: SubscriptionFeeType) => byType.find((r) => r.feeType === t)?._sum.amountPaise ?? 0;
    const count = (t: SubscriptionFeeType) => byType.find((r) => r.feeType === t)?._count._all ?? 0;
    return {
      currency: 'INR',
      from: iso(q.from),
      to: iso(q.to),
      totalPaise: sum('ONBOARDING') + sum('PLAN'),
      onboarding: { amountPaise: sum('ONBOARDING'), payments: count('ONBOARDING') },
      plans: {
        amountPaise: sum('PLAN'),
        payments: count('PLAN'),
        byPlan: byPlan.map((r) => ({ planCode: r.planCode, amountPaise: r._sum.amountPaise ?? 0, payments: r._count._all })),
      },
      capturedUnderReview: { amountPaise: review._sum.amountPaise ?? 0, payments: review._count._all },
    };
  }

  /** Per plan: catalogue entry, purchases vs renewals, revenue, and doctors whose current period is on that plan. */
  async planStats() {
    const now = new Date();
    const [plans, totals, renewals, current] = await Promise.all([
      this.prisma.subscriptionPlan.findMany({ orderBy: [{ sortOrder: 'asc' }, { durationMonths: 'asc' }] }),
      this.prisma.doctorSubscription.groupBy({ by: ['planCode'], where: { feeType: 'PLAN' }, _sum: { amountPaise: true }, _count: { _all: true } }),
      this.prisma.doctorPayment.groupBy({
        by: ['planCode', 'purpose'],
        where: { feeType: 'PLAN', subscription: { isNot: null } },
        _count: { _all: true },
      }),
      this.prisma.doctorSubscription.findMany({
        where: { feeType: 'PLAN', periodStart: { lte: now }, periodEnd: { gt: now }, doctor: { deletedAt: null } },
        select: { planCode: true, doctorId: true },
      }),
    ]);
    const statusCounts = await Promise.all(ALL_STATUSES.map(async (s) => [s, await this.prisma.doctor.count({ where: this.liveWhere(s, now) })] as const));
    return {
      doctorsByStatus: Object.fromEntries(statusCounts),
      plans: plans.map((p) => {
        const t = totals.find((r) => r.planCode === p.code);
        const r = (purpose: DoctorPaymentPurpose) => renewals.find((x) => x.planCode === p.code && x.purpose === purpose)?._count._all ?? 0;
        return {
          code: p.code,
          name: p.name,
          durationMonths: p.durationMonths,
          currentPricePaise: p.amountPaise,
          active: p.active,
          purchases: r('SUBSCRIPTION_PURCHASE'),
          renewals: r('SUBSCRIPTION_RENEWAL'),
          revenuePaise: t?._sum.amountPaise ?? 0,
          doctorsCurrentlyOnPlan: new Set(current.filter((c) => c.planCode === p.code).map((c) => c.doctorId)).size,
        };
      }),
    };
  }

  private paymentRow(p: {
    reference: string;
    status: PaymentStatus;
    purpose: DoctorPaymentPurpose;
    feeType: SubscriptionFeeType;
    planCode: string | null;
    amountPaise: number;
    currency: string;
    gatewayOrderId: string | null;
    gatewayPaymentId: string | null;
    gatewayStatus: string | null;
    failureReason: string | null;
    requiresReview: boolean;
    reviewReason: string | null;
    createdAt: Date;
    paidAt: Date | null;
  }) {
    return {
      reference: p.reference,
      status: p.status,
      purpose: p.purpose,
      feeType: p.feeType,
      planCode: p.planCode,
      amountPaise: p.amountPaise,
      currency: p.currency,
      gatewayOrderId: p.gatewayOrderId,
      gatewayPaymentId: p.gatewayPaymentId,
      gatewayStatus: p.gatewayStatus,
      failureReason: p.failureReason,
      requiresReview: p.requiresReview,
      reviewReason: p.reviewReason,
      createdAt: p.createdAt.toISOString(),
      paidAt: iso(p.paidAt),
    };
  }
}
