import { distanceMeters } from '../src/utils/geo';
import { generateTempPassword } from '../src/utils/password';
import { signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken } from '../src/utils/jwt';
import { timeOnDate } from '../src/utils/workingHours';
import { describeAction, describeTarget } from '../src/utils/activityLabels';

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

describe('utils/workingHours — timeOnDate', () => {
  it('applies HH:MM onto the reference date, same calendar day', () => {
    const reference = new Date('2026-03-15T10:00:00');
    const result = timeOnDate(reference, '09:30');
    expect(result.getFullYear()).toBe(2026);
    expect(result.getMonth()).toBe(2);
    expect(result.getDate()).toBe(15);
    expect(result.getHours()).toBe(9);
    expect(result.getMinutes()).toBe(30);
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
