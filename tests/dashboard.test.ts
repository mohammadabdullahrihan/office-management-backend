import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';

async function createTaskAs(token: string, overrides: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/tasks')
    .set(...authHeader(token))
    .send({ title: 'Dashboard task', ...overrides });
}

describe('GET /api/dashboard/overview', () => {
  it('rejects a plain employee', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/dashboard/overview').set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('returns org-wide live-computed stats for an admin', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: emp } = await createUser({ role: 'employee' });
    await createTaskAs(adminToken, { assignedTo: [emp._id.toString()] });
    await createTaskAs(adminToken, { assignedTo: [emp._id.toString()], status: 'done' });

    const res = await request(app).get('/api/dashboard/overview').set(...authHeader(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(
      expect.objectContaining({
        totalEmployees: expect.any(Number),
        activeTasksCount: expect.any(Number),
        taskCompletionRate: expect.any(Number),
      }),
    );
    expect(res.body.data.taskBreakdown).toHaveLength(4);
    expect(res.body.data.attendanceTrend).toHaveLength(7);
  });

  it('scopes a moderator’s stats to their own team only', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: inTeam } = await createUser({ role: 'employee', teamId: team._id.toString() });
    const { user: outside } = await createUser({ role: 'employee' });

    await createTaskAs(adminToken, { assignedTo: [inTeam._id.toString()] });
    await createTaskAs(adminToken, { assignedTo: [outside._id.toString()] });

    const res = await request(app).get('/api/dashboard/overview').set(...authHeader(modToken));
    expect(res.status).toBe(200);
    // Only the in-team task counts toward this moderator's activeTasksCount.
    expect(res.body.data.activeTasksCount).toBe(1);
  });

  it('includes pending attendance-correction and expense-claim counts, scoped to the moderator’s own team', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const { accessToken: inTeamToken } = await createUser({ role: 'employee', teamId: team._id.toString() });
    const { accessToken: outsideToken } = await createUser({ role: 'employee' });

    await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(inTeamToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00', reason: 'In team' });
    await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(outsideToken))
      .send({ date: '2026-03-10', requestedCheckIn: '2026-03-10T09:05:00', reason: 'Outside' });
    await request(app).post('/api/expense-claims').set(...authHeader(inTeamToken)).send({ category: 'other', amount: 50, date: '2026-03-10' });

    const res = await request(app).get('/api/dashboard/overview').set(...authHeader(modToken));
    expect(res.body.data.pendingCorrectionsCount).toBe(1);
    expect(res.body.data.pendingExpenseClaimsCount).toBe(1);
  });
});
