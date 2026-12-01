import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, createUser, authHeader } from './helpers';
import { User } from '../src/models/User';
import { Team } from '../src/models/Team';
import { ActivityLog } from '../src/models/ActivityLog';
import { TEMP_PASSWORD_TTL_MINUTES } from '../src/utils/password';

/**
 * P7-1: the server generates a temporary password on reset; it expires; the session it opens
 * is held to change-password (docs/05_Schema.md §5.2, §5.6).
 */
async function reset(adminToken: string, userId: string) {
  return request(app).post(`/api/users/${userId}/reset-password`).set(...authHeader(adminToken));
}

async function loginAs(email: string, password: string) {
  return request(app).post('/api/auth/login').send({ email, password });
}

describe('POST /api/users/:id/reset-password', () => {
  it('generates a 12-char password on the server, returns it once, and the user can sign in with it', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser({ role: 'employee', password: 'OldPassword1!' });

    const before = Date.now();
    const res = await reset(admin.accessToken, emp.user._id.toString());
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { tempPassword, expiresAt } = res.body.data;
    expect(tempPassword).toMatch(/^[A-HJ-NP-Za-km-z2-9]{12}$/);
    const ttlMs = new Date(expiresAt).getTime() - before;
    expect(ttlMs).toBeGreaterThan((TEMP_PASSWORD_TTL_MINUTES * 60 - 5) * 1000);
    expect(ttlMs).toBeLessThanOrEqual((TEMP_PASSWORD_TTL_MINUTES * 60 + 5) * 1000);

    const stored = await User.findById(emp.user._id).select('+passwordHash');
    expect(await bcrypt.compare(tempPassword, stored!.passwordHash)).toBe(true);
    expect(stored!.mustChangePassword).toBe(true);

    expect(await bcrypt.compare('OldPassword1!', stored!.passwordHash)).toBe(false);
    const login = await loginAs(emp.email, tempPassword);
    expect(login.status).toBe(200);
    expect(login.body.data.user.mustChangePassword).toBe(true);
    expect(login.body.data.user.tempPasswordExpiresAt).toBeUndefined();
    expect(login.body.data.user.passwordHash).toBeUndefined();
  });

  it('is never written to the activity log, and two resets give different passwords', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser({ role: 'employee' });
    const a = (await reset(admin.accessToken, emp.user._id.toString())).body.data.tempPassword;
    const b = (await reset(admin.accessToken, emp.user._id.toString())).body.data.tempPassword;
    expect(a).not.toBe(b);

    const logs = await ActivityLog.find({ action: 'user.reset_password' }).lean();
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs)).not.toContain(a);
    expect(JSON.stringify(logs)).not.toContain(b);
    // The first password is dead as soon as the second one is issued.
    expect((await loginAs(emp.email, a)).status).toBe(401);
    expect((await loginAs(emp.email, b)).status).toBe(200);
  });

  it('ends the user\'s existing sessions', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser({ role: 'employee', password: 'OldPassword1!' });
    const session = await loginAs(emp.email, 'OldPassword1!');
    await reset(admin.accessToken, emp.user._id.toString());

    const refresh = await request(app).post('/api/auth/refresh').send({ refreshToken: session.body.data.refreshToken });
    expect(refresh.status).toBe(401);
  });

  it('who may reset whom: admin yes, moderator own-team employees only, employee never, nobody themselves', async () => {
    const admin = await createUser({ role: 'admin' });
    const otherAdmin = await createUser({ role: 'admin' });
    const teamA = await Team.create({ name: 'A' });
    const teamB = await Team.create({ name: 'B' });
    const modA = await createUser({ role: 'moderator', teamId: teamA._id.toString() });
    const empA = await createUser({ role: 'employee', teamId: teamA._id.toString() });
    const empB = await createUser({ role: 'employee', teamId: teamB._id.toString() });
    const lone = await createUser({ role: 'employee' });
    const id = (u: { user: { _id: { toString(): string } } }) => u.user._id.toString();

    expect((await reset(admin.accessToken, id(otherAdmin))).status).toBe(200);
    expect((await reset(modA.accessToken, id(empA))).status).toBe(200);

    expect((await reset(modA.accessToken, id(empB))).status).toBe(403);
    expect((await reset(modA.accessToken, id(lone))).status).toBe(403);
    expect((await reset(modA.accessToken, id(admin))).status).toBe(403);
    expect((await reset(empA.accessToken, id(empA))).status).toBe(403);
    expect((await reset(empA.accessToken, id(empB))).status).toBe(403);
    expect((await reset(admin.accessToken, id(admin))).status).toBe(400);
    expect((await reset(modA.accessToken, id(modA))).status).toBe(400);
    expect((await reset(admin.accessToken, '64b64c8f8f8f8f8f8f8f8f8f')).status).toBe(404);
    expect((await request(app).post(`/api/users/${id(empA)}/reset-password`)).status).toBe(401);

    // A refused reset leaves the account untouched.
    const untouched = await User.findById(empB.user._id);
    expect(untouched!.mustChangePassword).toBe(false);
    expect(untouched!.tempPasswordExpiresAt).toBeNull();
  });

  it('PATCH /users/:id no longer sets a password (400), for admin and self', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser({ role: 'employee', password: 'OldPassword1!' });
    const res = await request(app)
      .patch(`/api/users/${emp.user._id}`)
      .set(...authHeader(admin.accessToken))
      .send({ password: 'ChosenByAdmin1!' });
    expect(res.status).toBe(400);
    const stored = await User.findById(emp.user._id).select('+passwordHash');
    expect(await bcrypt.compare('OldPassword1!', stored!.passwordHash)).toBe(true);
  });
});

describe('a temporary password expires', () => {
  it('login is refused after the expiry (401, with the reason), but not before it', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser({ role: 'employee' });
    const { tempPassword } = (await reset(admin.accessToken, emp.user._id.toString())).body.data;

    await User.updateOne({ _id: emp.user._id }, { tempPasswordExpiresAt: new Date(Date.now() + 60_000) });
    expect((await loginAs(emp.email, tempPassword)).status).toBe(200);

    await User.updateOne({ _id: emp.user._id }, { tempPasswordExpiresAt: new Date(Date.now() - 1000) });
    const expired = await loginAs(emp.email, tempPassword);
    expect(expired.status).toBe(401);
    expect(expired.body.message).toMatch(/temporary password has expired/i);
  });

  it('a wrong password on an expired account still gets the generic message', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser({ role: 'employee' });
    await reset(admin.accessToken, emp.user._id.toString());
    await User.updateOne({ _id: emp.user._id }, { tempPasswordExpiresAt: new Date(Date.now() - 1000) });
    const res = await loginAs(emp.email, 'not-the-password');
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid email or password');
  });

  it('a new reset gives a fresh window after an expired one', async () => {
    const admin = await createUser({ role: 'admin' });
    const emp = await createUser({ role: 'employee' });
    await reset(admin.accessToken, emp.user._id.toString());
    await User.updateOne({ _id: emp.user._id }, { tempPasswordExpiresAt: new Date(Date.now() - 1000) });
    const second = (await reset(admin.accessToken, emp.user._id.toString())).body.data.tempPassword;
    expect((await loginAs(emp.email, second)).status).toBe(200);
  });
});
