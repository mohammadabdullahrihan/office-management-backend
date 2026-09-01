import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';

describe('POST /api/teams', () => {
  it('admin can create a team', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/teams')
      .set(...authHeader(accessToken))
      .send({ name: 'Site Survey Team' });
    expect(res.status).toBe(201);
    expect(res.body.data.team.name).toBe('Site Survey Team');
  });

  it('moderator cannot create a team', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app)
      .post('/api/teams')
      .set(...authHeader(accessToken))
      .send({ name: 'Not Allowed' });
    expect(res.status).toBe(403);
  });

  it('rejects a duplicate team name', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await request(app).post('/api/teams').set(...authHeader(accessToken)).send({ name: 'Dhaka Field Team' });
    const res = await request(app)
      .post('/api/teams')
      .set(...authHeader(accessToken))
      .send({ name: 'Dhaka Field Team' });
    expect(res.status).toBe(409);
  });
});

describe('GET /api/teams — role scoping', () => {
  it('a moderator only sees their own team', async () => {
    // listTeams scopes by the moderator's *own* `teamId` field (`filter._id
    // = req.user.teamId`), not by which Team document names them as
    // `moderatorId` — set it directly via createUser rather than relying on
    // the Team's moderatorId field, which listTeams never actually reads.
    const teamA = await createTeam('000000000000000000000000', 'Team A');
    await createTeam('000000000000000000000000', 'Team B');
    const { accessToken: modAToken } = await createUser({ role: 'moderator', teamId: teamA._id.toString() });

    const res = await request(app).get('/api/teams').set(...authHeader(modAToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]._id).toBe(teamA._id.toString());
  });

  it('includes a memberCount per team', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const team = await request(app).post('/api/teams').set(...authHeader(adminToken)).send({ name: 'Counted Team' });
    await createUser({ role: 'employee', teamId: team.body.data.team._id });
    await createUser({ role: 'employee', teamId: team.body.data.team._id });

    const res = await request(app).get('/api/teams').set(...authHeader(adminToken));
    const found = res.body.data.find((t: { _id: string }) => t._id === team.body.data.team._id);
    expect(found.memberCount).toBe(2);
  });
});

describe('GET /api/teams/:id', () => {
  it('includes task-completion stats alongside the roster info', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const created = await request(app).post('/api/teams').set(...authHeader(adminToken)).send({ name: 'Stats Team' });
    const teamId = created.body.data.team._id;
    const { user: emp } = await createUser({ role: 'employee', teamId });

    await request(app)
      .post('/api/tasks')
      .set(...authHeader(adminToken))
      .send({ title: 'Survey task one', assignedTo: [emp._id.toString()] });
    const doneTask = await request(app)
      .post('/api/tasks')
      .set(...authHeader(adminToken))
      .send({ title: 'Survey task two', assignedTo: [emp._id.toString()] });
    await request(app)
      .patch(`/api/tasks/${doneTask.body.data.task._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'done' });

    const res = await request(app).get(`/api/teams/${teamId}`).set(...authHeader(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data.team).toEqual(
      expect.objectContaining({ memberCount: 1, totalTasks: 2, completedTasks: 1, completionRate: 50 }),
    );
  });

  it('404s a nonexistent team', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/teams/507f1f77bcf86cd799439011').set(...authHeader(accessToken));
    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/teams/:id', () => {
  it('admin can rename a team', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await request(app).post('/api/teams').set(...authHeader(accessToken)).send({ name: 'Old Name' });
    const res = await request(app)
      .patch(`/api/teams/${created.body.data.team._id}`)
      .set(...authHeader(accessToken))
      .send({ name: 'New Name' });
    expect(res.status).toBe(200);
    expect(res.body.data.team.name).toBe('New Name');
  });
});

describe('DELETE /api/teams/:id', () => {
  it('rejects deleting a team that still has members', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await request(app).post('/api/teams').set(...authHeader(accessToken)).send({ name: 'Has Members' });
    await createUser({ role: 'employee', teamId: created.body.data.team._id });

    const res = await request(app).delete(`/api/teams/${created.body.data.team._id}`).set(...authHeader(accessToken));
    expect(res.status).toBe(400);
  });

  it('deletes an empty team', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await request(app).post('/api/teams').set(...authHeader(accessToken)).send({ name: 'Empty Team' });
    const res = await request(app).delete(`/api/teams/${created.body.data.team._id}`).set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});
