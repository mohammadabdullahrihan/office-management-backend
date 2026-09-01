import request from 'supertest';
import { app, createUser, authHeader } from './helpers';

async function createTaskAs(token: string) {
  return request(app)
    .post('/api/tasks')
    .set(...authHeader(token))
    .send({ title: 'Inspect the boundary wall' });
}

describe('GET /api/activity-logs', () => {
  it('rejects a moderator (admin only)', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app).get('/api/activity-logs').set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('rejects an employee', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/activity-logs').set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('lets an admin browse the full audit trail', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await createTaskAs(accessToken);
    await createTaskAs(accessToken);

    const res = await request(app).get('/api/activity-logs').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(2);
    expect(res.body.pagination).toEqual(
      expect.objectContaining({ page: 1, total: expect.any(Number) }),
    );
  });

  it('filters by action prefix', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await createTaskAs(accessToken); // logs task.create
    await request(app).post('/api/auth/logout').set(...authHeader(accessToken)); // logs auth.logout

    const res = await request(app)
      .get('/api/activity-logs?action=task.')
      .set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.every((entry: { action: string }) => entry.action.startsWith('task.'))).toBe(true);
  });

  it('filters by target', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await createTaskAs(accessToken);
    const taskId = created.body.data.task._id;

    const res = await request(app)
      .get(`/api/activity-logs?target=Task:${taskId}`)
      .set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].target).toBe(`Task:${taskId}`);
  });

  it('includes plain-English label/targetLabel on each row', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await createTaskAs(accessToken);

    const res = await request(app).get('/api/activity-logs').set(...authHeader(accessToken));
    const createEntry = res.body.data.find((e: { action: string }) => e.action === 'task.create');
    expect(createEntry.label).toBe('created a task');
    expect(createEntry.targetLabel).toBe(created.body.data.task.title);
  });
});

describe('GET /api/activity-logs/me', () => {
  it('is open to a plain employee, scoped to only their own actions', async () => {
    const { accessToken: empToken, user: emp } = await createUser({ role: 'employee' });
    const { accessToken: adminToken } = await createUser({ role: 'admin' });

    await createTaskAs(adminToken); // someone else's action, must not leak into `emp`'s list
    await request(app).post('/api/auth/logout').set(...authHeader(empToken)); // logs auth.logout for `emp`

    const res = await request(app).get('/api/activity-logs/me').set(...authHeader(empToken));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.every((entry: { actorId: { _id: string } }) => entry.actorId._id === emp._id.toString())).toBe(true);
  });

  it('ignores an actorId query param — always scoped to the caller, never spoofable', async () => {
    const { accessToken: empAToken, user: empA } = await createUser({ role: 'employee' });
    const { user: empB, accessToken: empBToken } = await createUser({ role: 'employee' });
    await request(app).post('/api/auth/logout').set(...authHeader(empBToken)); // logs an action for empB only

    const res = await request(app)
      .get(`/api/activity-logs/me?actorId=${empB._id}`)
      .set(...authHeader(empAToken));
    expect(res.status).toBe(200);
    // Every returned row is still empA's own — the actorId query param is ignored.
    expect(res.body.data.every((entry: { actorId: { _id: string } }) => entry.actorId._id === empA._id.toString())).toBe(true);
  });
});
