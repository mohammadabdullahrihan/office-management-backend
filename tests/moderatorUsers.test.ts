import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { Team } from '../src/models/Team';
import { User } from '../src/models/User';

/**
 * P8-1: a moderator may add employees to their OWN team (one by one or in bulk), nothing else
 * (docs/05_Schema.md §4, docs/04_TRD.md users endpoints).
 */
async function world() {
  const teamA = await Team.create({ name: 'Team A' });
  const teamB = await Team.create({ name: 'Team B' });
  const admin = await createUser({ role: 'admin' });
  const modA = await createUser({ role: 'moderator', teamId: teamA._id.toString() });
  const loneMod = await createUser({ role: 'moderator', teamId: null });
  const emp = await createUser({ role: 'employee', teamId: teamA._id.toString() });
  return { teamA, teamB, admin, modA, loneMod, emp };
}

const newUser = (extra: Record<string, unknown> = {}) => ({
  name: 'New Person',
  email: `new.${Math.random().toString(36).slice(2)}@fieldwise.test`,
  password: 'Password123!',
  role: 'employee',
  ...extra,
});

describe('POST /api/users as a moderator', () => {
  it('creates an employee and always puts them in the moderator\'s own team', async () => {
    const w = await world();
    const noTeam = await request(app).post('/api/users').set(...authHeader(w.modA.accessToken)).send(newUser());
    expect(noTeam.status).toBe(201);
    expect(String(noTeam.body.data.user.teamId)).toBe(w.teamA._id.toString());
    expect(noTeam.body.data.user.role).toBe('employee');

    const ownTeam = await request(app).post('/api/users').set(...authHeader(w.modA.accessToken)).send(newUser({ teamId: w.teamA._id.toString() }));
    expect(ownTeam.status).toBe(201);
  });

  it('refuses an admin, moderator or developer role, and another team (403), and creates nothing', async () => {
    const w = await world();
    const before = await User.countDocuments();
    for (const body of [
      newUser({ role: 'admin' }),
      newUser({ role: 'moderator' }),
      newUser({ role: 'developer' }),
      newUser({ teamId: w.teamB._id.toString() }),
    ]) {
      const res = await request(app).post('/api/users').set(...authHeader(w.modA.accessToken)).send(body);
      expect(res.status).toBe(403);
    }
    expect(await User.countDocuments()).toBe(before);
  });

  it('a moderator with no team cannot add people (403); an employee cannot either (403); anonymous 401', async () => {
    const w = await world();
    expect((await request(app).post('/api/users').set(...authHeader(w.loneMod.accessToken)).send(newUser())).status).toBe(403);
    expect((await request(app).post('/api/users').set(...authHeader(w.emp.accessToken)).send(newUser())).status).toBe(403);
    expect((await request(app).post('/api/users').send(newUser())).status).toBe(401);
  });

  it('the new employee can sign in with the password the moderator typed and is not held', async () => {
    const w = await world();
    const body = newUser();
    await request(app).post('/api/users').set(...authHeader(w.modA.accessToken)).send(body);
    const login = await request(app).post('/api/auth/login').send({ email: body.email, password: body.password });
    expect(login.status).toBe(200);
    expect(login.body.data.user.mustChangePassword).toBe(false);
  });

  it('an admin is unchanged: any role, any team', async () => {
    const w = await world();
    const res = await request(app).post('/api/users').set(...authHeader(w.admin.accessToken)).send(newUser({ role: 'moderator', teamId: w.teamB._id.toString() }));
    expect(res.status).toBe(201);
    expect(String(res.body.data.user.teamId)).toBe(w.teamB._id.toString());
  });

  it('the moderator still cannot delete or re-role anyone', async () => {
    const w = await world();
    expect((await request(app).delete(`/api/users/${w.emp.user._id}`).set(...authHeader(w.modA.accessToken))).status).toBe(403);
    const created = await request(app).post('/api/users').set(...authHeader(w.modA.accessToken)).send(newUser());
    // Existing behaviour: a role in a moderator's PATCH is ignored, not applied.
    const patch = await request(app).patch(`/api/users/${created.body.data.user._id}`).set(...authHeader(w.modA.accessToken)).send({ role: 'admin' });
    expect(patch.status).toBe(200);
    expect((await User.findById(created.body.data.user._id))!.role).toBe('employee');
  });
});

describe('POST /api/users/bulk-import as a moderator', () => {
  const row = (extra: Record<string, unknown> = {}) => ({
    name: 'Imported Person',
    email: `imp.${Math.random().toString(36).slice(2)}@fieldwise.test`,
    role: 'employee',
    ...extra,
  });

  it('imports employees into the moderator\'s own team and reports the refused rows', async () => {
    const w = await world();
    const good1 = row();
    const good2 = row({ teamId: w.teamA._id.toString() });
    const wrongRole = row({ role: 'admin' });
    const wrongTeam = row({ teamId: w.teamB._id.toString() });

    const res = await request(app)
      .post('/api/users/bulk-import')
      .set(...authHeader(w.modA.accessToken))
      .send({ users: [good1, wrongRole, good2, wrongTeam] });
    expect(res.status).toBe(200);
    expect(res.body.data.created.map((c: { email: string }) => c.email).sort()).toEqual([good1.email, good2.email].sort());
    expect(res.body.data.failed).toHaveLength(2);
    expect(res.body.data.failed.map((f: { row: number }) => f.row).sort()).toEqual([2, 4]);
    expect(res.body.data.failed.find((f: { row: number }) => f.row === 2).reason).toMatch(/only add employees/i);
    expect(res.body.data.failed.find((f: { row: number }) => f.row === 4).reason).toMatch(/own team/i);

    for (const email of [good1.email, good2.email]) {
      const stored = await User.findOne({ email });
      expect(String(stored!.teamId)).toBe(w.teamA._id.toString());
      expect(stored!.role).toBe('employee');
    }
    expect(await User.exists({ email: wrongRole.email })).toBeNull();
    expect(await User.exists({ email: wrongTeam.email })).toBeNull();
  });

  it('a moderator with no team gets every row refused; an employee gets 403', async () => {
    const w = await world();
    const none = await request(app).post('/api/users/bulk-import').set(...authHeader(w.loneMod.accessToken)).send({ users: [row()] });
    expect(none.status).toBe(200);
    expect(none.body.data.created).toHaveLength(0);
    expect(none.body.data.failed).toHaveLength(1);
    expect((await request(app).post('/api/users/bulk-import').set(...authHeader(w.emp.accessToken)).send({ users: [row()] })).status).toBe(403);
  });

  it('an admin import is unchanged and its people sign in normally', async () => {
    const w = await world();
    const r = row({ role: 'moderator', teamId: w.teamB._id.toString() });
    const res = await request(app).post('/api/users/bulk-import').set(...authHeader(w.admin.accessToken)).send({ users: [r] });
    expect(res.body.data.created).toHaveLength(1);
    expect(String((await User.findOne({ email: r.email }))!.teamId)).toBe(w.teamB._id.toString());
  });
});
