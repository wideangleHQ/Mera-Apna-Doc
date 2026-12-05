import { DoctorServiceStatus, Prisma } from '@prisma/client';
import { decideSettlement } from '../payments/payment-state';
import { isAcceptingNewConsultations } from '../referrals/doctor-availability';
import {
  IST_OFFSET_MS,
  SubscriptionFacts,
  addCalendarMonths,
  evaluateService,
  nextPlanPeriodStart,
  planDueAt,
  serviceStatusWhere,
} from './subscription-policy';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BUFFER = DAY;
/** An instant given as IST wall-clock time. */
const ist = (y: number, m: number, d: number, h = 0, min = 0) => new Date(Date.UTC(y, m - 1, d, h, min) - IST_OFFSET_MS);

describe('addCalendarMonths (IST calendar, month-end clamping)', () => {
  it.each([
    ['15 Jan + 1', ist(2027, 1, 15, 10), 1, ist(2027, 2, 15, 10)],
    ['31 Jan + 1 (non-leap) → 28 Feb', ist(2027, 1, 31, 9), 1, ist(2027, 2, 28, 9)],
    ['31 Jan + 1 (leap) → 29 Feb', ist(2028, 1, 31, 9), 1, ist(2028, 2, 29, 9)],
    ['29 Feb + 12 → 28 Feb', ist(2028, 2, 29, 12), 12, ist(2029, 2, 28, 12)],
    ['31 Aug + 6 → 28 Feb', ist(2026, 8, 31), 6, ist(2027, 2, 28)],
    ['30 Nov + 3 → 28 Feb', ist(2026, 11, 30, 23, 59), 3, ist(2027, 2, 28, 23, 59)],
    ['31 Oct + 3 → 31 Jan (year rollover)', ist(2026, 10, 31, 18), 3, ist(2027, 1, 31, 18)],
    ['31 Mar + 1 → 30 Apr', ist(2027, 3, 31), 1, ist(2027, 4, 30)],
    ['+ 0 is identity', ist(2027, 5, 5, 5), 0, ist(2027, 5, 5, 5)],
    ['+ 12 → same date next year', ist(2026, 12, 7, 14, 30), 12, ist(2027, 12, 7, 14, 30)],
  ])('%s', (_label, from, months, expected) => {
    expect(addCalendarMonths(from, months).toISOString()).toBe(expected.toISOString());
  });

  it('counts months on the Indian calendar, not UTC (instant late on 31 Jan UTC is already 1 Feb in IST)', () => {
    const from = new Date('2027-01-31T20:00:00.000Z'); // 1 Feb 01:30 IST
    expect(addCalendarMonths(from, 1).toISOString()).toBe('2027-02-28T20:00:00.000Z'); // 1 Mar 01:30 IST
  });

  it('keeps millisecond precision and refuses negative or fractional months', () => {
    const from = new Date('2027-03-10T06:07:08.123Z');
    expect(addCalendarMonths(from, 3).toISOString()).toBe('2027-06-10T06:07:08.123Z');
    expect(() => addCalendarMonths(from, -1)).toThrow(RangeError);
    expect(() => addCalendarMonths(from, 1.5)).toThrow(RangeError);
  });
});

