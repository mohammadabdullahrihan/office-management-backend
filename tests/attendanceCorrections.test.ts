import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';
import { Attendance } from '../src/models/Attendance';
import { Notification } from '../src/models/Notification';

describe('POST /api/attendance-corrections', () => {
  it('any authenticated user can request a correction for themselves', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(accessToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00', reason: 'Forgot to check in' });
    expect(res.status).toBe(201);
    expect(res.body.data.correctionRequest.status).toBe('pending');
  });

  it('rejects a request with neither requestedCheckIn nor requestedCheckOut', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(accessToken))
      .send({ date: '2026-03-10', reason: 'No times given' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/attendance-corrections — role scoping', () => {
  it('an employee only sees their own requests', async () => {
    const { accessToken: empAToken } = await createUser({ role: 'employee' });
    const { accessToken: empBToken } = await createUser({ role: 'employee' });
    await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empAToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00', reason: 'Reason A' });
    await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empBToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00', reason: 'Reason B' });

    const res = await request(app).get('/api/attendance-corrections').set(...authHeader(empAToken));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].reason).toBe('Reason A');
  });
});

describe('PATCH /api/attendance-corrections/:id', () => {
  it('approving creates a new Attendance record when none exists yet, and notifies the employee', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00', reason: 'Forgot to check in' });

    const res = await request(app)
      .patch(`/api/attendance-corrections/${created.body.data.correctionRequest._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(200);
    expect(res.body.data.correctionRequest.status).toBe('approved');

    const attendance = await Attendance.findOne({ userId: employee._id });
    expect(attendance).not.toBeNull();
    expect(attendance?.status).toBe('present');

    const notifs = await Notification.find({ userId: employee._id, type: 'attendance_correction_status' });
    expect(notifs).toHaveLength(1);
  });

  it('approving updates an existing Attendance record instead of creating a duplicate', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    await Attendance.create({
      userId: employee._id,
      type: 'office',
      checkIn: new Date('2026-03-10T09:45:00'),
      status: 'late',
    });

    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:00:00', reason: 'Was actually on time' });

    await request(app)
      .patch(`/api/attendance-corrections/${created.body.data.correctionRequest._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });

    const records = await Attendance.find({ userId: employee._id });
    expect(records).toHaveLength(1);
    expect(records[0].status).toBe('present');
    expect(records[0].checkIn.toISOString()).toBe(new Date('2026-03-10T09:00:00').toISOString());
  });

  it('finds the existing record by the Dhaka business day, not the host zone day', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    // 2026-03-09T19:00Z = 2026-03-10 01:00 in Asia/Dhaka: it belongs to the 10th there.
    await Attendance.create({
      userId: employee._id,
      type: 'office',
      checkIn: new Date('2026-03-09T19:00:00Z'),
      status: 'present',
    });

    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckOut: '2026-03-10T10:00:00Z', reason: 'Forgot to check out' });
    const res = await request(app)
      .patch(`/api/attendance-corrections/${created.body.data.correctionRequest._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });

    expect(res.status).toBe(200);
    const records = await Attendance.find({ userId: employee._id });
    expect(records).toHaveLength(1);
    expect(records[0].checkOut?.toISOString()).toBe('2026-03-10T10:00:00.000Z');
  });

  it('rejects approval when there is no existing record and no requestedCheckIn', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckOut: '2026-03-10T18:05:00', reason: 'Forgot to check out' });

    const res = await request(app)
      .patch(`/api/attendance-corrections/${created.body.data.correctionRequest._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(400);
  });

  it('a plain employee cannot review attendance corrections', async () => {
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00', reason: 'Forgot' });

    const res = await request(app)
      .patch(`/api/attendance-corrections/${created.body.data.correctionRequest._id}`)
      .set(...authHeader(empToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(403);
  });

  it('a moderator cannot review a request from outside their team', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const { accessToken: outsideToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(outsideToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00', reason: 'Forgot' });

    const res = await request(app)
      .patch(`/api/attendance-corrections/${created.body.data.correctionRequest._id}`)
      .set(...authHeader(modToken))
      .send({ status: 'rejected' });
    expect(res.status).toBe(403);
  });

  it('an approved correction cannot be reviewed again (409), so it is applied to the attendance row only once', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00+06:00', reason: 'Forgot' });
    const id = created.body.data.correctionRequest._id;

    const first = await request(app).patch(`/api/attendance-corrections/${id}`).set(...authHeader(adminToken)).send({ status: 'approved' });
    expect(first.status).toBe(200);
    const before = await Attendance.findOne({ userId: employee._id });

    for (const status of ['approved', 'rejected']) {
      const again = await request(app).patch(`/api/attendance-corrections/${id}`).set(...authHeader(adminToken)).send({ status });
      expect(again.status).toBe(409);
    }

    expect(await Attendance.countDocuments({ userId: employee._id })).toBe(1);
    const after = await Attendance.findOne({ userId: employee._id });
    expect(String(after!.updatedAt)).toBe(String(before!.updatedAt));
    expect(await Notification.countDocuments({ userId: employee._id, type: 'attendance_correction_status' })).toBe(1);
  });

  it('a rejected correction cannot be turned into an approval later (409) and writes no attendance', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00+06:00', reason: 'Forgot' });
    const id = created.body.data.correctionRequest._id;

    await request(app).patch(`/api/attendance-corrections/${id}`).set(...authHeader(adminToken)).send({ status: 'rejected' });
    const res = await request(app).patch(`/api/attendance-corrections/${id}`).set(...authHeader(adminToken)).send({ status: 'approved' });
    expect(res.status).toBe(409);
    expect(await Attendance.countDocuments({ userId: employee._id })).toBe(0);
  });

  it('an admin cannot approve their own correction (403) and no attendance is written', async () => {
    const { user: admin, accessToken: adminToken } = await createUser({ role: 'admin' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(adminToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00+06:00', reason: 'Forgot' });

    const res = await request(app)
      .patch(`/api/attendance-corrections/${created.body.data.correctionRequest._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(403);
    expect(await Attendance.countDocuments({ userId: admin._id })).toBe(0);
  });

  it('a moderator cannot approve their own correction (403) even though it is in their team', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(modToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00+06:00', reason: 'Forgot' });

    const res = await request(app)
      .patch(`/api/attendance-corrections/${created.body.data.correctionRequest._id}`)
      .set(...authHeader(modToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(403);
  });

  it('two simultaneous approvals: exactly one wins and the attendance row is written once', async () => {
    const { accessToken: adminA } = await createUser({ role: 'admin' });
    const { accessToken: adminB } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00+06:00', reason: 'Forgot' });
    const id = created.body.data.correctionRequest._id;

    const [a, b] = await Promise.all([
      request(app).patch(`/api/attendance-corrections/${id}`).set(...authHeader(adminA)).send({ status: 'approved' }),
      request(app).patch(`/api/attendance-corrections/${id}`).set(...authHeader(adminB)).send({ status: 'approved' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await Attendance.countDocuments({ userId: employee._id })).toBe(1);
    expect(await Notification.countDocuments({ userId: employee._id, type: 'attendance_correction_status' })).toBe(1);
  });

  it('a failed approval (no record, no check-in) leaves the request pending so it can still be rejected', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: '2026-03-10', requestedCheckOut: '2026-03-10T18:00:00+06:00', reason: 'Forgot' });
    const id = created.body.data.correctionRequest._id;

    const bad = await request(app).patch(`/api/attendance-corrections/${id}`).set(...authHeader(adminToken)).send({ status: 'approved' });
    expect(bad.status).toBe(400);
    const reject = await request(app).patch(`/api/attendance-corrections/${id}`).set(...authHeader(adminToken)).send({ status: 'rejected' });
    expect(reject.status).toBe(200);
  });
});
