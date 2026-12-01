import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { User } from '../src/models/User';

/**
 * P7-1: the session a temporary password opens is held to change-password (docs/05_Schema.md §5.2, §5.6).
 * Kept in its own file: the login rate limiter (10 per 15 min) is per test file.
 */
async function reset(adminToken: string, userId: string) {
  return request(app).post(`/api/users/${userId}/reset-password`).set(...authHeader(adminToken));
}

async function loginAs(email: string, password: string) {
  return request(app).post('/api/auth/login').send({ email, password });
}

describe('a session on a temporary password must change it first', () => {
  async function tempSession() {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser({ role: 'employee' });
    const { tempPassword } = (await reset(admin.accessToken, emp.user._id.toString())).body.data;
    const login = await loginAs(emp.email, tempPassword);
    return { emp, tempPassword, ...login.body.data } as {
      emp: Awaited<ReturnType<typeof createUser>>;
      tempPassword: string;
      accessToken: string;
      refreshToken: string;
    };
  }

  it('every other route answers 403 PASSWORD_CHANGE_REQUIRED; me, logout and change-password work', async () => {
    const s = await tempSession();
    const auth = authHeader(s.accessToken);

    for (const res of [
      await request(app).get('/api/tasks').set(...auth),
      await request(app).get('/api/attendance/today').set(...auth),
      await request(app).get('/api/notifications').set(...auth),
      await request(app).patch(`/api/users/${s.emp.user._id}`).set(...auth).send({ name: 'New Name' }),
      await request(app).get('/api/auth/webauthn/credentials').set(...auth),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.errors[0]).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    }

    const me = await request(app).get('/api/auth/me').set(...auth);
    expect(me.status).toBe(200);
    expect(me.body.data.user.mustChangePassword).toBe(true);
    expect((await request(app).post('/api/auth/logout').set(...auth)).status).toBe(200);
  });

  it('a refreshed access token is still held', async () => {
    const s = await tempSession();
    const refreshed = await request(app).post('/api/auth/refresh').send({ refreshToken: s.refreshToken });
    expect(refreshed.status).toBe(200);
    const tasks = await request(app).get('/api/tasks').set(...authHeader(refreshed.body.data.accessToken));
    expect(tasks.status).toBe(403);
  });

  it('changing the password lifts the hold and kills the temporary password', async () => {
    const s = await tempSession();
    const change = await request(app)
      .post('/api/auth/change-password')
      .set(...authHeader(s.accessToken))
      .send({ currentPassword: s.tempPassword, newPassword: 'MyOwnPassword1!' });
    expect(change.status).toBe(200);

    const fresh = change.body.data.accessToken;
    expect((await request(app).get('/api/tasks').set(...authHeader(fresh))).status).toBe(200);
    const stored = await User.findById(s.emp.user._id);
    expect(stored!.mustChangePassword).toBe(false);
    expect(stored!.tempPasswordExpiresAt).toBeNull();

    expect((await loginAs(s.emp.email, s.tempPassword)).status).toBe(401);
    const again = await loginAs(s.emp.email, 'MyOwnPassword1!');
    expect(again.status).toBe(200);
    expect(again.body.data.user.mustChangePassword).toBe(false);
    expect((await request(app).get('/api/tasks').set(...authHeader(again.body.data.accessToken))).status).toBe(200);
  });

  it('refuses to keep the temporary password as the new one (400) and stays held', async () => {
    const s = await tempSession();
    const same = await request(app)
      .post('/api/auth/change-password')
      .set(...authHeader(s.accessToken))
      .send({ currentPassword: s.tempPassword, newPassword: s.tempPassword });
    expect(same.status).toBe(400);
    expect((await User.findById(s.emp.user._id))!.mustChangePassword).toBe(true);
  });

  it('the wrong current password does not lift the hold', async () => {
    const s = await tempSession();
    const res = await request(app)
      .post('/api/auth/change-password')
      .set(...authHeader(s.accessToken))
      .send({ currentPassword: 'guess', newPassword: 'MyOwnPassword1!' });
    expect(res.status).toBe(401);
    expect((await request(app).get('/api/tasks').set(...authHeader(s.accessToken))).status).toBe(403);
  });

  it('an ordinary change-password (no temporary password) may still reuse the same password string', async () => {
    const { accessToken } = await createUser({ password: 'OldPassword1!' });
    const res = await request(app)
      .post('/api/auth/change-password')
      .set(...authHeader(accessToken))
      .send({ currentPassword: 'OldPassword1!', newPassword: 'OldPassword1!' });
    expect(res.status).toBe(200);
  });
});

describe('only a reset holds the session (owner rule 2026-12-02)', () => {
  it('a bulk-imported account signs in normally with its generated password', async () => {
    const admin = await createUser({ role: 'admin' });
    const imp = await request(app)
      .post('/api/users/bulk-import')
      .set(...authHeader(admin.accessToken))
      .send({ users: [{ name: 'New Hire', email: 'hire@fieldwise.test', role: 'employee' }] });
    expect(imp.status).toBe(200);
    const { tempPassword } = imp.body.data.created[0];

    const stored = await User.findOne({ email: 'hire@fieldwise.test' });
    expect(stored!.mustChangePassword).toBe(false);
    expect(stored!.tempPasswordExpiresAt).toBeNull();

    const login = await loginAs('hire@fieldwise.test', tempPassword);
    expect(login.status).toBe(200);
    expect(login.body.data.user.mustChangePassword).toBe(false);
    expect((await request(app).get('/api/tasks').set(...authHeader(login.body.data.accessToken))).status).toBe(200);
  });

  it('a user the admin creates with a typed password is not held', async () => {
    const admin = await createUser({ role: 'admin' });
    await request(app)
      .post('/api/users')
      .set(...authHeader(admin.accessToken))
      .send({ name: 'Typed Pw', email: 'typed@fieldwise.test', password: 'Password123!', role: 'employee' });
    const login = await loginAs('typed@fieldwise.test', 'Password123!');
    expect(login.body.data.user.mustChangePassword).toBe(false);
    expect((await request(app).get('/api/tasks').set(...authHeader(login.body.data.accessToken))).status).toBe(200);
  });
});
