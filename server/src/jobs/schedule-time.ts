/**
 * Pure time helpers for recurring schedules (no scheduler library needed). Interval slots are aligned to the epoch
 * in UTC, so every instance computes the same slot for the same moment; calendar schedules use an explicit IANA
 * timezone (JOBS_TIMEZONE).
 */

export interface Slot {
  /** Stable slot id used in the idempotency key. */
  key: string;
  /** When the slot's job becomes due. */
  runAt: Date;
  /** Start of the following slot (shown to the owner as "next run"). */
  next: Date;
  payload: Record<string, unknown>;
}

/** The interval slot containing `now`. */
export function intervalSlot(now: Date, everyMinutes: number): Slot {
  const ms = everyMinutes * 60_000;
  const start = Math.floor(now.getTime() / ms) * ms;
  return { key: new Date(start).toISOString(), runAt: new Date(start), next: new Date(start + ms), payload: {} };
}

/** Wall-clock parts of an instant in a timezone. */
export function zonedParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** The UTC instant at which the wall clock in `timeZone` reads year-month-day hour:00. */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, day, hour);
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(guess), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += wanted - shown;
  }
  return new Date(guess);
}

const ym = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
const addMonths = (year: number, month: number, n: number) => {
  const idx = year * 12 + (month - 1) + n;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
};

/**
 * Monthly trigger for the reporting period that has closed: on `day` at `hour` (local time in `timeZone`) of month M,
 * the job for period M−1 becomes due. Before that moment in month M, the slot is the one for M−2 (already
 * triggered last month), so it is never created twice and a missed run is caught up as soon as the scheduler ticks.
 */
export function monthlySlot(now: Date, day: number, hour: number, timeZone: string): Slot {
  const local = zonedParts(now, timeZone);
  const thisTrigger = zonedTimeToUtc(local.year, local.month, day, hour, timeZone);
  const triggerMonth = now >= thisTrigger ? { year: local.year, month: local.month } : addMonths(local.year, local.month, -1);
  const runAt = zonedTimeToUtc(triggerMonth.year, triggerMonth.month, day, hour, timeZone);
  const after = addMonths(triggerMonth.year, triggerMonth.month, 1);
  const prev = addMonths(triggerMonth.year, triggerMonth.month, -1);
  const period = ym(prev.year, prev.month);
  return { key: period, runAt, next: zonedTimeToUtc(after.year, after.month, day, hour, timeZone), payload: { period, timezone: timeZone } };
}
