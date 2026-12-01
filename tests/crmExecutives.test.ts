import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { CrmExecutive } from '../src/models/CrmExecutive';

const KEY = 'test-crm-integration-key';
const bearer = (key: string): [string, string] => ['Authorization', `Bearer ${key}`];

const exec = (n: number, extra: Record<string, unknown> = {}) => ({
  externalId: `ex-${n}`,
  sl: String(n).padStart(2, '0'),
  name: `Person ${n}`,
  phone: `0171000000${n}`,
  reference: n % 2 ? 'MD PDL' : 'GM',
  address: `Road ${n}, Dhaka`,
  ...extra,
});
const push = (items: unknown[], key = KEY) =>
  request(app).post('/api/integrations/crm/executives').set(...bearer(key)).send({ items });

describe('POST /api/integrations/crm/executives', () => {
  it('needs the key (401), and a user token is not accepted', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    expect((await request(app).post('/api/integrations/crm/executives').send({ items: [exec(1)] })).status).toBe(401);
    expect((await push([exec(1)], 'nope')).status).toBe(401);
    expect((await request(app).post('/api/integrations/crm/executives').set(...authHeader(accessToken)).send({ items: [exec(1)] })).status).toBe(401);
  });

  it('creates rows, parses the serial number, and is idempotent', async () => {
    const first = await push([exec(1), exec(10)]);
    expect(first.body.data).toMatchObject({ received: 2, created: 2, updated: 0, failed: [] });
    expect((await CrmExecutive.findOne({ externalId: 'ex-10' }))?.slNo).toBe(10);
    const again = await push([exec(1), exec(10)]);
    expect(again.body.data).toMatchObject({ created: 0, updated: 2 });
    expect(await CrmExecutive.countDocuments()).toBe(2);
  });

  it('keeps a stored field that a later push leaves out', async () => {
    await push([exec(1)]);
    await push([{ externalId: 'ex-1', address: 'New address' }]);
    const row = await CrmExecutive.findOne({ externalId: 'ex-1' });
    expect(row?.address).toBe('New address');
    expect(row?.name).toBe('Person 1');
  });

  it('removed:true hides an existing row and never creates one', async () => {
    await push([exec(1)]);
    const res = await push([{ externalId: 'ex-1', removed: true }, { externalId: 'ghost', removed: true }]);
    expect(res.body.data).toMatchObject({ created: 0, updated: 1, ignored: 1 });
    expect(await CrmExecutive.countDocuments()).toBe(1);
    expect((await CrmExecutive.findOne({ externalId: 'ex-1' }))?.removed).toBe(true);
  });

  it.each([
    ['an empty batch', []],
    ['a missing externalId', [{ name: 'x' }]],
    ['a bad date', [exec(1, { date: 'soon' })]],
    ['a phone that is far too long', [exec(1, { phone: '1'.repeat(80) })]],
  ])('rejects %s (400)', async (_n, items) => {
    expect((await push(items as unknown[])).status).toBe(400);
  });

  it('rejects more than 200 items (400)', async () => {
    expect((await push(Array.from({ length: 201 }, (_v, i) => exec(i)))).status).toBe(400);
  });
});

describe('GET /api/executives', () => {
  const seed = () => push([exec(1), exec(2), exec(3), exec(10, { name: 'Zed Last', reference: undefined })]);

  it('admin and moderator can read; employee 403; anonymous 401', async () => {
    await seed();
    for (const role of ['admin', 'moderator'] as const) {
      const { accessToken } = await createUser({ role });
      const res = await request(app).get('/api/executives').set(...authHeader(accessToken));
      expect(res.status).toBe(200);
      expect(res.body.pagination.total).toBe(4);
    }
    const { accessToken: emp } = await createUser({ role: 'employee' });
    for (const path of ['/api/executives', '/api/executives/summary', '/api/executives/version']) {
      expect((await request(app).get(path).set(...authHeader(emp))).status).toBe(403);
      expect((await request(app).get(path)).status).toBe(401);
    }
  });

  it('is ordered by serial number (2 before 10, not alphabetically)', async () => {
    await seed();
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/executives').set(...authHeader(accessToken));
    expect(res.body.data.map((r: { sl: string }) => r.sl)).toEqual(['01', '02', '03', '10']);
  });

  it('searches name, phone, reference and address as plain text; filters by reference', async () => {
    await seed();
    const { accessToken } = await createUser({ role: 'admin' });
    const get = (q: string) => request(app).get(`/api/executives?${q}`).set(...authHeader(accessToken));
    expect((await get('search=person%202')).body.pagination.total).toBe(1);
    expect((await get('search=01710000003')).body.pagination.total).toBe(1);
    expect((await get('search=road%201')).body.pagination.total).toBe(2); // "Road 1" and "Road 10"
    expect((await get('reference=MD%20PDL')).body.pagination.total).toBe(2);
    expect((await get('search=.*')).body.pagination.total).toBe(0);
  });

  it('summary: totals, phone/address counts, top references; hidden rows are excluded', async () => {
    await seed();
    await push([{ externalId: 'ex-3', removed: true }]);
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app).get('/api/executives/summary').set(...authHeader(accessToken));
    expect(res.body.data).toMatchObject({ total: 3, withPhone: 3, withAddress: 3 });
    // After hiding ex-3, "GM" and "MD PDL" have one row each; ties sort by name.
    expect(res.body.data.topReferences).toEqual([
      { reference: 'GM', count: 1 },
      { reference: 'MD PDL', count: 1 },
    ]);
  });

  it('version: null when empty, then moves on every push', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const get = async () => (await request(app).get('/api/executives/version').set(...authHeader(accessToken))).body.data.version;
    expect(await get()).toBeNull();
    await push([exec(1)]);
    const first = await get();
    expect(first).toEqual(expect.any(String));
    await new Promise((r) => setTimeout(r, 15));
    await push([exec(1, { name: 'Renamed' })]);
    expect((await get()) > first).toBe(true);
  });
});

describe('GET /api/finance?status= (the Invoices page filter)', () => {
  it('filters invoices by status and rejects an unknown one', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await request(app).post('/api/integrations/crm/finance-records').set(...bearer(KEY)).send({
      items: [
        { kind: 'invoice', externalId: 'i1', amount: 100, status: 'unpaid', number: '1/2026' },
        { kind: 'invoice', externalId: 'i2', amount: 200, paidAmount: 50, status: 'partially', number: '2/2026' },
        { kind: 'invoice', externalId: 'i3', amount: 300, paidAmount: 300, status: 'paid', number: '3/2026' },
      ],
    });
    const get = (q: string) => request(app).get(`/api/finance?kind=invoice&${q}`).set(...authHeader(accessToken));
    expect((await get('status=unpaid')).body.pagination.total).toBe(1);
    expect((await get('status=partially')).body.data[0].number).toBe('2/2026');
    expect((await get('')).body.pagination.total).toBe(3);
    expect((await get('status=burnt')).status).toBe(400);
  });
});
