import request from 'supertest';
import { Request, Response } from 'express';
import { app, createUser, authHeader } from './helpers';
import { env } from '../src/config/env';
import { setChallenge, takeChallenge } from '../src/services/webauthnChallengeStore';
import { WebAuthnChallenge } from '../src/models/WebAuthnChallenge';
import { errorHandler } from '../src/middleware/errorHandler';
import { signRefreshToken } from '../src/utils/jwt';

async function login(email: string, password: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return res.body.data as { accessToken: string; refreshToken: string };
}

function refresh(refreshToken: string) {
  return request(app).post('/api/auth/refresh').send({ refreshToken });
}

describe('refresh-token revocation via tokenVersion (P1-1 / P4-4)', () => {
  it('a plain refresh still works, and tokens without a `tv` claim are treated as version 0', async () => {
    const { user, email, password } = await createUser();
    const { refreshToken } = await login(email, password);
    expect((await refresh(refreshToken)).status).toBe(200);

    const legacy = signRefreshToken({ sub: user._id.toString() });
    expect((await refresh(legacy)).status).toBe(200);
  });

  it('changing your password revokes old refresh tokens but returns a fresh pair', async () => {
    const { email, password } = await createUser({ password: 'OldPass123!' });
    const { accessToken, refreshToken } = await login(email, password);

    const change = await request(app)
      .post('/api/auth/change-password')
      .set(...authHeader(accessToken))
      .send({ currentPassword: 'OldPass123!', newPassword: 'NewPass123!' });
    expect(change.status).toBe(200);
    expect(change.body.data.refreshToken).toEqual(expect.any(String));

    expect((await refresh(refreshToken)).status).toBe(401);
    expect((await refresh(change.body.data.refreshToken)).status).toBe(200);
  });

  it.each([
    ['deactivation', { status: 'inactive' }],
    ['role change', { role: 'moderator' }],
    // An admin password reset is POST /users/:id/reset-password since P7-1 (tests/tempPassword.test.ts).
  ])('%s by an admin revokes the user’s refresh tokens', async (_label, patch) => {
    const admin = await createUser({ role: 'admin' });
    const { user, email, password } = await createUser();
    const { refreshToken } = await login(email, password);

    const res = await request(app).patch(`/api/users/${user._id}`).set(...authHeader(admin.accessToken)).send(patch);
    expect(res.status).toBe(200);
    expect((await refresh(refreshToken)).status).toBe(401);
  });

  it('a profile-only edit does not revoke anything', async () => {
    const admin = await createUser({ role: 'admin' });
    const { user, email, password } = await createUser();
    const { refreshToken } = await login(email, password);
    await request(app).patch(`/api/users/${user._id}`).set(...authHeader(admin.accessToken)).send({ name: 'Renamed' });
    expect((await refresh(refreshToken)).status).toBe(200);
  });

  it('logout?all=true signs out every device; plain logout does not', async () => {
    const { email, password } = await createUser();
    const deviceA = await login(email, password);
    const deviceB = await login(email, password);

    await request(app).post('/api/auth/logout').set(...authHeader(deviceA.accessToken));
    expect((await refresh(deviceB.refreshToken)).status).toBe(200);

    await request(app).post('/api/auth/logout?all=true').set(...authHeader(deviceA.accessToken));
    expect((await refresh(deviceA.refreshToken)).status).toBe(401);
    expect((await refresh(deviceB.refreshToken)).status).toBe(401);
  });

  it('a role change shows up in the next refreshed access token', async () => {
    const admin = await createUser({ role: 'admin' });
    const { user, email, password } = await createUser();
    await login(email, password);
    await request(app).patch(`/api/users/${user._id}`).set(...authHeader(admin.accessToken)).send({ role: 'moderator' });
    const fresh = await login(email, password);
    const payload = JSON.parse(Buffer.from(fresh.accessToken.split('.')[1], 'base64url').toString());
    expect(payload.role).toBe('moderator');
  });

  it('never exposes tokenVersion to clients', async () => {
    const { accessToken } = await createUser();
    const me = await request(app).get('/api/auth/me').set(...authHeader(accessToken));
    expect(me.body.data.user.tokenVersion).toBeUndefined();
  });
});

describe('WebAuthn challenge store is persistent and single-use (P1-2)', () => {
  it('a challenge set by one app instance can be taken by another, exactly once', async () => {
    await setChallenge('login:someone@fieldwise.test', 'abc123');
    // Simulates a different serverless instance: nothing in process memory.
    expect(await WebAuthnChallenge.countDocuments({ key: 'login:someone@fieldwise.test' })).toBe(1);

    const [first, second] = await Promise.all([
      takeChallenge('login:someone@fieldwise.test'),
      takeChallenge('login:someone@fieldwise.test'),
    ]);
    expect([first, second].filter(Boolean)).toEqual(['abc123']);
  });

  it('an expired challenge is rejected even before the TTL sweeper removes it', async () => {
    await WebAuthnChallenge.create({ key: 'reg:1', challenge: 'old', expiresAt: new Date(Date.now() - 1000) });
    expect(await takeChallenge('reg:1')).toBeNull();
  });

  it('starting a new ceremony replaces the previous challenge', async () => {
    await setChallenge('reg:2', 'first');
    await setChallenge('reg:2', 'second');
    expect(await takeChallenge('reg:2')).toBe('second');
  });
});

describe('cron endpoint secret (P2-9)', () => {
  const original = env.cronSecret;
  beforeAll(() => {
    env.cronSecret = 'cron-test-secret';
  });
  afterAll(() => {
    env.cronSecret = original;
  });

  it('accepts the Bearer header', async () => {
    const res = await request(app).get('/api/cron/reminders').set('Authorization', 'Bearer cron-test-secret');
    expect(res.status).toBe(200);
  });

  it('no longer accepts ?secret= in the URL', async () => {
    const res = await request(app).get('/api/cron/reminders?secret=cron-test-secret');
    expect(res.status).toBe(401);
  });

  it('rejects a wrong or differently-sized secret', async () => {
    expect((await request(app).get('/api/cron/reminders').set('Authorization', 'Bearer nope')).status).toBe(401);
    expect((await request(app).get('/api/cron/reminders').set('Authorization', 'Bearer cron-test-secreT')).status).toBe(401);
  });
});

describe('500s do not leak internals in production (P2-10)', () => {
  function run(nodeEnv: string) {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = nodeEnv;
    const json = jest.fn();
    const res = { status: jest.fn(() => ({ json })) } as unknown as Response;
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    errorHandler(new Error('E11000 secret driver detail'), {} as Request, res, () => undefined);
    spy.mockRestore();
    process.env.NODE_ENV = previous;
    return json.mock.calls[0][0] as { message: string };
  }

  it('hides the message in production', () => {
    expect(run('production').message).toBe('Internal server error');
  });

  it('keeps it in development for debugging', () => {
    expect(run('development').message).toMatch(/secret driver detail/);
  });
});
