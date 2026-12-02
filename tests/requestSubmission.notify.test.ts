import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';
import { Notification } from '../src/models/Notification';
import { Team } from '../src/models/Team';
import { User } from '../src/models/User';
import { teamModeratorIds } from '../src/utils/notify';

async function setup() {
  const { user: admin, accessToken: adminToken } = await createUser({ role: 'admin' });
  const { user: mod, accessToken: modToken } = await createUser({ role: 'moderator' });
  const team = await createTeam(mod._id.toString(), 'Team A');
  await User.updateOne({ _id: mod._id }, { teamId: team._id });
  const { user: emp, accessToken: empToken } = await createUser({ role: 'employee', teamId: team._id.toString() });
  const { user: otherMod } = await createUser({ role: 'moderator' });
  const otherTeam = await createTeam(otherMod._id.toString(), 'Team B');
  await User.updateOne({ _id: otherMod._id }, { teamId: otherTeam._id });
  await Notification.deleteMany({});
  return { admin, adminToken, mod, modToken, team, emp, empToken, otherMod };
}

const got = (userId: unknown, type: string) => Notification.find({ userId, type });

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('a submitted request reaches its reviewers', () => {
  it('leave request → admin + own-team moderator; not the requester or another team', async () => {
    const { admin, mod, emp, empToken, otherMod } = await setup();
    const res = await request(app)
      .post('/api/leave-requests')
      .set(...authHeader(empToken))
      .send({ startDate: day(20), endDate: day(21), reason: 'family', type: 'casual' });
    expect(res.status).toBe(201);
    expect(await got(admin._id, 'leave_status')).toHaveLength(1);
    expect(await got(mod._id, 'leave_status')).toHaveLength(1);
    expect(await got(emp._id, 'leave_status')).toHaveLength(0);
    expect(await got(otherMod._id, 'leave_status')).toHaveLength(0);
  });

  it('attendance correction → admin + own-team moderator only', async () => {
    const { admin, mod, empToken, otherMod } = await setup();
    const res = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(empToken))
      .send({ date: day(-1), type: 'office', requestedCheckIn: new Date().toISOString(), reason: 'forgot to check in' });
    expect(res.status).toBe(201);
    expect(await got(admin._id, 'attendance_correction_status')).toHaveLength(1);
    expect(await got(mod._id, 'attendance_correction_status')).toHaveLength(1);
    expect(await got(otherMod._id, 'attendance_correction_status')).toHaveLength(0);
  });

  it('expense claim → admin + own-team moderator only', async () => {
    const { admin, mod, empToken, otherMod } = await setup();
    const res = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(empToken))
      .send({ category: 'transport', amount: 250, date: day(0) });
    expect(res.status).toBe(201);
    expect(await got(admin._id, 'expense_status')).toHaveLength(1);
    expect(await got(mod._id, 'expense_status')).toHaveLength(1);
    expect(await got(otherMod._id, 'expense_status')).toHaveLength(0);
  });

  it('an inactive admin is skipped and a user who turned the type off is respected', async () => {
    const { admin, mod, empToken } = await setup();
    await User.updateOne({ _id: admin._id }, { status: 'inactive' });
    await User.updateOne({ _id: mod._id }, { 'notificationPreferences.expense_status': false });
    await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(empToken))
      .send({ category: 'other', amount: 10, date: day(0) });
    expect(await got(admin._id, 'expense_status')).toHaveLength(0);
    expect(await got(mod._id, 'expense_status')).toHaveLength(0);
  });
});

