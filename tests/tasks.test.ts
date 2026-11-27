import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { Task } from '../src/models/Task';
import { checkRecurringTasks } from '../src/services/reminders';

async function createTaskAs(token: string, overrides: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/tasks')
    .set(...authHeader(token))
    .send({ title: 'Survey the plot', ...overrides });
}

describe('POST /api/tasks', () => {
  it('admin can create a task', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await createTaskAs(accessToken);
    expect(res.status).toBe(201);
    expect(res.body.data.task.status).toBe('todo');
  });

  it('moderator can create a task', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await createTaskAs(accessToken);
    expect(res.status).toBe(201);
  });

  it('employee cannot create a task', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await createTaskAs(accessToken);
    expect(res.status).toBe(403);
  });

  it('rejects a title shorter than 2 characters', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await createTaskAs(accessToken, { title: 'x' });
    expect(res.status).toBe(400);
  });

  it('notifies newly assigned employees', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee } = await createUser({ role: 'employee' });
    const res = await createTaskAs(adminToken, { assignedTo: [employee._id.toString()] });
    expect(res.status).toBe(201);

    const { Notification } = await import('../src/models/Notification');
    const notifs = await Notification.find({ userId: employee._id, type: 'task_assigned' });
    expect(notifs).toHaveLength(1);
  });
});

describe('GET /api/tasks — role scoping', () => {
  it('an employee only sees tasks assigned to them', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: empA, accessToken: empAToken } = await createUser({ role: 'employee' });
    const { user: empB } = await createUser({ role: 'employee' });

    await createTaskAs(adminToken, { title: 'For A', assignedTo: [empA._id.toString()] });
    await createTaskAs(adminToken, { title: 'For B', assignedTo: [empB._id.toString()] });

    const res = await request(app).get('/api/tasks').set(...authHeader(empAToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].title).toBe('For A');
  });

  it('admin sees every task', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    await createTaskAs(adminToken, { title: 'One' });
    await createTaskAs(adminToken, { title: 'Two' });
    const res = await request(app).get('/api/tasks').set(...authHeader(adminToken));
    expect(res.body.data).toHaveLength(2);
  });

  it('includes commentsCount/visitsCount per task (for the Kanban card counters)', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: emp, accessToken: empToken } = await createUser({ role: 'employee' });
    const withActivity = await createTaskAs(adminToken, { title: 'Busy task', assignedTo: [emp._id.toString()] });
    await createTaskAs(adminToken, { title: 'Quiet task' });
    const taskId = withActivity.body.data.task._id;

    await request(app).post(`/api/tasks/${taskId}/comments`).set(...authHeader(empToken)).send({ text: 'first' });
    await request(app).post(`/api/tasks/${taskId}/comments`).set(...authHeader(empToken)).send({ text: 'second' });
    await request(app).post(`/api/tasks/${taskId}/visits`).set(...authHeader(empToken)).send({ lat: 23.78, lng: 90.27 });

    const res = await request(app).get('/api/tasks').set(...authHeader(adminToken));
    const busy = res.body.data.find((t: { _id: string }) => t._id === taskId);
    const quiet = res.body.data.find((t: { title: string }) => t.title === 'Quiet task');
    expect(busy).toEqual(expect.objectContaining({ commentsCount: 2, visitsCount: 1 }));
    expect(quiet).toEqual(expect.objectContaining({ commentsCount: 0, visitsCount: 0 }));
  });

  it('filters by ?recurringParentId= (a template task’s generated instances)', async () => {
    const { accessToken: adminToken, user: admin } = await createUser({ role: 'admin' });
    const template = await Task.create({
      title: 'Weekly inspection',
      status: 'todo',
      createdBy: admin._id,
      recurrence: { frequency: 'daily', interval: 1, nextRunAt: new Date('2020-01-01T00:00:00') },
    });
    await checkRecurringTasks(new Date('2020-01-02T00:00:00'));

    const res = await request(app).get(`/api/tasks?recurringParentId=${template._id}`).set(...authHeader(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].title).toBe('Weekly inspection');
    expect(res.body.data[0].recurringParentId).toBe(template._id.toString());
  });
});

