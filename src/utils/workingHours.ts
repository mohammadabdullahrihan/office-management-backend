import { Settings } from '../models/Settings';

// Shared fallback used whenever the Settings singleton hasn't been created
// yet or the DB is briefly unreachable — matches Settings.ts's own schema
// defaults, so behavior before/after the first `Settings` doc exists is
// identical.
export const DEFAULT_WORKING_HOURS = { start: '09:00', end: '18:00' };

/**
 * Reads `{ start, end }` ("HH:MM") from the Settings singleton, falling back
 * to DEFAULT_WORKING_HOURS on any error or if unset. This is the single
 * source of truth for "is this check-in/check-out on time" — the admin's
 * Working Hours save on the Settings page flows through here, instead of a
 * hardcoded cutoff.
 */
export async function getWorkingHours(): Promise<{ start: string; end: string }> {
  try {
    const settings = await Settings.findOne().lean();
    return {
      start: settings?.workingHours?.start || DEFAULT_WORKING_HOURS.start,
      end: settings?.workingHours?.end || DEFAULT_WORKING_HOURS.end,
    };
  } catch {
    return DEFAULT_WORKING_HOURS;
  }
}

/** Parses "HH:MM" into a Date sharing `reference`'s calendar day. */
export function timeOnDate(reference: Date, hhmm: string): Date {
  const [hourStr, minuteStr] = hhmm.split(':');
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  const result = new Date(reference);
  result.setHours(Number.isFinite(hour) ? hour : 0, Number.isFinite(minute) ? minute : 0, 0, 0);
  return result;
}
