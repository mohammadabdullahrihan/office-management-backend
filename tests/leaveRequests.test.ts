import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';
import { Notification } from '../src/models/Notification';

describe('POST /api/leave-requests', () => {
  it('any authenticated user can request leave for themselves', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(accessToken))
      .send({ startDate: '2026-03-10', endDate: '2026-03-12', reason: 'Family event' });
    expect(res.status).toBe(201);
    expect(res.body.data.leaveRequest.status).toBe('pending');
  });

  it('rejects an endDate before startDate', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(accessToken))
      .send({ startDate: '2026-03-12', endDate: '2026-03-10', reason: 'Bad range' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/leave-requests — role scoping', () => {
  it('an employee only sees their own requests', async () => {
    const { accessToken: empAToken } = await createUser({ role: 'employee' });
    const { accessToken: empBToken } = await createUser({ role: 'employee' });
    await request(app).post('/api/leave-requests').set(...authHeader(empAToken)).send({ startDate: '2026-04-01', endDate: '2026-04-02', reason: 'Reason A' });
    await request(app).post('/api/leave-requests').set(...authHeader(empBToken)).send({ startDate: '2026-04-03', endDate: '2026-04-04', reason: 'Reason B' });

    const res = await request(app).get('/api/leave-requests').set(...authHeader(empAToken));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].reason).toBe('Reason A');
  });

  it('a moderator only sees their own team’s requests', async () => {
    // Scoping reads the moderator's *own* `teamId` field (set below), not
    // the Team document's `moderatorId` — see the fix note in the next test.
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const { accessToken: inTeamToken } = await createUser({ role: 'employee', teamId: team._id.toString() });
    const { accessToken: outsideToken } = await createUser({ role: 'employee' });

    await request(app).post('/api/leave-requests').set(...authHeader(inTeamToken)).send({ startDate: '2026-04-01', endDate: '2026-04-02', reason: 'In team' });
    await request(app).post('/api/leave-requests').set(...authHeader(outsideToken)).send({ startDate: '2026-04-01', endDate: '2026-04-02', reason: 'Outside' });

    const res = await request(app).get('/api/leave-requests').set(...authHeader(modToken));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].reason).toBe('In team');
  });
});

describe('PATCH /api/leave-requests/:id', () => {
  it('admin can approve a leave request and the employee gets notified', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(empToken))
      .send({ startDate: '2026-05-01', endDate: '2026-05-02', reason: 'Trip' });

    const res = await request(app)
      .patch(`/api/leave-requests/${created.body.data.leaveRequest._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(200);
    expect(res.body.data.leaveRequest.status).toBe('approved');

    const notifs = await Notification.find({ userId: employee._id, type: 'leave_status' });
    expect(notifs).toHaveLength(1);
  });

  it('a plain employee cannot review leave requests', async () => {
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(empToken))
      .send({ startDate: '2026-05-01', endDate: '2026-05-02', reason: 'Trip' });

    const res = await request(app)
      .patch(`/api/leave-requests/${created.body.data.leaveRequest._id}`)
      .set(...authHeader(empToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(403);
  });

  it('a moderator cannot review a request from outside their team', async () => {
    // A moderator's own `teamId` field (not "which team do they lead") is
    // what listLeaveRequests/reviewLeaveRequest scope by — give them a real
    // one so it's provably different from the outside employee's `null`,
    // rather than both comparing equal as "null" and passing by accident.
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const { accessToken: outsideToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(outsideToken))
      .send({ startDate: '2026-05-01', endDate: '2026-05-02', reason: 'Trip' });

    const res = await request(app)
      .patch(`/api/leave-requests/${created.body.data.leaveRequest._id}`)
      .set(...authHeader(modToken))
      .send({ status: 'rejected' });
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/leave-requests/:id — simultaneous reviews', () => {
  it('exactly one of two parallel reviews wins, the other gets 409, one notification', async () => {
    const { accessToken: adminA } = await createUser({ role: 'admin' });
    const { accessToken: adminB } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(empToken))
      .send({ startDate: '2026-03-10', endDate: '2026-03-12', reason: 'Family event' });
    const id = created.body.data.leaveRequest._id;

    const [a, b] = await Promise.all([
      request(app).patch(`/api/leave-requests/${id}`).set(...authHeader(adminA)).send({ status: 'approved' }),
      request(app).patch(`/api/leave-requests/${id}`).set(...authHeader(adminB)).send({ status: 'rejected' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await Notification.countDocuments({ userId: employee._id, type: 'leave_status' })).toBe(1);
  });
});

describe('GET /api/leave-requests/balance/:target', () => {
  it('defaults new leave requests to type "casual" and reduces the balance once approved', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(empToken))
      // Mon 2026-06-01 .. Wed 2026-06-03 = 3 business days, no weekend in range.
      .send({ startDate: '2026-06-01', endDate: '2026-06-03', reason: 'Trip' });
    expect(created.body.data.leaveRequest.type).toBe('casual');

    await request(app)
      .patch(`/api/leave-requests/${created.body.data.leaveRequest._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });

    const res = await request(app).get('/api/leave-requests/balance/me').set(...authHeader(empToken));
    expect(res.status).toBe(200);
    const casual = res.body.data.balance.find((b: { type: string }) => b.type === 'casual');
    expect(casual.allocated).toBe(10);
    expect(casual.used).toBe(3);
    expect(casual.remaining).toBe(7);
  });

  it('counts days in the business timezone: 02:00 on a Dhaka Friday is a weekend day even though it is still Thursday in UTC', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(empToken))
      // 2026-03-05T20:00Z = Fri 2026-03-06 02:00 in Asia/Dhaka (Fri + Sat are the weekend).
      .send({ startDate: '2026-03-05T20:00:00Z', endDate: '2026-03-05T20:00:00Z', reason: 'Long weekend' });
    expect(created.status).toBe(201);
    await request(app)
      .patch(`/api/leave-requests/${created.body.data.leaveRequest._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });

    const res = await request(app).get('/api/leave-requests/balance/me').set(...authHeader(empToken));
    const casual = res.body.data.balance.find((b: { type: string }) => b.type === 'casual');
    expect(casual.used).toBe(0);
  });

  it('a pending (not yet approved) request does not count against the balance', async () => {
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(empToken))
      .send({ startDate: '2026-06-01', endDate: '2026-06-03', reason: 'Trip', type: 'sick' });

    const res = await request(app).get('/api/leave-requests/balance/me').set(...authHeader(empToken));
    const sick = res.body.data.balance.find((b: { type: string }) => b.type === 'sick');
    expect(sick.used).toBe(0);
    expect(sick.remaining).toBe(10);
  });

  it('a plain employee cannot view another employee’s balance', async () => {
    const { accessToken: empAToken } = await createUser({ role: 'employee' });
    const { user: empB } = await createUser({ role: 'employee' });

    const res = await request(app)
      .get(`/api/leave-requests/balance/${empB._id}`)
      .set(...authHeader(empAToken));
    expect(res.status).toBe(403);
  });

  it('admin can view any employee’s balance', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee } = await createUser({ role: 'employee' });

    const res = await request(app)
      .get(`/api/leave-requests/balance/${employee._id}`)
      .set(...authHeader(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data.balance).toHaveLength(3);
  });
});
