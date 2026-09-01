import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { PushSubscription } from '../src/models/PushSubscription';

// Test env leaves VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY unset (see
// tests/setupEnv.ts), so isPushEnabled() is false for this whole suite —
// exercising the documented graceful-degrade path rather than needing real
// VAPID credentials or a real push send.

describe('GET /api/push/vapid-public-key', () => {
  it('503s when Web Push is not configured', async () => {
    const { accessToken } = await createUser();
    const res = await request(app).get('/api/push/vapid-public-key').set(...authHeader(accessToken));
    expect(res.status).toBe(503);
  });
});

describe('POST /api/push/subscribe', () => {
  it('saves a subscription', async () => {
    const { accessToken, user } = await createUser();
    const res = await request(app)
      .post('/api/push/subscribe')
      .set(...authHeader(accessToken))
      .send({ endpoint: 'https://push.example/abc', keys: { p256dh: 'p256dh-key', auth: 'auth-key' } });

    expect(res.status).toBe(201);
    const stored = await PushSubscription.findOne({ endpoint: 'https://push.example/abc' });
    expect(stored?.userId.toString()).toBe(user._id.toString());
  });

  it('upserts by endpoint instead of duplicating on re-subscribe', async () => {
    const { accessToken } = await createUser();
    const payload = { endpoint: 'https://push.example/dup', keys: { p256dh: 'a', auth: 'b' } };
    await request(app).post('/api/push/subscribe').set(...authHeader(accessToken)).send(payload);
    await request(app).post('/api/push/subscribe').set(...authHeader(accessToken)).send(payload);

    const count = await PushSubscription.countDocuments({ endpoint: 'https://push.example/dup' });
    expect(count).toBe(1);
  });

  it('rejects a malformed subscription body', async () => {
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/push/subscribe')
      .set(...authHeader(accessToken))
      .send({ endpoint: 'https://push.example/bad' });
    expect(res.status).toBe(400);
  });
});

describe('DELETE /api/push/subscribe', () => {
  it('removes the caller’s own subscription', async () => {
    const { accessToken } = await createUser();
    await request(app)
      .post('/api/push/subscribe')
      .set(...authHeader(accessToken))
      .send({ endpoint: 'https://push.example/remove-me', keys: { p256dh: 'a', auth: 'b' } });

    const res = await request(app)
      .delete('/api/push/subscribe')
      .set(...authHeader(accessToken))
      .send({ endpoint: 'https://push.example/remove-me' });
    expect(res.status).toBe(200);
    expect(await PushSubscription.findOne({ endpoint: 'https://push.example/remove-me' })).toBeNull();
  });

  it('is a no-op (still 200) when the subscription is already gone', async () => {
    const { accessToken } = await createUser();
    const res = await request(app)
      .delete('/api/push/subscribe')
      .set(...authHeader(accessToken))
      .send({ endpoint: 'https://push.example/never-existed' });
    expect(res.status).toBe(200);
  });
});
