import { RecurrenceFrequency } from '../models/Task';
import { DEFAULT_TIMEZONE, inZone } from './businessTime';

/**
 * Advances `date` by one occurrence of `frequency` × `interval`, counted in
 * calendar days / months of the **business timezone** `tz` (so the wall-clock
 * time of day is kept even across a DST change of the server's own zone).
 * Returns a new Date — never mutates the input. Shared by tasks.controller.ts
 * (to compute a new template's first `nextRunAt`) and services/reminders.ts's
 * `checkRecurringTasks` (to advance it after each generated instance).
 */
export function advanceRecurrence(
  date: Date,
  frequency: RecurrenceFrequency,
  interval: number,
  tz: string = DEFAULT_TIMEZONE
): Date {
  const next = inZone(date, tz);
  if (frequency === 'daily') {
    next.setDate(next.getDate() + interval);
  } else if (frequency === 'weekly') {
    next.setDate(next.getDate() + interval * 7);
  } else {
    next.setMonth(next.getMonth() + interval);
  }
  return new Date(next.getTime());
}
