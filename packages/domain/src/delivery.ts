import { addDays, type CalendarDate, marketDate, marketHour, weekday } from './market-time.ts';

/** A supplier's approved dispatch routine for one temperature lane and one zone. */
export interface DeliverySchedule {
  /** Orders placed at or after this market hour are handled the next open day. */
  readonly cutoffHour: number;
  /** 0 is Sunday. Days on which the supplier neither dispatches nor delivers. */
  readonly closedWeekdays: readonly number[];
  readonly leadDaysMin: number;
  readonly leadDaysMax: number;
}

export interface DeliveryWindow {
  readonly earliest: CalendarDate;
  readonly latest: CalendarDate;
}

function nextOpenDay(date: CalendarDate, closed: ReadonlySet<number>): CalendarDate {
  let candidate = date;
  while (closed.has(weekday(candidate))) candidate = addDays(candidate, 1);
  return candidate;
}

function addOpenDays(date: CalendarDate, days: number, closed: ReadonlySet<number>): CalendarDate {
  let candidate = date;
  for (let remaining = days; remaining > 0; remaining -= 1) {
    candidate = nextOpenDay(addDays(candidate, 1), closed);
  }
  return candidate;
}

export function deliveryWindow(orderedAt: Date, schedule: DeliverySchedule): DeliveryWindow {
  const closed = new Set(schedule.closedWeekdays);
  if (closed.size >= 7) throw new RangeError('A delivery schedule needs at least one open weekday');
  if (schedule.leadDaysMin < 0 || schedule.leadDaysMax < schedule.leadDaysMin) {
    throw new RangeError('Lead days must be a non-negative range');
  }
  const today = marketDate(orderedAt);
  const afterCutoff = marketHour(orderedAt) >= schedule.cutoffHour;
  const handledOn = nextOpenDay(afterCutoff ? addDays(today, 1) : today, closed);
  return {
    earliest: addOpenDays(handledOn, schedule.leadDaysMin, closed),
    latest: addOpenDays(handledOn, schedule.leadDaysMax, closed),
  };
}
