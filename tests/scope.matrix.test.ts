import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { Team } from '../src/models/Team';
import { Task } from '../src/models/Task';
import { Attendance } from '../src/models/Attendance';

/**
 * Negative tests for the row-scoping matrix (docs/05_Schema.md §4): a
 * moderator of team A must never read or change team B's data by id or by
 * query-param, a moderator with no team must see nothing (not everything),
 * and an assigned employee may only change status/attachments.
 */
async function world() {
  const teamA = await Team.create({ name: 'Team A' });
  const teamB = await Team.create({ name: 'Team B' });
  const admin = await createUser({ role: 'admin' });
  const modA = await createUser({ role: 'moderator', teamId: teamA._id.toString() });
  const empA = await createUser({ role: 'employee', teamId: teamA._id.toString() });
  const empB = await createUser({ role: 'employee', teamId: teamB._id.toString() });
  const loneMod = await createUser({ role: 'moderator', teamId: null });
  const loneEmp = await createUser({ role: 'employee', teamId: null });

  const taskA = await Task.create({ title: 'Team A task', assignedTo: [empA.user._id], createdBy: admin.user._id });
  const taskB = await Task.create({ title: 'Team B task', assignedTo: [empB.user._id], createdBy: admin.user._id });

  return { teamA, teamB, admin, modA, empA, empB, loneMod, loneEmp, taskA, taskB };
}

