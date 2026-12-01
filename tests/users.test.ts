import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';

describe('GET /api/users — role scoping', () => {
  it('rejects a plain employee', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/users').set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('admin sees everyone', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await createUser();
    await createUser();
    const res = await request(app).get('/api/users').set(...authHeader(accessToken));
    // admin (self) + the 2 created = 3
    expect(res.body.data.length).toBeGreaterThanOrEqual(3);
  });

  it('a moderator only sees their own team', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    await createUser({ role: 'employee', teamId: team._id.toString() });
    await createUser({ role: 'employee' }); // outside the team

    const res = await request(app).get('/api/users').set(...authHeader(modToken));
    // moderator (self) + the one in-team employee = 2
    expect(res.body.data).toHaveLength(2);
  });
});

describe('POST /api/users', () => {
  it('admin can create a user', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/users')
      .set(...authHeader(accessToken))
      .send({ name: 'New Employee', email: 'new.employee@fieldwise.test', password: 'Password123!', role: 'employee' });
    expect(res.status).toBe(201);
  });

  it('rejects an employee (a moderator may add employees to their own team, see moderatorUsers.test.ts)', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/users')
      .set(...authHeader(accessToken))
      .send({ name: 'Nope', email: 'nope@fieldwise.test', password: 'Password123!', role: 'employee' });
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/users/:id — self vs privileged updates', () => {
  it('a plain employee can update their own name/phone', async () => {
    const { accessToken, user } = await createUser({ role: 'employee' });
    const res = await request(app)
      .patch(`/api/users/${user._id}`)
      .set(...authHeader(accessToken))
      .send({ name: 'Updated Name', phone: '+8801000000000' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.name).toBe('Updated Name');
  });

  it('a plain employee cannot change their own role', async () => {
    const { accessToken, user } = await createUser({ role: 'employee' });
    const res = await request(app)
      .patch(`/api/users/${user._id}`)
      .set(...authHeader(accessToken))
      .send({ role: 'admin' });
    expect(res.status).toBe(403);
  });

  it('a plain employee cannot update someone else', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const { user: other } = await createUser({ role: 'employee' });
    const res = await request(app)
      .patch(`/api/users/${other._id}`)
      .set(...authHeader(accessToken))
      .send({ name: 'Hijacked' });
    expect(res.status).toBe(403);
  });

  it('admin can change anyone’s role', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const { user: target } = await createUser({ role: 'employee' });
    const res = await request(app)
      .patch(`/api/users/${target._id}`)
      .set(...authHeader(accessToken))
      .send({ role: 'moderator' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('moderator');
  });

  it('a plain employee can update their own notification preferences without touching restricted fields', async () => {
    const { accessToken, user } = await createUser({ role: 'employee' });
    const res = await request(app)
      .patch(`/api/users/${user._id}`)
      .set(...authHeader(accessToken))
      .send({ notificationPreferences: { task_assigned: false } });
    expect(res.status).toBe(200);
    expect(res.body.data.user.notificationPreferences.task_assigned).toBe(false);
    // Merge, not replace — an untouched key keeps its schema default.
    expect(res.body.data.user.notificationPreferences.comment_mention).toBe(true);
  });
});

describe('DELETE /api/users/:id', () => {
  it('rejects a non-admin', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const { user: target } = await createUser({ role: 'employee' });
    const res = await request(app).delete(`/api/users/${target._id}`).set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('admin can delete a user', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const { user: target } = await createUser({ role: 'employee' });
    const res = await request(app).delete(`/api/users/${target._id}`).set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});

describe('POST /api/users/bulk-import', () => {
  it('creates valid rows and reports invalid/duplicate ones separately', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const { email: existingEmail } = await createUser({ role: 'employee' });

    const res = await request(app)
      .post('/api/users/bulk-import')
      .set(...authHeader(accessToken))
      .send({
        users: [
          { name: 'Valid Row', email: 'bulk.valid@fieldwise.test', role: 'employee' },
          { name: 'X', email: 'bulk.tooshortname@fieldwise.test', role: 'employee' }, // name too short
          { name: 'Already Exists', email: existingEmail, role: 'employee' }, // duplicate against DB
          { name: 'Dup In Batch', email: 'bulk.dup@fieldwise.test', role: 'employee' },
          { name: 'Dup In Batch 2', email: 'bulk.dup@fieldwise.test', role: 'employee' }, // duplicate within batch
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.data.created).toHaveLength(2); // "Valid Row" + first "bulk.dup@..."
    expect(res.body.data.failed).toHaveLength(3);
    // Every created row gets a generated temp password, never echoes one back empty.
    expect(res.body.data.created[0].tempPassword.length).toBeGreaterThan(0);
  });

  it('rejects an empty batch', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/users/bulk-import')
      .set(...authHeader(accessToken))
      .send({ users: [] });
    expect(res.status).toBe(400);
  });

  it('rejects an employee (a moderator may import employees into their own team, see moderatorUsers.test.ts)', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/users/bulk-import')
      .set(...authHeader(accessToken))
      .send({ users: [{ name: 'X Y', email: 'x@fieldwise.test', role: 'employee' }] });
    expect(res.status).toBe(403);
  });
});