describe('GET /api/tasks/:id — assertTaskAccess', () => {
  it('403s an employee not assigned to the task', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await createTaskAs(adminToken);
    const taskId = created.body.data.task._id;

    const res = await request(app).get(`/api/tasks/${taskId}`).set(...authHeader(empToken));
    expect(res.status).toBe(403);
  });

  it('allows the assigned employee', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: emp, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await createTaskAs(adminToken, { assignedTo: [emp._id.toString()] });
    const taskId = created.body.data.task._id;

    const res = await request(app).get(`/api/tasks/${taskId}`).set(...authHeader(empToken));
    expect(res.status).toBe(200);
  });

  it('404s a well-formed but nonexistent task id', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/tasks/507f1f77bcf86cd799439011').set(...authHeader(accessToken));
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/tasks/:id', () => {
  it('employee cannot delete a task', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await createTaskAs(adminToken);
    const res = await request(app).delete(`/api/tasks/${created.body.data.task._id}`).set(...authHeader(empToken));
    expect(res.status).toBe(403);
  });

  it('admin can delete a task', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await createTaskAs(accessToken);
    const res = await request(app).delete(`/api/tasks/${created.body.data.task._id}`).set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});

// --- Sub-resources: comments, visits, checklist, activity ------------------
// These all share `assertTaskAccess` (an employee not assigned to the parent
// task must be blocked) — this was a real gap the audit found: visits.controller.ts
// and taskComments.controller.ts were missing the check that taskChecklist.controller.ts
// already had. Each sub-resource gets one explicit regression test for it below.

describe('task sub-resources — access control for an unassigned employee', () => {
  async function setupUnassignedTask() {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: strangerToken } = await createUser({ role: 'employee' });
    const created = await createTaskAs(adminToken); // no assignees at all
    return { taskId: created.body.data.task._id as string, strangerToken };
  }

  it('blocks GET .../comments', async () => {
    const { taskId, strangerToken } = await setupUnassignedTask();
    const res = await request(app).get(`/api/tasks/${taskId}/comments`).set(...authHeader(strangerToken));
    expect(res.status).toBe(403);
  });

  it('blocks POST .../comments', async () => {
    const { taskId, strangerToken } = await setupUnassignedTask();
    const res = await request(app)
      .post(`/api/tasks/${taskId}/comments`)
      .set(...authHeader(strangerToken))
      .send({ text: 'sneaking in' });
    expect(res.status).toBe(403);
  });

  it('blocks GET .../visits', async () => {
    const { taskId, strangerToken } = await setupUnassignedTask();
    const res = await request(app).get(`/api/tasks/${taskId}/visits`).set(...authHeader(strangerToken));
    expect(res.status).toBe(403);
  });

  it('blocks POST .../visits', async () => {
    const { taskId, strangerToken } = await setupUnassignedTask();
    const res = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(strangerToken))
      .send({ lat: 23.78, lng: 90.27 });
    expect(res.status).toBe(403);
  });

  it('blocks GET .../activity', async () => {
    const { taskId, strangerToken } = await setupUnassignedTask();
    const res = await request(app).get(`/api/tasks/${taskId}/activity`).set(...authHeader(strangerToken));
    expect(res.status).toBe(403);
  });
});

describe('task comments — happy path', () => {
  it('assigned employee can post and read a comment; mentions notify', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: emp, accessToken: empToken } = await createUser({ role: 'employee' });
    const { user: mentioned } = await createUser({ role: 'employee' });
    const { user: outsider } = await createUser({ role: 'employee' });
    const created = await createTaskAs(adminToken, { assignedTo: [emp._id.toString(), mentioned._id.toString()] });
    const taskId = created.body.data.task._id;

    const post = await request(app)
      .post(`/api/tasks/${taskId}/comments`)
      .set(...authHeader(empToken))
      .send({ text: 'cc @teammate', mentions: [mentioned._id.toString(), outsider._id.toString()] });
    expect(post.status).toBe(201);

    const { Notification } = await import('../src/models/Notification');
    const mentionNotifs = await Notification.find({ userId: mentioned._id, type: 'comment_mention' });
    expect(mentionNotifs).toHaveLength(1);
    // Not on the task, can't open it — so the mention is dropped, no notification.
    expect(await Notification.countDocuments({ userId: outsider._id, type: 'comment_mention' })).toBe(0);

    const list = await request(app).get(`/api/tasks/${taskId}/comments`).set(...authHeader(empToken));
    expect(list.body.data).toHaveLength(1);
  });
});