/** A doctor registered at `reg`: 30-day trial, onboarding due 30 days after trial end. */
const facts = (reg: Date, over: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({
  trialEndsAt: new Date(reg.getTime() + 30 * DAY),
  onboardingDueAt: new Date(reg.getTime() + 60 * DAY),
  onboardingPaidAt: null,
  planPaidThrough: null,
  ...over,
});
const at = (reg: Date, dayOffset: number, extraMs = 0) => new Date(reg.getTime() + dayOffset * DAY + extraMs);

describe('evaluateService (approved lifecycle)', () => {
  const reg = new Date('2027-01-01T04:30:00.000Z');

  it('TRIAL during the 30-day trial', () => {
    const ev = evaluateService(facts(reg), at(reg, 29), BUFFER);
    expect(ev.status).toBe('TRIAL');
    expect(ev.overdue).toEqual([]);
    expect(ev.upcoming.map((d) => d.obligation)).toEqual(['PLAN', 'ONBOARDING']);
  });

  it('plan unpaid at trial end → BUFFER for exactly 1 day → HARD_PAUSED', () => {
    const f = facts(reg);
    expect(evaluateService(f, at(reg, 30, -1), BUFFER).status).toBe('TRIAL');
    expect(evaluateService(f, at(reg, 30), BUFFER).status).toBe('BUFFER');
    expect(evaluateService(f, at(reg, 31, -1), BUFFER).status).toBe('BUFFER');
    expect(evaluateService(f, at(reg, 31), BUFFER).status).toBe('HARD_PAUSED');
    expect(evaluateService(f, at(reg, 31), BUFFER).overdue[0]).toMatchObject({ obligation: 'PLAN', dueAt: f.trialEndsAt });
  });

  it('plan paid, onboarding unpaid at day 60 → BUFFER → HARD_PAUSED; paying restores ACTIVE', () => {
    const f = facts(reg, { planPaidThrough: addCalendarMonths(at(reg, 30), 3) });
    expect(evaluateService(f, at(reg, 45), BUFFER).status).toBe('ACTIVE');
    expect(evaluateService(f, at(reg, 60), BUFFER).status).toBe('BUFFER');
    expect(evaluateService(f, at(reg, 61), BUFFER).status).toBe('HARD_PAUSED');
    expect(evaluateService(f, at(reg, 61), BUFFER).overdue.map((d) => d.obligation)).toEqual(['ONBOARDING']);
    expect(evaluateService({ ...f, onboardingPaidAt: at(reg, 61) }, at(reg, 61), BUFFER).status).toBe('ACTIVE');
  });

  it('both overdue: worst wins, both listed earliest first', () => {
    const ev = evaluateService(facts(reg), at(reg, 60, HOUR), BUFFER);
    expect(ev.status).toBe('HARD_PAUSED'); // plan overdue since day 30
    expect(ev.overdue.map((d) => d.obligation)).toEqual(['PLAN', 'ONBOARDING']);
  });

  it('plan period ends → renewal due at period end, same buffer', () => {
    const end = addCalendarMonths(at(reg, 30), 3);
    const f = facts(reg, { planPaidThrough: end, onboardingPaidAt: at(reg, 40) });
    expect(evaluateService(f, new Date(end.getTime() - 1), BUFFER).status).toBe('ACTIVE');
    expect(evaluateService(f, end, BUFFER).status).toBe('BUFFER');
    expect(evaluateService(f, new Date(end.getTime() + DAY), BUFFER).status).toBe('HARD_PAUSED');
  });

  it('a plan paid during the trial keeps TRIAL until the trial ends, then ACTIVE', () => {
    const f = facts(reg, { planPaidThrough: addCalendarMonths(at(reg, 30), 3) });
    expect(evaluateService(f, at(reg, 10), BUFFER).status).toBe('TRIAL');
    expect(evaluateService(f, at(reg, 30), BUFFER).status).toBe('ACTIVE');
  });

  it('buffer length is configurable (0 = immediate hard pause)', () => {
    expect(evaluateService(facts(reg), at(reg, 30), 0).status).toBe('HARD_PAUSED');
    expect(evaluateService(facts(reg), at(reg, 31), 2 * DAY).status).toBe('BUFFER');
  });
});

describe('plan periods ("extend from end")', () => {
  const reg = new Date('2027-01-01T04:30:00.000Z');

  it('paid during the trial → starts at trial end', () => {
    const f = facts(reg);
    expect(nextPlanPeriodStart(f, at(reg, 5))).toEqual(f.trialEndsAt);
  });

  it('paid while a period runs → starts when it ends', () => {
    const end = addCalendarMonths(at(reg, 30), 3);
    expect(nextPlanPeriodStart(facts(reg, { planPaidThrough: end }), at(reg, 50))).toEqual(end);
  });

  it('paid after a lapse (buffer or hard pause) → starts at payment', () => {
    const end = addCalendarMonths(at(reg, 30), 3);
    const paidAt = new Date(end.getTime() + 5 * DAY);
    expect(nextPlanPeriodStart(facts(reg, { planPaidThrough: end }), paidAt)).toEqual(paidAt);
    expect(nextPlanPeriodStart(facts(reg), at(reg, 33))).toEqual(at(reg, 33));
  });

  it('planDueAt is the later of trial end and the paid-through date', () => {
    const f = facts(reg);
    expect(planDueAt(f)).toEqual(f.trialEndsAt);
    expect(planDueAt({ ...f, planPaidThrough: at(reg, 10) })).toEqual(f.trialEndsAt);
    expect(planDueAt({ ...f, planPaidThrough: at(reg, 100) })).toEqual(at(reg, 100));
  });
});

// --------------------------------------------------------------------------------------------------------------
// serviceStatusWhere must select exactly the doctors evaluateService puts in each status. A tiny in-memory
// interpreter for the Prisma filter subset it uses checks this on many generated fact combinations.

type Row = SubscriptionFacts;
function matches(row: Row, w: Prisma.DoctorWhereInput): boolean {
  return Object.entries(w).every(([k, v]) => {
    if (k === 'AND') return (v as Prisma.DoctorWhereInput[]).every((x) => matches(row, x));
    if (k === 'OR') return (v as Prisma.DoctorWhereInput[]).some((x) => matches(row, x));
    if (k === 'NOT') return !matches(row, v as Prisma.DoctorWhereInput);
    const value = (row as unknown as Record<string, Date | null>)[k];
    if (v === null) return value === null;
    const f = v as { lte?: Date; lt?: Date; gt?: Date; gte?: Date };
    if (value === null) return false;
    const t = value.getTime();
    return (
      (f.lte === undefined || t <= f.lte.getTime()) &&
      (f.lt === undefined || t < f.lt.getTime()) &&
      (f.gt === undefined || t > f.gt.getTime()) &&
      (f.gte === undefined || t >= f.gte.getTime())
    );
  });
}

describe('serviceStatusWhere agrees with evaluateService', () => {
  it('for every status over a grid of trial / plan / onboarding situations', () => {
    const reg = new Date('2027-01-01T00:00:00.000Z');
    const offsets = [-1, 0, 12, 29.99, 30, 30.5, 31, 45, 59.9, 60, 60.5, 61, 95, 130, 400].map((d) => d * DAY);
    const planEnds = [null, 20, 30, 31, 60, 120, 121, 500].map((d) => (d === null ? null : at(reg, d)));
    const onboardingPaid = [null, at(reg, 50)];
    let checked = 0;
    for (const o of offsets) {
      const now = new Date(reg.getTime() + o);
      for (const planPaidThrough of planEnds) {
        for (const onboardingPaidAt of onboardingPaid) {
          const row = facts(reg, { planPaidThrough, onboardingPaidAt });
          const expected = evaluateService(row, now, BUFFER).status;
          for (const s of Object.values(DoctorServiceStatus)) {
            expect({ s, o, planPaidThrough, onboardingPaidAt, m: matches(row, serviceStatusWhere(s, now, BUFFER)) }).toEqual({
              s,
              o,
              planPaidThrough,
              onboardingPaidAt,
              m: s === expected,
            });
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(offsets.length * planEnds.length * onboardingPaid.length * 4);
  });
});

describe('availability uses the computed state (no scheduler needed)', () => {
  const reg = new Date(Date.now() - 31 * DAY - HOUR); // trial ended 25 hours ago, nothing paid
  const base = { deletedAt: null, serviceStatus: DoctorServiceStatus.TRIAL, ...facts(reg) };

  it('blocks a doctor whose stored status is still TRIAL but whose plan is overdue past the buffer', () => {
    expect(isAcceptingNewConsultations(base)).toBe(false);
  });

  it('allows the same doctor once the plan is paid, and while within the trial', () => {
    expect(isAcceptingNewConsultations({ ...base, planPaidThrough: new Date(Date.now() + 80 * DAY) })).toBe(true);
    expect(isAcceptingNewConsultations({ ...base, ...facts(new Date()) })).toBe(true);
  });

  it('never accepts a deleted doctor, and honours a stored pause', () => {
    const ok = { ...base, ...facts(new Date()) };
    expect(isAcceptingNewConsultations({ ...ok, deletedAt: new Date() })).toBe(false);
    expect(isAcceptingNewConsultations({ ...ok, serviceStatus: DoctorServiceStatus.HARD_PAUSED })).toBe(false);
  });
});

describe('shared settlement decision applied to doctor payments', () => {
  const expected = { status: 'CREATED' as const, gatewayOrderId: 'order_ABC123', amountPaise: 150000, currency: 'INR' };
  const gp = (over: object) => ({
    kind: 'gateway' as const,
    payment: { id: 'pay_X1', orderId: 'order_ABC123', status: 'CAPTURED' as const, rawStatus: 'captured', amountPaise: 150000, currency: 'INR', method: 'upi', errorCode: null, errorReason: null, ...over },
  });

  it('captures only when order, amount and currency all match', () => {
    expect(decideSettlement(expected, gp({}))).toEqual({ to: 'CAPTURED' });
    expect(decideSettlement(expected, gp({ amountPaise: 100 }))).toMatchObject({ to: 'UNDER_VERIFICATION', review: 'AMOUNT_MISMATCH' });
    expect(decideSettlement(expected, gp({ currency: 'USD' }))).toMatchObject({ to: 'UNDER_VERIFICATION', review: 'AMOUNT_MISMATCH' });
    expect(decideSettlement(expected, gp({ orderId: 'order_OTHER1' }))).toMatchObject({ to: 'UNDER_VERIFICATION', review: 'ORDER_MISMATCH' });
    expect(decideSettlement({ ...expected, gatewayOrderId: null }, gp({}))).toMatchObject({ review: 'ORDER_MISMATCH' });
  });

  it('maps failure, pending and refunds safely', () => {
    expect(decideSettlement(expected, gp({ status: 'FAILED' }))).toEqual({ to: 'FAILED' });
    expect(decideSettlement(expected, gp({ status: 'CREATED' }))).toEqual({ to: null });
    expect(decideSettlement(expected, gp({ status: 'REFUNDED' }))).toMatchObject({ review: 'REFUNDED_AT_GATEWAY' });
    expect(decideSettlement({ ...expected, status: 'CAPTURED' }, gp({ status: 'REFUNDED' }))).toEqual({ to: null });
  });
});