describe('moderator task scoping (SEC-3)', () => {
  it('cannot read, edit, delete or touch sub-resources of another team’s task', async () => {
    const w = await world();
    const id = w.taskB._id.toString();
    const auth = authHeader(w.modA.accessToken);

    const attempts = [
      request(app).get(`/api/tasks/${id}`).set(...auth),
      request(app).patch(`/api/tasks/${id}`).set(...auth).send({ status: 'done' }),
      request(app).delete(`/api/tasks/${id}`).set(...auth),
      request(app).get(`/api/tasks/${id}/activity`).set(...auth),
      request(app).get(`/api/tasks/${id}/comments`).set(...auth),
      request(app).post(`/api/tasks/${id}/comments`).set(...auth).send({ text: 'hi' }),
      request(app).get(`/api/tasks/${id}/visits`).set(...auth),
      request(app).post(`/api/tasks/${id}/visits`).set(...auth).send({ lat: 1, lng: 1 }),
      request(app).post(`/api/tasks/${id}/checklist`).set(...auth).send({ text: 'x' }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(403);
    }
    expect(await Task.exists({ _id: id })).toBeTruthy();
  });

  it('can still open its own team’s task and a task it created', async () => {
    const w = await world();
    const ownTeam = await request(app).get(`/api/tasks/${w.taskA._id}`).set(...authHeader(w.modA.accessToken));
    expect(ownTeam.status).toBe(200);

    const unassigned = await Task.create({ title: 'Mine', assignedTo: [], createdBy: w.modA.user._id });
    const mine = await request(app).get(`/api/tasks/${unassigned._id}`).set(...authHeader(w.modA.accessToken));
    expect(mine.status).toBe(200);
  });

  it('list ignores ?teamId= for a moderator', async () => {
    const w = await world();
    const res = await request(app).get(`/api/tasks?teamId=${w.teamB._id}`).set(...authHeader(w.modA.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.map((t: { title: string }) => t.title)).toEqual(['Team A task']);
  });
});

describe('assignee validation (SEC-7)', () => {
  it('moderator cannot assign someone outside their team, can assign own team', async () => {
    const w = await world();
    const outside = await request(app)
      .post('/api/tasks')
      .set(...authHeader(w.modA.accessToken))
      .send({ title: 'Cross-team', assignedTo: [w.empB.user._id.toString()] });
    expect(outside.status).toBe(400);

    const inside = await request(app)
      .post('/api/tasks')
      .set(...authHeader(w.modA.accessToken))
      .send({ title: 'Same team', assignedTo: [w.empA.user._id.toString()] });
    expect(inside.status).toBe(201);
  });

  it('rejects nonexistent or inactive assignees, even for an admin', async () => {
    const w = await world();
    const inactive = await createUser({ role: 'employee', status: 'inactive' });
    const res = await request(app)
      .post('/api/tasks')
      .set(...authHeader(w.admin.accessToken))
      .send({ title: 'Ghosts', assignedTo: ['64b000000000000000000000', inactive.user._id.toString()] });
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveLength(2);
  });

  it('moderator cannot reassign another team’s employee onto their task via PATCH', async () => {
    const w = await world();
    const res = await request(app)
      .patch(`/api/tasks/${w.taskA._id}`)
      .set(...authHeader(w.modA.accessToken))
      .send({ assignedTo: [w.empA.user._id.toString(), w.empB.user._id.toString()] });
    expect(res.status).toBe(400);
  });
});

describe('employee task-update whitelist (SEC-6)', () => {
  it('may change status and attachments only', async () => {
    const w = await world();
    const auth = authHeader(w.empA.accessToken);
    const url = `/api/tasks/${w.taskA._id}`;

    expect((await request(app).patch(url).set(...auth).send({ status: 'in_progress' })).status).toBe(200);
    expect((await request(app).patch(url).set(...auth).send({ attachments: ['https://x/y.png'] })).status).toBe(200);

    for (const body of [{ title: 'Renamed' }, { deadline: '2030-01-01' }, { assignedTo: [] }, { priority: 'high' }]) {
      const res = await request(app).patch(url).set(...auth).send(body);
      expect(res.status).toBe(403);
    }
    const task = await Task.findById(w.taskA._id).lean();
    expect(task!.title).toBe('Team A task');
    expect(task!.assignedTo).toHaveLength(1);
  });
});

describe('users scoping (SEC-4, SEC-8)', () => {
  it('moderator user list cannot be widened with ?teamId=', async () => {
    const w = await world();
    const res = await request(app).get(`/api/users?teamId=${w.teamB._id}`).set(...authHeader(w.modA.accessToken));
    expect(res.status).toBe(200);
    const ids = res.body.data.map((u: { _id: string }) => u._id);
    expect(ids).not.toContain(w.empB.user._id.toString());
    expect(ids).toContain(w.empA.user._id.toString());
  });

  it('moderator cannot edit another team’s user, or move themselves to another team', async () => {
    const w = await world();
    const other = await request(app)
      .patch(`/api/users/${w.empB.user._id}`)
      .set(...authHeader(w.modA.accessToken))
      .send({ name: 'Hijacked' });
    expect(other.status).toBe(403);

    const self = await request(app)
      .patch(`/api/users/${w.modA.user._id}`)
      .set(...authHeader(w.modA.accessToken))
      .send({ teamId: w.teamB._id.toString() });
    expect(self.status).toBe(403);

    const profile = await request(app)
      .patch(`/api/users/${w.modA.user._id}`)
      .set(...authHeader(w.modA.accessToken))
      .send({ name: 'New Name' });
    expect(profile.status).toBe(200);
  });

  it('moderator cannot move their own employee into another team', async () => {
    const w = await world();
    const res = await request(app)
      .patch(`/api/users/${w.empA.user._id}`)
      .set(...authHeader(w.modA.accessToken))
      .send({ teamId: w.teamB._id.toString() });
    expect(res.status).toBe(403);
  });
});

describe('teams + attendance scoping (SEC-5, SEC-16)', () => {
  it('moderator can open only their own team', async () => {
    const w = await world();
    expect((await request(app).get(`/api/teams/${w.teamB._id}`).set(...authHeader(w.modA.accessToken))).status).toBe(403);
    expect((await request(app).get(`/api/teams/${w.teamA._id}`).set(...authHeader(w.modA.accessToken))).status).toBe(200);
  });

  it('moderator attendance list is limited to their team', async () => {
    const w = await world();
    await Attendance.create([
      { userId: w.empA.user._id, type: 'field', checkIn: new Date(), isOpen: true },
      { userId: w.empB.user._id, type: 'field', checkIn: new Date(), isOpen: true },
    ]);

    const byId = await request(app).get(`/api/attendance?userId=${w.empB.user._id}`).set(...authHeader(w.modA.accessToken));
    expect(byId.status).toBe(403);

    const all = await request(app).get('/api/attendance').set(...authHeader(w.modA.accessToken));
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(1);
    expect(all.body.data[0].userId._id).toBe(w.empA.user._id.toString());
  });
});

describe('a moderator with no team sees nothing, not everything', () => {
  it('users, teams, tasks, search and scorecards are all empty', async () => {
    const w = await world();
    const auth = authHeader(w.loneMod.accessToken);

    const users = await request(app).get('/api/users').set(...auth);
    expect(users.body.data).toEqual([]);

    const teams = await request(app).get('/api/teams').set(...auth);
    expect(teams.body.data).toEqual([]);

    const tasks = await request(app).get('/api/tasks').set(...auth);
    expect(tasks.body.data).toEqual([]);

    const search = await request(app).get('/api/search?q=Test').set(...auth);
    expect(search.body.data.users).toEqual([]);
    expect(search.body.data.tasks).toEqual([]);

    const scorecards = await request(app).get('/api/reports/scorecards').set(...auth);
    expect(scorecards.body.data).toEqual([]);

    // A teamless *user* is not "in the same team" as a teamless moderator.
    const getLone = await request(app).get(`/api/users/${w.loneEmp.user._id}`).set(...auth);
    expect(getLone.status).toBe(403);
  });
});

describe('query-string operator injection (P4-5)', () => {
  it('rejects object-valued query params', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    for (const qs of ['status[$ne]=done', 'assignee[$gt]=', 'teamId[$exists]=true']) {
      const res = await request(app).get(`/api/tasks?${qs}`).set(...authHeader(accessToken));
      expect(res.status).toBe(400);
    }
  });

  it('still accepts normal string params', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/tasks?status=todo&page=1&limit=5').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});
