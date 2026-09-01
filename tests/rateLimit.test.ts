import request from 'supertest';
import { app, createUser } from './helpers';

// Kept in its own file, deliberately: `authLimiter`'s in-memory request
// count is scoped to one Express `app` instance (created once per test file
// — see helpers.ts), so any earlier test in this same file that also POSTs
// to /auth/login would eat into this test's 10-request budget and make the
// "11th request is throttled" assertion flaky/wrong. A dedicated file gets
// its own fresh `app` (and therefore a fresh limiter) with nothing else
// hitting /auth/login first.
describe('POST /api/auth/login — rate limiting', () => {
  it('locks out after repeated failed attempts (brute-force guard)', async () => {
    const { email } = await createUser({ password: 'CorrectHorse1!' });

    // authLimiter allows 10 requests / 15min per IP; supertest requests from
    // this process all share one source IP, so the 11th must be throttled.
    const results = [];
    for (let i = 0; i < 11; i++) {
      // eslint-disable-next-line no-await-in-loop
      results.push(await request(app).post('/api/auth/login').send({ email, password: 'wrong' }));
    }

    const statuses = results.map((r) => r.status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
