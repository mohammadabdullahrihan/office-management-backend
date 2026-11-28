import { distanceMeters } from '../src/utils/geo';
import { generateTempPassword } from '../src/utils/password';
import { signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken } from '../src/utils/jwt';
import {
  businessDateKey,
  dayBounds,
  isWeekend,
  parseRangeParam,
  wallClockOnDate,
} from '../src/utils/businessTime';
import { describeAction, describeTarget } from '../src/utils/activityLabels';
import { advanceRecurrence } from '../src/utils/recurrence';

describe('utils/geo — distanceMeters', () => {
  it('returns ~0 for identical points', () => {
    const p = { lat: 23.7808, lng: 90.2792 };
    expect(distanceMeters(p, p)).toBeCloseTo(0, 3);
  });

  it('matches a known real-world distance within a reasonable tolerance', () => {
    // Dhaka office (Settings default) to Gulshan-2, ~5-6km apart.
    const office = { lat: 23.7808, lng: 90.2792 };
    const gulshan2 = { lat: 23.7925, lng: 90.4078 };
    const distance = distanceMeters(office, gulshan2);
    expect(distance).toBeGreaterThan(12000);
    expect(distance).toBeLessThan(14000);
  });

  it('is symmetric', () => {
    const a = { lat: 23.81, lng: 90.41 };
    const b = { lat: 23.75, lng: 90.39 };
    expect(distanceMeters(a, b)).toBeCloseTo(distanceMeters(b, a), 6);
  });
});

describe('utils/password — generateTempPassword', () => {
  it('generates a 12-character password by default', () => {
    expect(generateTempPassword()).toHaveLength(12);
  });

  it('respects a custom length', () => {
    expect(generateTempPassword(20)).toHaveLength(20);
  });

  it('never includes visually-ambiguous characters (0/O/1/l/I)', () => {
    const password = generateTempPassword(500);
    expect(password).not.toMatch(/[0OlI1]/);
  });

  it('is not deterministic across calls', () => {
    expect(generateTempPassword()).not.toBe(generateTempPassword());
  });
});

describe('utils/jwt', () => {
  it('round-trips an access token payload', () => {
    const token = signAccessToken({ sub: 'user-1', role: 'admin', teamId: null });
    const payload = verifyAccessToken(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.role).toBe('admin');
  });

  it('round-trips a refresh token payload', () => {
    const token = signRefreshToken({ sub: 'user-2' });
    expect(verifyRefreshToken(token).sub).toBe('user-2');
  });

  it('rejects an access token verified as a refresh token (different secrets)', () => {
    const token = signAccessToken({ sub: 'user-3', role: 'employee', teamId: null });
    expect(() => verifyRefreshToken(token)).toThrow();
  });
});

describe('utils/businessTime — Asia/Dhaka (UTC+6) regardless of host TZ', () => {
  const TZ = 'Asia/Dhaka';

  it('wallClockOnDate applies HH:mm in the business zone', () => {
    // 10:00 UTC on 15 Mar = 16:00 Dhaka, same calendar day there.
    const result = wallClockOnDate(new Date('2026-03-15T10:00:00Z'), '09:30', TZ);
    expect(result.toISOString()).toBe('2026-03-15T03:30:00.000Z');
  });

  it('wallClockOnDate adds a grace period', () => {
    expect(wallClockOnDate(new Date('2026-03-15T10:00:00Z'), '09:00', TZ, 30).toISOString()).toBe('2026-03-15T03:30:00.000Z');
  });

  it('dayBounds follows the Dhaka day, not the UTC day', () => {
    // 20:30 UTC on the 5th is already 02:30 on the 6th in Dhaka.
    const { start, end } = dayBounds(new Date('2026-11-05T20:30:00Z'), TZ);
    expect(start.toISOString()).toBe('2026-11-05T18:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-06T17:59:59.999Z');
  });

  it('businessDateKey uses the Dhaka calendar date', () => {
    expect(businessDateKey(new Date('2026-11-05T20:30:00Z'), TZ)).toBe('2026-11-06');
    expect(businessDateKey(new Date('2026-11-05T17:59:00Z'), TZ)).toBe('2026-11-05');
  });

  it('isWeekend is Friday + Saturday in Dhaka', () => {
    expect(isWeekend(new Date('2026-11-05T20:30:00Z'), TZ)).toBe(true); // Fri 02:30 Dhaka (still Thu in UTC)
    expect(isWeekend(new Date('2026-11-05T12:00:00Z'), TZ)).toBe(false); // Thu
    expect(isWeekend(new Date('2026-11-07T12:00:00Z'), TZ)).toBe(true); // Sat
    expect(isWeekend(new Date('2026-11-08T12:00:00Z'), TZ)).toBe(false); // Sun
  });

  it('parseRangeParam treats YYYY-MM-DD as a whole inclusive business day', () => {
    expect(parseRangeParam('2026-11-30', TZ, 'start')!.toISOString()).toBe('2026-11-29T18:00:00.000Z');
    expect(parseRangeParam('2026-11-30', TZ, 'end')!.toISOString()).toBe('2026-11-30T17:59:59.999Z');
    expect(parseRangeParam('not-a-date', TZ, 'start')).toBeNull();
  });
});

