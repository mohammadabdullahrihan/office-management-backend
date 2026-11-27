import { TZDate } from '@date-fns/tz';
import { Settings } from '../models/Settings';

/**
 * Business-calendar math. Every "today", "late", "weekend" and "holiday"
 * decision is made in the company's timezone (Settings.timezone, default
 * Asia/Dhaka) — never in the host's local time, which is UTC on Vercel and
 * would shift every day boundary by six hours.
 *
 * TZDate is a Date whose getters/setters (setHours, getDay, …) operate in
 * the given IANA zone; `.getTime()` is still the absolute instant.
 */

export const DEFAULT_TIMEZONE = 'Asia/Dhaka';
export const DEFAULT_WORKING_HOURS = { start: '09:00', end: '18:00' };
/** Bangladesh weekend: Friday (5) and Saturday (6). */
const WEEKEND_DAYS = new Set([5, 6]);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface BusinessCalendar {
  timezone: string;
  workingHours: { start: string; end: string };
  holidays: string[];
}

/** Reads Settings once; falls back to defaults if there's no row or the DB read fails. */
export async function getBusinessCalendar(): Promise<BusinessCalendar> {
  try {
    const settings = await Settings.findOne().lean();
    return {
      timezone: settings?.timezone || DEFAULT_TIMEZONE,
      workingHours: {
        start: settings?.workingHours?.start || DEFAULT_WORKING_HOURS.start,
        end: settings?.workingHours?.end || DEFAULT_WORKING_HOURS.end,
      },
      holidays: settings?.holidays ?? [],
    };
  } catch {
    return { timezone: DEFAULT_TIMEZONE, workingHours: DEFAULT_WORKING_HOURS, holidays: [] };
  }
}

/** `date` viewed in `tz` (a mutable copy — safe to call setters on). */
export function inZone(date: Date | number, tz: string): TZDate {
  return new TZDate(typeof date === 'number' ? date : date.getTime(), tz);
}

/** [00:00:00.000, 23:59:59.999] of the business day containing `ref`. */
export function dayBounds(ref: Date, tz: string): { start: Date; end: Date } {
  const start = inZone(ref, tz);
  start.setHours(0, 0, 0, 0);
  const end = inZone(ref, tz);
  end.setHours(23, 59, 59, 999);
  return { start: new Date(start.getTime()), end: new Date(end.getTime()) };
}

/** The instant at wall-clock `hhmm` ('HH:mm') on the business day containing `ref`. */
export function wallClockOnDate(ref: Date, hhmm: string, tz: string, extraMinutes = 0): Date {
  const [hourStr, minuteStr] = hhmm.split(':');
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  const d = inZone(ref, tz);
  d.setHours(Number.isFinite(hour) ? hour : 0, (Number.isFinite(minute) ? minute : 0) + extraMinutes, 0, 0);
  return new Date(d.getTime());
}

/** 'YYYY-MM-DD' of the business day containing `ref`. */
export function businessDateKey(ref: Date, tz: string): string {
  const d = inZone(ref, tz);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function isWeekend(ref: Date, tz: string): boolean {
  return WEEKEND_DAYS.has(inZone(ref, tz).getDay());
}

export function isHoliday(ref: Date, calendar: BusinessCalendar): boolean {
  return calendar.holidays.includes(businessDateKey(ref, calendar.timezone));
}

/** A non-working day: weekend or a configured holiday. */
export function isNonWorkingDay(ref: Date, calendar: BusinessCalendar): boolean {
  return isWeekend(ref, calendar.timezone) || isHoliday(ref, calendar);
}

/**
 * Parses a `from`/`to` query value. A bare 'YYYY-MM-DD' means a whole
 * business day — `edge: 'start'` gives its first instant, `'end'` its last
 * (so `to=2026-11-30` includes all of the 30th). Anything else is parsed as
 * a full timestamp. Returns null for an unparseable value.
 */
export function parseRangeParam(value: string, tz: string, edge: 'start' | 'end'): Date | null {
  if (DATE_KEY_RE.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    const local = new TZDate(y, m - 1, d, 12, 0, 0, tz); // midday avoids any DST-edge ambiguity
    const bounds = dayBounds(new Date(local.getTime()), tz);
    return edge === 'start' ? bounds.start : bounds.end;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** `ref` shifted by whole business days (calendar-day arithmetic in `tz`). */
export function addBusinessDays(ref: Date, days: number, tz: string): Date {
  const d = inZone(ref, tz);
  d.setDate(d.getDate() + days);
  return new Date(d.getTime());
}
