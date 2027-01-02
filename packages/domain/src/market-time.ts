/**
 * Delivery promises are calendar dates in the market's own time zone. Gulf Standard Time is
 * UTC+4 all year, so the offset is a constant rather than a time zone database lookup.
 */

const MARKET_OFFSET_MS = 4 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD`. Sorts chronologically as plain text. */
export type CalendarDate = string;

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

function toUtcMidnight(date: CalendarDate): number {
  const time = CALENDAR_DATE.test(date) ? Date.parse(`${date}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(time)) throw new RangeError(`Not a calendar date: ${date}`);
  return time;
}

export function marketDate(instant: Date): CalendarDate {
  return new Date(instant.getTime() + MARKET_OFFSET_MS).toISOString().slice(0, 10);
}

export function marketHour(instant: Date): number {
  return new Date(instant.getTime() + MARKET_OFFSET_MS).getUTCHours();
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  return new Date(toUtcMidnight(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 0 is Sunday, 6 is Saturday. */
export function weekday(date: CalendarDate): number {
  return new Date(toUtcMidnight(date)).getUTCDay();
}

export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return Math.round((toUtcMidnight(to) - toUtcMidnight(from)) / DAY_MS);
}