describe('a moderator with no team never sees or reviews other people\'s requests', () => {
  async function teamlessSetup() {
    const base = await setup();
    const { accessToken: teamlessToken } = await createUser({ role: 'moderator', teamId: null });
    const { user: loneEmp, accessToken: loneEmpToken } = await createUser({ role: 'employee', teamId: null });
    return { ...base, teamlessToken, loneEmp, loneEmpToken };
  }

  it('lists no expense claims or corrections, even for team-less employees', async () => {
    const { teamlessToken, loneEmpToken } = await teamlessSetup();
    await request(app).post('/api/expense-claims').set(...authHeader(loneEmpToken)).send({ category: 'other', amount: 5, date: day(0) });
    await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(loneEmpToken))
      .send({ date: day(-1), type: 'office', requestedCheckIn: new Date().toISOString(), reason: 'forgot' });

    const claims = await request(app).get('/api/expense-claims').set(...authHeader(teamlessToken));
    expect(claims.status).toBe(200);
    expect(claims.body.data).toHaveLength(0);
    const corrections = await request(app).get('/api/attendance-corrections').set(...authHeader(teamlessToken));
    expect(corrections.body.data).toHaveLength(0);
  });

  it('cannot approve a team-less employee\'s claim or correction (403)', async () => {
    const { teamlessToken, loneEmpToken } = await teamlessSetup();
    const claim = await request(app).post('/api/expense-claims').set(...authHeader(loneEmpToken)).send({ category: 'other', amount: 5, date: day(0) });
    const corr = await request(app)
      .post('/api/attendance-corrections')
      .set(...authHeader(loneEmpToken))
      .send({ date: day(-1), type: 'office', requestedCheckIn: new Date().toISOString(), reason: 'forgot' });
    const r1 = await request(app).patch(`/api/expense-claims/${claim.body.data.claim._id}`).set(...authHeader(teamlessToken)).send({ status: 'approved' });
    const r2 = await request(app)
      .patch(`/api/attendance-corrections/${corr.body.data.correctionRequest._id}`)
      .set(...authHeader(teamlessToken))
      .send({ status: 'approved' });
    expect(r1.status).toBe(403);
    expect(r2.status).toBe(403);
  });
});

describe('teamModeratorIds', () => {
  it('finds moderators by their own teamId AND by the team\'s moderatorId, never inactive ones', async () => {
    const { team, mod } = await setup();
    const { user: designated } = await createUser({ role: 'moderator' }); // no teamId, but named on the team
    await Team.updateOne({ _id: team._id }, { moderatorId: designated._id });
    const { user: retired } = await createUser({ role: 'moderator', status: 'inactive', teamId: team._id.toString() });

    const ids = await teamModeratorIds(team._id);
    expect(ids).toEqual(expect.arrayContaining([mod._id.toString(), designated._id.toString()]));
    expect(ids).not.toContain(retired._id.toString());
    expect(await teamModeratorIds(null)).toEqual([]);
  });
});

describe('task comments and status changes reach the other side', () => {
  async function withTask() {
    const base = await setup();
    const res = await request(app)
      .post('/api/tasks')
      .set(...authHeader(base.adminToken))
      .send({ title: 'Survey the plot', assignedTo: [base.emp._id.toString()] });
    await Notification.deleteMany({});
    return { ...base, taskId: res.body.data.task._id as string };
  }

  it('an employee comment notifies the admin and team moderator, not the employee or another team', async () => {
    const { admin, mod, emp, otherMod, empToken, taskId } = await withTask();
    const res = await request(app).post(`/api/tasks/${taskId}/comments`).set(...authHeader(empToken)).send({ text: 'Site is locked' });
    expect(res.status).toBe(201);
    expect(await got(admin._id, 'task_updated')).toHaveLength(1);
    expect(await got(mod._id, 'task_updated')).toHaveLength(1);
    expect(await got(emp._id, 'task_updated')).toHaveLength(0);
    expect(await got(otherMod._id, 'task_updated')).toHaveLength(0);
  });

  it('an @mentioned reviewer gets the mention only, not a second notification', async () => {
    const { admin, empToken, taskId } = await withTask();
    await request(app)
      .post(`/api/tasks/${taskId}/comments`)
      .set(...authHeader(empToken))
      .send({ text: 'please look', mentions: [admin._id.toString()] });
    expect(await got(admin._id, 'comment_mention')).toHaveLength(1);
    expect(await got(admin._id, 'task_updated')).toHaveLength(0);
  });

  it('an admin comment notifies the assignee', async () => {
    const { emp, adminToken, taskId } = await withTask();
    await request(app).post(`/api/tasks/${taskId}/comments`).set(...authHeader(adminToken)).send({ text: 'Please add photos' });
    expect(await got(emp._id, 'task_updated')).toHaveLength(1);
  });

  it('a reviewer moving the card tells the assignee, but not for a change they made to themselves', async () => {
    const { emp, adminToken, taskId } = await withTask();
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(adminToken)).send({ status: 'in_progress' });
    const [n] = await got(emp._id, 'task_updated');
    expect(n.title).toBe('Task status changed');
    expect(n.body).toContain('in progress');
    await Notification.deleteMany({});
    await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(adminToken)).send({ priority: 'high' });
    expect(await got(emp._id, 'task_updated')).toHaveLength(0);
  });
});
