import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';

describe('GET /api/reports/:period — role gating', () => {
  it('rejects a plain employee', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/reports/weekly').set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('allows an admin and returns summary + rows', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/reports/weekly').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.summary).toEqual(
      expect.objectContaining({ tasksCompleted: expect.any(Number), attendanceRate: expect.any(Number) }),
    );
    expect(Array.isArray(res.body.data.rows)).toBe(true);
  });

  it('allows a moderator', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app).get('/api/reports/daily').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});

describe('GET /api/reports/scorecards — role gating', () => {
  it('rejects a plain employee', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/reports/scorecards').set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('allows admin and includes every active employee', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    await createUser({ role: 'employee', name: 'Rifat' });
    await createUser({ role: 'employee', name: 'Mim' });

    const res = await request(app).get('/api/reports/scorecards').set(...authHeader(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });
});

describe('GET /api/reports/scorecards/me — open to every role', () => {
  it('an employee can fetch their own scorecard', async () => {
    const { accessToken, user } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/reports/scorecards/me').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.userId).toBe(user._id.toString());
    expect(res.body.data).toEqual(
      expect.objectContaining({ tasksAssigned: expect.any(Number), completionRate: expect.any(Number) }),
    );
  });

  it('an admin can fetch their own scorecard too', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/reports/scorecards/me').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});

describe('GET /api/reports/scorecards/:userId — Employee Profile drawer', () => {
  it('lets an admin view a specific employee’s scorecard', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: target } = await createUser({ role: 'employee', name: 'Target Employee' });

    const res = await request(app).get(`/api/reports/scorecards/${target._id}`).set(...authHeader(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data.userId).toBe(target._id.toString());
    expect(res.body.data.name).toBe('Target Employee');
  });

  it('rejects a plain employee', async () => {
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const { user: target } = await createUser({ role: 'employee' });
    const res = await request(app).get(`/api/reports/scorecards/${target._id}`).set(...authHeader(empToken));
    expect(res.status).toBe(403);
  });

  it('rejects a moderator viewing someone outside their team', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const { user: outsider } = await createUser({ role: 'employee' });

    const res = await request(app).get(`/api/reports/scorecards/${outsider._id}`).set(...authHeader(modToken));
    expect(res.status).toBe(403);
  });

  it('allows a moderator viewing their own team’s member', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const { user: member } = await createUser({ role: 'employee', teamId: team._id.toString() });

    const res = await request(app).get(`/api/reports/scorecards/${member._id}`).set(...authHeader(modToken));
    expect(res.status).toBe(200);
  });

  it('404s a nonexistent user', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/reports/scorecards/507f1f77bcf86cd799439011').set(...authHeader(accessToken));
    expect(res.status).toBe(404);
  });

  it('does not swallow "/scorecards/me" as a :userId', async () => {
    const { accessToken, user } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/reports/scorecards/me').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.userId).toBe(user._id.toString());
  });
});
