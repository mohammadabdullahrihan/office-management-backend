import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';
import { Notification } from '../src/models/Notification';
import { User } from '../src/models/User';

/** admin + moderator(team A) + employee(team A) + a moderator of another team + a task assigned to the employee. */
async function setup() {
  const { user: admin, accessToken: adminToken } = await createUser({ role: 'admin' });
  const { user: mod } = await createUser({ role: 'moderator' });
  const team = await createTeam(mod._id.toString(), 'Team A');
  await User.updateOne({ _id: mod._id }, { teamId: team._id });
  const { user: emp, accessToken: empToken } = await createUser({ role: 'employee', teamId: team._id.toString() });

  const { user: otherMod } = await createUser({ role: 'moderator' });
  const otherTeam = await createTeam(otherMod._id.toString(), 'Team B');
  await User.updateOne({ _id: otherMod._id }, { teamId: otherTeam._id });

  const res = await request(app)
    .post('/api/tasks')
    .set(...authHeader(adminToken))
    .send({ title: 'Survey the plot', assignedTo: [emp._id.toString()] });
  const taskId = res.body.data.task._id as string;
  await Notification.deleteMany({});
  return { admin, adminToken, mod, emp, empToken, otherMod, taskId };
}

const submittedTo = (userId: unknown) => Notification.find({ userId, type: 'task_updated' });

describe('employee submits work → reviewers are notified', () => {
  it('moving a task to review notifies the admin and the team moderator, not the employee or another team', async () => {
    const { admin, mod, emp, otherMod, empToken, taskId } = await setup();
    const res = await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(empToken)).send({ status: 'review' });
    expect(res.status).toBe(200);

    expect(await submittedTo(admin._id)).toHaveLength(1);
    const [forMod] = await submittedTo(mod._id);
    expect(forMod.title).toBe('Task submitted for review');
    expect(forMod.body).toContain('Survey the plot');
    expect(await submittedTo(emp._id)).toHaveLength(0);
    expect(await submittedTo(otherMod._id)).toHaveLength(0);
  });

  it('marking done notifies as "completed"', async () => {
    const { admin, empToken, taskId } = await setup();
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(empToken)).send({ status: 'done' });
    const [n] = await submittedTo(admin._id);
    expect(n.title).toBe('Task completed');
  });

  it('does not notify for in_progress, or when the status did not change', async () => {
    const { admin, empToken, taskId } = await setup();
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(empToken)).send({ status: 'in_progress' });
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(empToken)).send({ status: 'review' });
    await Notification.deleteMany({});
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(empToken)).send({ status: 'review' });
    expect(await submittedTo(admin._id)).toHaveLength(0);
  });

  it('an admin moving the card does not notify anyone as a submission', async () => {
    const { adminToken, mod, taskId } = await setup();
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(adminToken)).send({ status: 'review' });
    expect(await submittedTo(mod._id)).toHaveLength(0);
  });

  it('a site visit report notifies the admin and the team moderator', async () => {
    const { admin, mod, otherMod, empToken, taskId } = await setup();
    const res = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.8, lng: 90.4, note: 'Boundary checked' });
    expect(res.status).toBe(201);
    expect(await submittedTo(admin._id)).toHaveLength(1);
    expect(await submittedTo(mod._id)).toHaveLength(1);
    expect(await submittedTo(otherMod._id)).toHaveLength(0);
  });

  it('an inactive admin is skipped', async () => {
    const { admin, empToken, taskId } = await setup();
    await User.updateOne({ _id: admin._id }, { status: 'inactive' });
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(empToken)).send({ status: 'review' });
    expect(await submittedTo(admin._id)).toHaveLength(0);
  });
});
