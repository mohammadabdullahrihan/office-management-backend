import { RecurrenceFrequency } from '../models/Task';

/**
 * Advances `date` by one occurrence of `frequency` × `interval`. Returns a
 * new Date — never mutates the input. Shared by tasks.controller.ts (to
 * compute a new template's first `nextRunAt`) and services/reminders.ts's
 * `checkRecurringTasks` (to advance it after each generated instance).
 */
export function advanceRecurrence(date: Date, frequency: RecurrenceFrequency, interval: number): Date {
  const next = new Date(date);
  if (frequency === 'daily') {
    next.setDate(next.getDate() + interval);
  } else if (frequency === 'weekly') {
    next.setDate(next.getDate() + interval * 7);
  } else {
    next.setMonth(next.getMonth() + interval);
  }
  return next;
}