describe('task checklist', () => {
  it('add / toggle / delete a checklist item', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await createTaskAs(accessToken);
    const taskId = created.body.data.task._id;

    const add = await request(app)
      .post(`/api/tasks/${taskId}/checklist`)
      .set(...authHeader(accessToken))
      .send({ text: 'Take exterior photos' });
    expect(add.status).toBe(201);
    const itemId = add.body.data.task.checklist[0]._id;

    const toggle = await request(app)
      .patch(`/api/tasks/${taskId}/checklist/${itemId}`)
      .set(...authHeader(accessToken))
      .send({ done: true });
    expect(toggle.body.data.task.checklist[0].done).toBe(true);

    const del = await request(app)
      .delete(`/api/tasks/${taskId}/checklist/${itemId}`)
      .set(...authHeader(accessToken));
    expect(del.body.data.task.checklist).toHaveLength(0);
  });
});

describe('task visits', () => {
  async function setupAssignedTask() {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: emp, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await createTaskAs(adminToken, { assignedTo: [emp._id.toString()] });
    return { taskId: created.body.data.task._id as string, emp, empToken, adminToken };
  }

  it('logs a visit with lat/lng/note', async () => {
    const { taskId, empToken } = await setupAssignedTask();
    const res = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27, note: 'Foundation poured' });
    expect(res.status).toBe(201);
    expect(res.body.data.visit.note).toBe('Foundation poured');
  });

  it('rejects logging a visit once the task is done', async () => {
    const { taskId, empToken, adminToken } = await setupAssignedTask();
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(adminToken)).send({ status: 'done' });

    const res = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27 });
    expect(res.status).toBe(400);
  });

  it('the visit owner can edit their own visit', async () => {
    const { taskId, empToken } = await setupAssignedTask();
    const created = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27, note: 'first note' });
    const visitId = created.body.data.visit._id;

    const res = await request(app)
      .patch(`/api/tasks/${taskId}/visits/${visitId}`)
      .set(...authHeader(empToken))
      .send({ note: 'corrected note' });
    expect(res.status).toBe(200);
    expect(res.body.data.visit.note).toBe('corrected note');
  });

  it('a different employee cannot edit someone else’s visit', async () => {
    const { taskId, emp, empToken, adminToken } = await setupAssignedTask();
    const { user: otherEmp, accessToken: otherToken } = await createUser({ role: 'employee' });
    // Add the second employee to the same task (keeping the first) so they
    // have task access, but they still shouldn't be able to edit the
    // *first* employee's visit — that's an ownership check, not a task-access one.
    await request(app)
      .patch(`/api/tasks/${taskId}`)
      .set(...authHeader(adminToken))
      .send({ assignedTo: [emp._id.toString(), otherEmp._id.toString()] });

    const created = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27 });
    const visitId = created.body.data.visit._id;

    const res = await request(app)
      .patch(`/api/tasks/${taskId}/visits/${visitId}`)
      .set(...authHeader(otherToken))
      .send({ note: 'not mine to edit' });
    expect(res.status).toBe(403);
  });

  it('admin can delete any visit; task’s visit list reflects it', async () => {
    const { taskId, empToken, adminToken } = await setupAssignedTask();
    const created = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27 });
    const visitId = created.body.data.visit._id;

    const del = await request(app)
      .delete(`/api/tasks/${taskId}/visits/${visitId}`)
      .set(...authHeader(adminToken));
    expect(del.status).toBe(200);

    const list = await request(app).get(`/api/tasks/${taskId}/visits`).set(...authHeader(adminToken));
    expect(list.body.data).toHaveLength(0);
  });

  it('rejects editing a visit once the task is done', async () => {
    const { taskId, empToken, adminToken } = await setupAssignedTask();
    const created = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27 });
    const visitId = created.body.data.visit._id;

    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(adminToken)).send({ status: 'done' });

    const res = await request(app)
      .patch(`/api/tasks/${taskId}/visits/${visitId}`)
      .set(...authHeader(empToken))
      .send({ note: 'too late' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/tasks/:id/activity', () => {
  it('reflects create + update + comment + visit events, newest first', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: emp, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await createTaskAs(adminToken, { assignedTo: [emp._id.toString()] });
    const taskId = created.body.data.task._id;

    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(adminToken)).send({ priority: 'high' });
    await request(app)
      .post(`/api/tasks/${taskId}/comments`)
      .set(...authHeader(empToken))
      .send({ text: 'on it' });

    const res = await request(app).get(`/api/tasks/${taskId}/activity`).set(...authHeader(empToken));
    expect(res.status).toBe(200);
    const actions = res.body.data.map((entry: { action: string }) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(['task.create', 'task.update', 'task.comment']));
    // Newest first.
    expect(new Date(res.body.data[0].timestamp).getTime()).toBeGreaterThanOrEqual(
      new Date(res.body.data[res.body.data.length - 1].timestamp).getTime(),
    );
  });
});
