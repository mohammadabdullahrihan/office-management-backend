import request from 'supertest';
import { app, createUser, authHeader } from './helpers';

describe('POST /api/auth/login', () => {
  it('logs in with correct credentials and returns access + refresh tokens', async () => {
    const { email, password } = await createUser({ role: 'admin', password: 'CorrectHorse1!' });

    const res = await request(app).post('/api/auth/login').send({ email, password: 'CorrectHorse1!' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.refreshToken).toEqual(expect.any(String));
    expect(res.body.data.user.email).toBe(email);
    // toJSON transform must strip the hash — never leak it to the client.
    expect(res.body.data.user.passwordHash).toBeUndefined();
  });

  it('rejects a wrong password', async () => {
    const { email } = await createUser({ password: 'CorrectHorse1!' });
    const res = await request(app).post('/api/auth/login').send({ email, password: 'wrong-password' });
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('rejects an unknown email', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nobody@fieldwise.test', password: 'x' });
    expect(res.status).toBe(401);
  });

  it('rejects login for a deactivated account', async () => {
    const { email, password } = await createUser({ status: 'inactive', password: 'CorrectHorse1!' });
    const res = await request(app).post('/api/auth/login').send({ email, password });
    expect(res.status).toBe(403);
  });

  it('rejects a malformed body (zod validation)', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/validation/i);
  });
});

describe('POST /api/auth/refresh', () => {
  it('issues a new access token from a valid refresh token', async () => {
    const { email, password } = await createUser({ password: 'CorrectHorse1!' });
    const login = await request(app).post('/api/auth/login').send({ email, password });

    const res = await request(app).post('/api/auth/refresh').send({ refreshToken: login.body.data.refreshToken });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
  });

  it('rejects a garbage refresh token', async () => {
    const res = await request(app).post('/api/auth/refresh').send({ refreshToken: 'not-a-real-token' });
    expect(res.status).toBe(401);
  });
});

describe('GET /api/auth/me', () => {
  it('returns the authenticated user profile', async () => {
    const { user, accessToken } = await createUser({ name: 'Nusrat Jahan' });
    const res = await request(app).get('/api/auth/me').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.user._id).toBe(user._id.toString());
    expect(res.body.data.user.name).toBe('Nusrat Jahan');
  });

  it('rejects a request with no Authorization header', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('rejects a malformed/garbage access token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer garbage');
    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/register', () => {
  it('admin can register a new user', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/auth/register')
      .set(...authHeader(accessToken))
      .send({ name: 'New Hire', email: 'newhire@fieldwise.test', password: 'Password123!', role: 'employee' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe('newhire@fieldwise.test');
  });

  it('rejects registration by a non-admin (moderator)', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app)
      .post('/api/auth/register')
      .set(...authHeader(accessToken))
      .send({ name: 'New Hire', email: 'nope@fieldwise.test', password: 'Password123!', role: 'employee' });
    expect(res.status).toBe(403);
  });

  it('rejects a duplicate email', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const { email } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/auth/register')
      .set(...authHeader(accessToken))
      .send({ name: 'Dupe', email, password: 'Password123!', role: 'employee' });
    expect(res.status).toBe(409);
  });
});

describe('POST /api/auth/change-password', () => {
  it('changes the password given the correct current password', async () => {
    const { accessToken, email } = await createUser({ password: 'OldPassword1!' });
    const changeRes = await request(app)
      .post('/api/auth/change-password')
      .set(...authHeader(accessToken))
      .send({ currentPassword: 'OldPassword1!', newPassword: 'NewPassword1!' });
    expect(changeRes.status).toBe(200);

    const loginWithNew = await request(app).post('/api/auth/login').send({ email, password: 'NewPassword1!' });
    expect(loginWithNew.status).toBe(200);

    const loginWithOld = await request(app).post('/api/auth/login').send({ email, password: 'OldPassword1!' });
    expect(loginWithOld.status).toBe(401);
  });

  it('rejects the wrong current password', async () => {
    const { accessToken } = await createUser({ password: 'OldPassword1!' });
    const res = await request(app)
      .post('/api/auth/change-password')
      .set(...authHeader(accessToken))
      .send({ currentPassword: 'wrong', newPassword: 'NewPassword1!' });
    expect(res.status).toBe(401);
  });
});

describe('developer role (alias of admin)', () => {
  it('logs in as developer and passes admin-only guards', async () => {
    const { email, password } = await createUser({ role: 'developer', password: 'CorrectHorse1!' });

    const login = await request(app).post('/api/auth/login').send({ email, password });
    expect(login.status).toBe(200);
    // The stored/returned role stays "developer"; only the token's effective role is admin.
    expect(login.body.data.user.role).toBe('developer');

    const res = await request(app).get('/api/users').set(...authHeader(login.body.data.accessToken));
    expect(res.status).toBe(200);
  });
});
