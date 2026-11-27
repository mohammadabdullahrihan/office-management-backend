import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { Settings } from '../src/models/Settings';
import { Attendance } from '../src/models/Attendance';
import { Task } from '../src/models/Task';
import { TaskComment } from '../src/models/TaskComment';
import { Visit } from '../src/models/Visit';
import { LeaveRequest } from '../src/models/LeaveRequest';
import { Notification } from '../src/models/Notification';
import { PushSubscription } from '../src/models/PushSubscription';
import { runAllReminderChecks } from '../src/services/reminders';
import { signAccessToken } from '../src/utils/jwt';
import { IUser } from '../src/models/User';

/** Access token signed at the (possibly frozen) current time, so it isn't expired relative to the fake clock. */
const tokenAt = (user: IUser) => signAccessToken({ sub: user._id.toString(), role: user.role, teamId: null });

/**
 * Data-integrity and business-calendar edge cases. The whole file runs with
 * the process in UTC — exactly what a Vercel deploy looks like — to prove
 * day boundaries follow Asia/Dhaka (UTC+6), not the host clock.
 */
const originalTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'UTC';
});
afterAll(() => {
  process.env.TZ = originalTz;
});

/** Fakes only `Date` — Mongo driver timers must keep running for real. */
function freezeTime(iso: string) {
  jest.useFakeTimers({
    now: new Date(iso),
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
      'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval',
      'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  });
}
afterEach(() => {
  jest.useRealTimers();
});

async function dhakaSettings(extra: Record<string, unknown> = {}) {
  await Settings.create({
    officeLocation: { lat: 23.78, lng: 90.27 },
    geofenceRadiusMeters: 150,
    workingHours: { start: '09:00', end: '18:00' },
    timezone: 'Asia/Dhaka',
    ...extra,
  });
}

function checkIn(token: string, type: 'field' | 'office' = 'field') {
  return request(app).post('/api/attendance/check-in').set(...authHeader(token)).send({ type });
}

describe('late / present follows Dhaka working hours on a UTC host (P1-4, P4-2)', () => {
  it('09:01 Dhaka (03:01 UTC) is late', async () => {
    await dhakaSettings();
    const { user } = await createUser();
    freezeTime('2026-11-05T03:01:00Z');
    const res = await checkIn(tokenAt(user));
    expect(res.status).toBe(201);
    expect(res.body.data.attendance.status).toBe('late');
  });

  it('08:59 Dhaka (02:59 UTC) is present — the old host-local logic called this on time until 15:00 Dhaka', async () => {
    await dhakaSettings();
    const { user } = await createUser();
    freezeTime('2026-11-05T02:59:00Z');
    const res = await checkIn(tokenAt(user));
    expect(res.body.data.attendance.status).toBe('present');
  });

  it('checking out at 17:00 Dhaka is early; 18:30 Dhaka is not', async () => {
    await dhakaSettings();
    const early = await createUser();
    const onTime = await createUser();
    freezeTime('2026-11-05T03:00:00Z');
    await checkIn(tokenAt(early.user));
    await checkIn(tokenAt(onTime.user));

    jest.setSystemTime(new Date('2026-11-05T11:00:00Z')); // 17:00 Dhaka
    const a = await request(app).post('/api/attendance/check-out').set(...authHeader(tokenAt(early.user))).send({});
    expect(a.body.data.attendance.status).toBe('early_checkout');

    jest.setSystemTime(new Date('2026-11-05T12:30:00Z')); // 18:30 Dhaka
    const b = await request(app).post('/api/attendance/check-out').set(...authHeader(tokenAt(onTime.user))).send({});
    expect(b.body.data.attendance.status).not.toBe('early_checkout');
  });

  it('an attendance range `to=YYYY-MM-DD` includes that whole Dhaka day', async () => {
    await dhakaSettings();
    const { user, accessToken } = await createUser();
    await Attendance.create({ userId: user._id, type: 'field', checkIn: new Date('2026-11-30T10:00:00Z'), isOpen: false });
    const res = await request(app).get('/api/attendance?from=2026-11-01&to=2026-11-30').set(...authHeader(accessToken));
    expect(res.body.data).toHaveLength(1);
  });
});

describe('one open check-in per user (P1-5, P4-3)', () => {
  it('five simultaneous check-ins produce exactly one record', async () => {
    await dhakaSettings();
    const { user, accessToken } = await createUser();
    await Attendance.syncIndexes();
    const results = await Promise.all(Array.from({ length: 5 }, () => checkIn(accessToken)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await Attendance.countDocuments({ userId: user._id })).toBe(1);
  });

  it('records created already checked-out (seed/import) are not "open", so many can exist per user', async () => {
    const { user } = await createUser();
    await Attendance.syncIndexes();
    const day = 24 * 3600 * 1000;
    await Attendance.insertMany(
      [1, 2, 3].map((n) => ({
        userId: user._id,
        type: 'office',
        checkIn: new Date(Date.now() - n * day),
        checkOut: new Date(Date.now() - n * day + 8 * 3600 * 1000),
      }))
    );
    expect(await Attendance.countDocuments({ userId: user._id, isOpen: false })).toBe(3);
    // …and one genuinely open record is still allowed alongside them.
    await Attendance.create({ userId: user._id, type: 'field', checkIn: new Date() });
    expect(await Attendance.countDocuments({ userId: user._id, isOpen: true })).toBe(1);
  });

  it('a check-in left open yesterday does not block today', async () => {
    await dhakaSettings();
    const { user, accessToken } = await createUser();
    await Attendance.syncIndexes();
    await Attendance.create({ userId: user._id, type: 'field', checkIn: new Date(Date.now() - 26 * 3600 * 1000), isOpen: true });
    const res = await checkIn(accessToken);
    expect(res.status).toBe(201);
    expect(await Attendance.countDocuments({ userId: user._id, isOpen: true })).toBe(1);
  });
});

describe('missed check-in reminders (P1-4, P4-6)', () => {
  async function scenario() {
    const admin = await createUser({ role: 'admin', name: 'Boss' });
    const present = await createUser({ name: 'Present Person' });
    const absent = await createUser({ name: 'Absent Person' });
    const onLeave = await createUser({ name: 'Leave Person' });
    await LeaveRequest.create({
      userId: onLeave.user._id,
      startDate: new Date('2026-11-04'),
      endDate: new Date('2026-11-05'),
      reason: 'Family',
      status: 'approved',
    });
    await Attendance.create({ userId: present.user._id, type: 'office', checkIn: new Date('2026-11-05T02:55:00Z'), isOpen: true });
    return { admin };
  }
  const missedBodies = async (adminId: unknown) =>
    (await Notification.find({ userId: adminId, title: 'Missed check-in' }).lean()).map((n) => n.body);

  it('notifies only for the absent employee (not the one on approved leave), exactly once', async () => {
    await dhakaSettings();
    const { admin } = await scenario();
    freezeTime('2026-11-05T04:00:00Z'); // Thursday 10:00 Dhaka, past the 09:30 cutoff

    await runAllReminderChecks();
    await runAllReminderChecks();

    expect(await missedBodies(admin.user._id)).toEqual(["Absent Person hasn't checked in yet today."]);
  });

  it('does nothing before the cutoff (09:20 Dhaka)', async () => {
    await dhakaSettings();
    const { admin } = await scenario();
    freezeTime('2026-11-05T03:20:00Z');
    await runAllReminderChecks();
    expect(await missedBodies(admin.user._id)).toEqual([]);
  });

  it('does nothing on a Dhaka weekend day (Friday)', async () => {
    await dhakaSettings();
    const { admin } = await scenario();
    freezeTime('2026-11-06T04:00:00Z'); // Fri 10:00 Dhaka (past the cutoff, but a weekend)
    await runAllReminderChecks();
    expect(await missedBodies(admin.user._id)).toEqual([]);
  });

  it('does nothing on a configured holiday', async () => {
    await dhakaSettings({ holidays: ['2026-11-05'] });
    const { admin } = await scenario();
    freezeTime('2026-11-05T04:00:00Z');
    await runAllReminderChecks();
    expect(await missedBodies(admin.user._id)).toEqual([]);
  });
});

describe('deleting users and tasks keeps references intact (P1-3, P4-7)', () => {
  it('refuses to delete a user with work history (409) — deactivate instead', async () => {
    const admin = await createUser({ role: 'admin' });
    const worker = await createUser();
    await Attendance.create({ userId: worker.user._id, type: 'field', checkIn: new Date(), isOpen: false });
    const res = await request(app).delete(`/api/users/${worker.user._id}`).set(...authHeader(admin.accessToken));
    expect(res.status).toBe(409);
  });

  it('deletes a user with no history and cleans up their device data', async () => {
    const admin = await createUser({ role: 'admin' });
    const blank = await createUser();
    await PushSubscription.create({ userId: blank.user._id, endpoint: 'https://push.test/1', keys: { p256dh: 'a', auth: 'b' } });
    await Notification.create({ userId: blank.user._id, title: 't', body: 'b' });
    const res = await request(app).delete(`/api/users/${blank.user._id}`).set(...authHeader(admin.accessToken));
    expect(res.status).toBe(200);
    expect(await PushSubscription.countDocuments({ userId: blank.user._id })).toBe(0);
    expect(await Notification.countDocuments({ userId: blank.user._id })).toBe(0);
  });

  it('an admin cannot delete themselves', async () => {
    const admin = await createUser({ role: 'admin' });
    const res = await request(app).delete(`/api/users/${admin.user._id}`).set(...authHeader(admin.accessToken));
    expect(res.status).toBe(400);
  });

  it('deleting a task removes its comments and visits', async () => {
    const admin = await createUser({ role: 'admin' });
    const task = await Task.create({ title: 'Gone', createdBy: admin.user._id });
    await TaskComment.create({ taskId: task._id, userId: admin.user._id, text: 'x' });
    await Visit.create({ taskId: task._id, userId: admin.user._id, lat: 1, lng: 1 });
    const res = await request(app).delete(`/api/tasks/${task._id}`).set(...authHeader(admin.accessToken));
    expect(res.status).toBe(200);
    expect(await TaskComment.countDocuments({ taskId: task._id })).toBe(0);
    expect(await Visit.countDocuments({ taskId: task._id })).toBe(0);
  });
});

describe('leave rules (P2-8)', () => {
  const create = (token: string, startDate: string, endDate: string) =>
    request(app).post('/api/leave-requests').set(...authHeader(token)).send({ startDate, endDate, reason: 'Trip' });

  it('rejects overlapping requests but allows adjacent ones', async () => {
    const emp = await createUser();
    expect((await create(emp.accessToken, '2026-12-01', '2026-12-05')).status).toBe(201);
    expect((await create(emp.accessToken, '2026-12-05', '2026-12-07')).status).toBe(409);
    expect((await create(emp.accessToken, '2026-12-06', '2026-12-07')).status).toBe(201);
  });

  it('a request can only be reviewed once, and never by its own author', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser();
    const lr = await create(emp.accessToken, '2026-12-10', '2026-12-11');
    const id = lr.body.data.leaveRequest._id;
    const review = (status: string) =>
      request(app).patch(`/api/leave-requests/${id}`).set(...authHeader(admin.accessToken)).send({ status });

    expect((await review('approved')).status).toBe(200);
    expect((await review('rejected')).status).toBe(409);

    const own = await create(admin.accessToken, '2026-12-20', '2026-12-21');
    const self = await request(app)
      .patch(`/api/leave-requests/${own.body.data.leaveRequest._id}`)
      .set(...authHeader(admin.accessToken))
      .send({ status: 'approved' });
    expect(self.status).toBe(403);
  });

  it('the requester can cancel a pending request, but not a reviewed one or someone else’s', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser();
    const other = await createUser();
    const pending = await create(emp.accessToken, '2027-01-01', '2027-01-02');
    const reviewed = await create(emp.accessToken, '2027-02-01', '2027-02-02');
    await request(app)
      .patch(`/api/leave-requests/${reviewed.body.data.leaveRequest._id}`)
      .set(...authHeader(admin.accessToken))
      .send({ status: 'rejected' });

    const cancel = (token: string, id: string) => request(app).delete(`/api/leave-requests/${id}`).set(...authHeader(token));
    expect((await cancel(other.accessToken, pending.body.data.leaveRequest._id)).status).toBe(403);
    expect((await cancel(emp.accessToken, reviewed.body.data.leaveRequest._id)).status).toBe(409);
    expect((await cancel(emp.accessToken, pending.body.data.leaveRequest._id)).status).toBe(200);
    expect(await LeaveRequest.countDocuments({ userId: emp.user._id })).toBe(1);
  });
});