describe('utils/activityLabels', () => {
  it('has a friendly label for every new resource action introduced alongside Property/TaskTemplate/AttendanceCorrectionRequest/ExpenseClaim/recurring tasks', () => {
    expect(describeAction('property.create')).toBe('added a property');
    expect(describeAction('tasktemplate.create')).toBe('created a task template');
    expect(describeAction('attendance.correction_request')).toBe('requested an attendance correction');
    expect(describeAction('expense.claim')).toBe('submitted an expense claim');
    expect(describeAction('task.recurring.generate')).toBe('generated a recurring task instance');
  });

  it('resolves the ambiguous review actions from meta.status, like leave.review', () => {
    expect(describeAction('attendance.correction_review', { status: 'approved' })).toBe('approved an attendance correction');
    expect(describeAction('attendance.correction_review', { status: 'rejected' })).toBe('rejected an attendance correction');
    expect(describeAction('expense.review', { status: 'approved' })).toBe('approved an expense claim');
    expect(describeAction('expense.review', { status: 'rejected' })).toBe('rejected an expense claim');
  });

  it('falls back to a generic noun for the new target entity types when no title/name was recorded', () => {
    expect(describeTarget('Property:507f1f77bcf86cd799439011')).toBe('a property');
    expect(describeTarget('TaskTemplate:507f1f77bcf86cd799439011')).toBe('a task template');
    expect(describeTarget('AttendanceCorrectionRequest:507f1f77bcf86cd799439011')).toBe('an attendance correction request');
    expect(describeTarget('ExpenseClaim:507f1f77bcf86cd799439011')).toBe('an expense claim');
  });
});

describe('utils/recurrence — counted in the business timezone, not the host zone', () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it('daily advance is exactly +24h in Asia/Dhaka even when the host zone changes DST that day', () => {
    process.env.TZ = 'America/Los_Angeles'; // DST starts 2026-03-08 here
    const next = advanceRecurrence(new Date('2026-03-07T12:00:00Z'), 'daily', 1, 'Asia/Dhaka');
    expect(next.toISOString()).toBe('2026-03-08T12:00:00.000Z');
  });

  it('weekly advance keeps the Dhaka wall-clock time', () => {
    process.env.TZ = 'UTC';
    const next = advanceRecurrence(new Date('2026-03-07T20:00:00Z'), 'weekly', 2, 'Asia/Dhaka');
    expect(next.toISOString()).toBe('2026-03-21T20:00:00.000Z');
  });

  it('monthly advance uses the Dhaka calendar date (01:00 on 1 Feb in Dhaka is still 31 Jan in UTC)', () => {
    process.env.TZ = 'UTC';
    // 2026-01-31T19:00Z = 2026-02-01 01:00 in Dhaka -> +1 month = 2026-03-01 01:00 Dhaka.
    const next = advanceRecurrence(new Date('2026-01-31T19:00:00Z'), 'monthly', 1, 'Asia/Dhaka');
    expect(next.toISOString()).toBe('2026-02-28T19:00:00.000Z');
  });
});
