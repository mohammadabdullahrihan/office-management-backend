import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';
import { Notification } from '../src/models/Notification';

describe('POST /api/expense-claims', () => {
  it('any authenticated user can submit an expense claim for themselves', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(accessToken))
      .send({ category: 'mileage', distanceKm: 12, amount: 120, date: '2026-03-10', description: 'Site visit travel' });
    expect(res.status).toBe(201);
    expect(res.body.data.claim.status).toBe('pending');
  });

  it('rejects a non-positive amount', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(accessToken))
      .send({ category: 'other', amount: 0, date: '2026-03-10' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/expense-claims — role scoping', () => {
  it('an employee only sees their own claims', async () => {
    const { accessToken: empAToken } = await createUser({ role: 'employee' });
    const { accessToken: empBToken } = await createUser({ role: 'employee' });
    await request(app).post('/api/expense-claims').set(...authHeader(empAToken)).send({ category: 'other', amount: 50, date: '2026-03-10' });
    await request(app).post('/api/expense-claims').set(...authHeader(empBToken)).send({ category: 'other', amount: 75, date: '2026-03-10' });

    const res = await request(app).get('/api/expense-claims').set(...authHeader(empAToken));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].amount).toBe(50);
  });
});

describe('GET /api/expense-claims — date range filter', () => {
  it('filters by ?from=/?to= on the claim date (for the monthly report export)', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await request(app).post('/api/expense-claims').set(...authHeader(accessToken)).send({ category: 'other', amount: 50, date: '2026-02-15' });
    await request(app).post('/api/expense-claims').set(...authHeader(accessToken)).send({ category: 'other', amount: 75, date: '2026-03-15' });

    const res = await request(app)
      .get('/api/expense-claims?from=2026-03-01&to=2026-03-31')
      .set(...authHeader(accessToken));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].amount).toBe(75);
  });
});

describe('PATCH /api/expense-claims/:id', () => {
  it('admin can approve a claim and the employee gets notified', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(empToken))
      .send({ category: 'transport', amount: 200, date: '2026-03-10' });

    const res = await request(app)
      .patch(`/api/expense-claims/${created.body.data.claim._id}`)
      .set(...authHeader(adminToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(200);
    expect(res.body.data.claim.status).toBe('approved');

    const notifs = await Notification.find({ userId: employee._id, type: 'expense_status' });
    expect(notifs).toHaveLength(1);
  });

  it('a plain employee cannot review expense claims', async () => {
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(empToken))
      .send({ category: 'other', amount: 100, date: '2026-03-10' });

    const res = await request(app)
      .patch(`/api/expense-claims/${created.body.data.claim._id}`)
      .set(...authHeader(empToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(403);
  });

  it('a moderator cannot review a claim from outside their team', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const { accessToken: outsideToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(outsideToken))
      .send({ category: 'other', amount: 100, date: '2026-03-10' });

    const res = await request(app)
      .patch(`/api/expense-claims/${created.body.data.claim._id}`)
      .set(...authHeader(modToken))
      .send({ status: 'rejected' });
    expect(res.status).toBe(403);
  });

  it('a reviewed claim cannot be reviewed again (409) and nobody is notified twice', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(empToken))
      .send({ category: 'transport', amount: 200, date: '2026-03-10' });
    const id = created.body.data.claim._id;

    const first = await request(app).patch(`/api/expense-claims/${id}`).set(...authHeader(adminToken)).send({ status: 'approved' });
    expect(first.status).toBe(200);

    for (const status of ['approved', 'rejected']) {
      const again = await request(app).patch(`/api/expense-claims/${id}`).set(...authHeader(adminToken)).send({ status });
      expect(again.status).toBe(409);
    }

    const stored = await request(app).get('/api/expense-claims').set(...authHeader(empToken));
    expect(stored.body.data[0].status).toBe('approved');
    expect(await Notification.countDocuments({ userId: employee._id, type: 'expense_status' })).toBe(1);
  });

  it('an admin cannot review their own claim (403) and it stays pending', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const created = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(adminToken))
      .send({ category: 'other', amount: 100, date: '2026-03-10' });
    const id = created.body.data.claim._id;

    const res = await request(app).patch(`/api/expense-claims/${id}`).set(...authHeader(adminToken)).send({ status: 'approved' });
    expect(res.status).toBe(403);

    const list = await request(app).get('/api/expense-claims').set(...authHeader(adminToken));
    expect(list.body.data[0].status).toBe('pending');
  });

  it('a moderator cannot review their own claim (403) even though it is in their team', async () => {
    const team = await createTeam('000000000000000000000000');
    const { accessToken: modToken } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    const created = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(modToken))
      .send({ category: 'other', amount: 100, date: '2026-03-10' });

    const res = await request(app)
      .patch(`/api/expense-claims/${created.body.data.claim._id}`)
      .set(...authHeader(modToken))
      .send({ status: 'approved' });
    expect(res.status).toBe(403);
  });

  it('two simultaneous reviews: exactly one wins, the other gets 409, one notification', async () => {
    const { accessToken: adminA } = await createUser({ role: 'admin' });
    const { accessToken: adminB } = await createUser({ role: 'admin' });
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee' });
    const created = await request(app)
      .post('/api/expense-claims')
      .set(...authHeader(empToken))
      .send({ category: 'transport', amount: 200, date: '2026-03-10' });
    const id = created.body.data.claim._id;

    const [a, b] = await Promise.all([
      request(app).patch(`/api/expense-claims/${id}`).set(...authHeader(adminA)).send({ status: 'approved' }),
      request(app).patch(`/api/expense-claims/${id}`).set(...authHeader(adminB)).send({ status: 'rejected' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await Notification.countDocuments({ userId: employee._id, type: 'expense_status' })).toBe(1);
  });
});
