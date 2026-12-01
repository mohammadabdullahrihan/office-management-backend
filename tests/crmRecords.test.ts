import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { areaOf, parseBdtAmount, parseSizeSqft } from '../src/utils/crmParse';
import { CrmApartmentRecord } from '../src/models/CrmApartmentRecord';
import { CrmFinanceRecord } from '../src/models/CrmFinanceRecord';

const KEY = 'test-crm-integration-key';
const bearer = (key: string): [string, string] => ['Authorization', `Bearer ${key}`];

describe('crmParse', () => {
  it.each([
    ['45 Lac', 4_500_000],
    ['1.40 Cr.', 14_000_000],
    ['5.20Cr', 52_000_000],
    ['1.92 Cr.', 19_200_000],
    ['65 Lakh', 6_500_000],
    ['1.17 Lac', 117_000],
    ['45,00,000', 4_500_000],
    ['6500000', 6_500_000],
    // The CRM's own misspelling of Crore, which made up a third of the real prices.
    ['1.47 Core', 14_700_000],
    ['2.30 Core', 23_000_000],
    ['1.25Core', 12_500_000],
    ['2.25 core', 22_500_000],
    // A bracketed note is not part of the price.
    ['1.25 Core [2]', 12_500_000],
  ])('parses price %s', (raw, expected) => expect(parseBdtAmount(raw)).toBe(expected));

  it.each([
    '', '-', 'negotiable', null, undefined,
    '40-45 Lac', '40 Lac / 45 Lac', '1.22cr,1.15cr', '2.20,2.10', '97 Lac, 1.00Cr,98 Lac', '1.75 Cr./1.73Cr./1.55 Cr.', '1.32  1.28',
    // No unit and too small to be taka: lakh or crore? Refuse rather than guess.
    '62', '86', '1.42',
  ])('refuses price %p', (raw) => expect(parseBdtAmount(raw)).toBeNull());

  it.each([
    ['800', 800],
    ['1400 sqft', 1400],
    ['1850- 4Bed', 1850],
    ['1150 All', 1150],
    ['1,200', 1200],
    ['2,480 sqft', 2480],
  ])('parses size %s', (raw, expected) => expect(parseSizeSqft(raw)).toBe(expected));

  it.each(['big', '', '1561,1681,1799', '1799,1612', '1430,1420,1430', '3100,2866', null])('refuses size %p', (raw) =>
    expect(parseSizeSqft(raw)).toBeNull()
  );

  it.each([
    ['Green Road-Al Amin Road', 'Green Road'],
    ['Kalabagan North Dhanmondi', 'Kalabagan North Dhanmondi'],
    ['Zigatola- Gabtola Masjid', 'Zigatola'],
    ['D-8/A', 'D-8/A'],
    ['D-9/A(New)', 'D-9/A(New)'],
    ['Dhanmondi-5', 'Dhanmondi'],
    ['', ''],
  ])('area of %s', (loc, expected) => expect(areaOf(loc)).toBe(expected));
});

const apt = (n: number, extra: Record<string, unknown> = {}) => ({
  kind: 'apartment',
  externalId: `apt-${n}`,
  location: `Zone ${n}-Road ${n}`,
  size: '800',
  price: '45 Lac',
  floor: '2nd',
  developer: 'RNZ',
  ...extra,
});

describe('POST /api/integrations/crm/apartment-records', () => {
  it('rejects a missing or wrong key (401) and a user token (401)', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const body = { items: [apt(1)] };
    expect((await request(app).post('/api/integrations/crm/apartment-records').send(body)).status).toBe(401);
    expect((await request(app).post('/api/integrations/crm/apartment-records').set(...bearer('nope')).send(body)).status).toBe(401);
    expect((await request(app).post('/api/integrations/crm/apartment-records').set(...authHeader(accessToken)).send(body)).status).toBe(401);
  });

  it('creates records and parses the price, size and area', async () => {
    const res = await request(app)
      .post('/api/integrations/crm/apartment-records')
      .set(...bearer(KEY))
      .send({ items: [apt(1), apt(2, { price: '1.40 Cr.', size: '1850- 4Bed' })] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ received: 2, created: 2, updated: 0, failed: [] });
    const row = await CrmApartmentRecord.findOne({ externalId: 'apt-2' });
    expect(row?.priceValue).toBe(14_000_000);
    expect(row?.sizeSqft).toBe(1850);
    expect(row?.area).toBe('Zone 2');
  });

  it('is idempotent and keeps a stored field that a later push leaves out', async () => {
    await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send({ items: [apt(1)] });
    const again = await request(app)
      .post('/api/integrations/crm/apartment-records')
      .set(...bearer(KEY))
      .send({ items: [{ kind: 'apartment', externalId: 'apt-1', remarks: 'Corner' }] });

    expect(again.body.data).toMatchObject({ created: 0, updated: 1 });
    expect(await CrmApartmentRecord.countDocuments()).toBe(1);
    const row = await CrmApartmentRecord.findOne({ externalId: 'apt-1' });
    expect(row?.remarks).toBe('Corner');
    expect(row?.developer).toBe('RNZ');
  });

  it('the same externalId under the two kinds (apartment, vip) are two records', async () => {
    await request(app)
      .post('/api/integrations/crm/apartment-records')
      .set(...bearer(KEY))
      .send({ items: [apt(1), apt(1, { kind: 'vip' })] });
    expect(await CrmApartmentRecord.countDocuments()).toBe(2);
  });

  it('removed:true for a record this app never had creates nothing', async () => {
    const res = await request(app)
      .post('/api/integrations/crm/apartment-records')
      .set(...bearer(KEY))
      .send({ items: [{ kind: 'apartment', externalId: 'ghost', removed: true }] });
    expect(res.body.data).toMatchObject({ created: 0, updated: 0, ignored: 1, failed: [] });
    expect(await CrmApartmentRecord.countDocuments()).toBe(0);
  });

  it('removed:true hides a record from the list', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send({ items: [apt(1), apt(2)] });
    await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send({ items: [apt(2, { removed: true })] });
    const res = await request(app).get('/api/apartments').set(...authHeader(accessToken));
    expect(res.body.data.map((r: { externalId: string }) => r.externalId)).toEqual(['apt-1']);
  });

  it.each([
    ['an unknown kind', { items: [apt(1, { kind: 'castle' })] }],
    ['a kind that is not synced any more (owner)', { items: [apt(1, { kind: 'owner' })] }],
    ['an empty batch', { items: [] }],
    ['a missing externalId', { items: [{ kind: 'apartment', location: 'x' }] }],
    ['a bad date', { items: [apt(1, { date: 'yesterday-ish' })] }],
    ['too many extra fields', { items: [apt(1, { extra: Object.fromEntries(Array.from({ length: 41 }, (_v, i) => [`k${i}`, 'v'])) })] }],
  ])('rejects %s (400)', async (_n, body) => {
    const res = await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send(body);
    expect(res.status).toBe(400);
  });

  it('rejects more than 200 items (400)', async () => {
    const items = Array.from({ length: 201 }, (_v, i) => apt(i));
    const res = await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send({ items });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/apartments', () => {
  const seed = async () => {
    await request(app)
      .post('/api/integrations/crm/apartment-records')
      .set(...bearer(KEY))
      .send({
        items: [
          apt(1, { price: '45 Lac', size: '800', developer: 'RNZ' }),
          apt(2, { price: '1.40 Cr.', size: '1850', developer: 'Labaid' }),
          apt(3, { price: '60 Lac', size: '1200', developer: 'RNZ' }),
          apt(9, { kind: 'vip', price: '5.20Cr', size: '2480-3 Bed', developer: 'Labaid', location: 'D-3 LA' }),
        ],
      });
  };

  it('admin and moderator can read; the default kind is apartment', async () => {
    await seed();
    for (const role of ['admin', 'moderator'] as const) {
      const { accessToken } = await createUser({ role });
      const res = await request(app).get('/api/apartments').set(...authHeader(accessToken));
      expect(res.status).toBe(200);
      expect(res.body.pagination.total).toBe(3);
    }
  });

  it('an employee cannot read (403) and an anonymous caller gets 401', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    expect((await request(app).get('/api/apartments').set(...authHeader(accessToken))).status).toBe(403);
    expect((await request(app).get('/api/apartments/summary').set(...authHeader(accessToken))).status).toBe(403);
    expect((await request(app).get('/api/apartments')).status).toBe(401);
  });

  it('filters by price range, size, search and kind, and sorts', async () => {
    await seed();
    const { accessToken } = await createUser({ role: 'admin' });
    const get = (q: string) => request(app).get(`/api/apartments?${q}`).set(...authHeader(accessToken));

    expect((await get('minPrice=5000000')).body.pagination.total).toBe(2);
    expect((await get('maxPrice=5000000')).body.pagination.total).toBe(1);
    expect((await get('minSize=1000&maxSize=1300')).body.pagination.total).toBe(1);
    expect((await get('search=labaid')).body.pagination.total).toBe(1);
    expect((await get('search=zone%201')).body.pagination.total).toBe(1);
    expect((await get('kind=vip')).body.data[0].developer).toBe('Labaid');
    const sorted = await get('sort=price_desc');
    expect(sorted.body.data.map((r: { externalId: string }) => r.externalId)).toEqual(['apt-2', 'apt-3', 'apt-1']);
  });

  it('treats search text as plain text, not a regex', async () => {
    await seed();
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/apartments?search=.*').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.pagination.total).toBe(0);
  });

  it('rejects an unknown kind (400)', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    expect((await request(app).get('/api/apartments?kind=castle').set(...authHeader(accessToken))).status).toBe(400);
  });

  it('summary: counts per kind, price stats and top areas', async () => {
    await seed();
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app).get('/api/apartments/summary').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.counts).toEqual({ apartment: 3, vip: 1 });
    expect(res.body.data.price).toMatchObject({ min: 4_500_000, max: 14_000_000, priced: 3 });
    expect(res.body.data.topAreas).toHaveLength(3);

    const vip = await request(app).get('/api/apartments/summary?kind=vip').set(...authHeader(accessToken));
    expect(vip.body.data.kind).toBe('vip');
    expect(vip.body.data.price).toMatchObject({ min: 52_000_000, max: 52_000_000, priced: 1 });
  });
});

const fin = (n: number, extra: Record<string, unknown> = {}) => ({
  kind: 'income',
  externalId: `fin-${n}`,
  amount: 100000 * n,
  date: new Date().toISOString(),
  category: 'Installment',
  title: `Income ${n}`,
  ...extra,
});

describe('finance records', () => {
  it('ingest needs the key (401) and validates the body (400)', async () => {
    expect((await request(app).post('/api/integrations/crm/finance-records').send({ items: [fin(1)] })).status).toBe(401);
    const bad = await request(app).post('/api/integrations/crm/finance-records').set(...bearer(KEY)).send({ items: [fin(1, { amount: 'lots' })] });
    expect(bad.status).toBe(400);
    const kind = await request(app).post('/api/integrations/crm/finance-records').set(...bearer(KEY)).send({ items: [fin(1, { kind: 'gift' })] });
    expect(kind.status).toBe(400);
  });

  it('ingest upserts and is idempotent', async () => {
    const body = { items: [fin(1), fin(2, { kind: 'expense', category: 'Office Rent' })] };
    const first = await request(app).post('/api/integrations/crm/finance-records').set(...bearer(KEY)).send(body);
    expect(first.body.data).toMatchObject({ created: 2, updated: 0, failed: [] });
    const again = await request(app).post('/api/integrations/crm/finance-records').set(...bearer(KEY)).send(body);
    expect(again.body.data).toMatchObject({ created: 0, updated: 2 });
    expect(await CrmFinanceRecord.countDocuments()).toBe(2);
  });

  it('ONLY admin can read finance: moderator and employee get 403, anonymous 401', async () => {
    const { accessToken: mod } = await createUser({ role: 'moderator' });
    const { accessToken: emp } = await createUser({ role: 'employee' });
    for (const path of ['/api/finance', '/api/finance/summary']) {
      expect((await request(app).get(path).set(...authHeader(mod))).status).toBe(403);
      expect((await request(app).get(path).set(...authHeader(emp))).status).toBe(403);
      expect((await request(app).get(path)).status).toBe(401);
    }
  });

  it('a developer who signs in through /auth/login (token carries admin) can read finance', async () => {
    const { email, password } = await createUser({ role: 'developer' });
    const login = await request(app).post('/api/auth/login').send({ email, password });
    expect(login.status).toBe(200);
    const res = await request(app).get('/api/finance/summary').set(...authHeader(login.body.data.accessToken));
    expect(res.status).toBe(200);
  });

  it('summary: income, expense, net, invoices due, payments and the monthly series', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const past = new Date(Date.now() - 5 * 86_400_000).toISOString();
    await request(app)
      .post('/api/integrations/crm/finance-records')
      .set(...bearer(KEY))
      .send({
        items: [
          fin(1, { amount: 500000 }),
          fin(2, { amount: 200000, category: 'Token Money' }),
          fin(3, { kind: 'expense', amount: 150000, category: 'Office Rent' }),
          { kind: 'invoice', externalId: 'inv-1', amount: 200000, paidAmount: 50000, status: 'partially', dueDate: past, party: 'Client A', number: '1' },
          { kind: 'invoice', externalId: 'inv-2', amount: 100000, paidAmount: 100000, status: 'paid', party: 'Client B', number: '2' },
          { kind: 'payment', externalId: 'pay-1', amount: 150000, party: 'Client A' },
          { kind: 'quote', externalId: 'q-1', amount: 900000, party: 'Client C' },
        ],
      });

    const res = await request(app).get('/api/finance/summary').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.income).toMatchObject({ total: 700000, count: 2 });
    expect(d.expense).toMatchObject({ total: 150000, count: 1 });
    expect(d.net).toBe(550000);
    expect(d.invoices).toMatchObject({ count: 2, billed: 300000, paid: 150000, due: 150000, unpaid: 1, overdue: 1 });
    expect(d.payments).toMatchObject({ total: 150000, count: 1 });
    expect(d.quotes.count).toBe(1);
    expect(d.byMonth).toHaveLength(12);
    const thisMonth = d.byMonth[11];
    expect(thisMonth.income).toBe(700000);
    expect(thisMonth.expense).toBe(150000);
    expect(d.topCategories.income[0]).toMatchObject({ category: 'Installment', total: 500000 });
    expect(d.recent.length).toBeGreaterThan(0);
  });

  it('list: filters by kind, search and date; rejects a bad kind or date (400)', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await request(app)
      .post('/api/integrations/crm/finance-records')
      .set(...bearer(KEY))
      .send({ items: [fin(1), fin(2, { kind: 'expense', party: 'Acme Ltd' }), fin(3, { date: '2020-01-15T00:00:00.000Z' })] });
    const get = (q: string) => request(app).get(`/api/finance?${q}`).set(...authHeader(accessToken));

    expect((await get('')).body.pagination.total).toBe(3);
    expect((await get('kind=expense')).body.pagination.total).toBe(1);
    expect((await get('search=acme')).body.pagination.total).toBe(1);
    expect((await get('from=2021-01-01')).body.pagination.total).toBe(2);
    expect((await get('kind=gift')).status).toBe(400);
    expect((await get('from=whenever')).status).toBe(400);
  });

  it('removed:true for a finance record this app never had creates nothing', async () => {
    const res = await request(app)
      .post('/api/integrations/crm/finance-records')
      .set(...bearer(KEY))
      .send({ items: [{ kind: 'income', externalId: 'ghost', amount: 0, removed: true }] });
    expect(res.body.data).toMatchObject({ created: 0, ignored: 1 });
    expect(await CrmFinanceRecord.countDocuments()).toBe(0);
  });

  it('removed records do not count anywhere', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await request(app).post('/api/integrations/crm/finance-records').set(...bearer(KEY)).send({ items: [fin(1), fin(2)] });
    await request(app).post('/api/integrations/crm/finance-records').set(...bearer(KEY)).send({ items: [fin(2, { removed: true })] });
    const res = await request(app).get('/api/finance/summary').set(...authHeader(accessToken));
    expect(res.body.data.income).toMatchObject({ total: 100000, count: 1 });
  });
});

describe('version endpoints (let the pages notice a CRM change within seconds)', () => {
  it('apartments: null when empty, then the time of the newest record, moving forward on every push', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const get = async () => (await request(app).get('/api/apartments/version').set(...authHeader(accessToken)));

    expect((await get()).body.data.version).toBeNull();
    await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send({ items: [apt(1)] });
    const first = (await get()).body.data.version;
    expect(first).toEqual(expect.any(String));

    await new Promise((r) => setTimeout(r, 15));
    await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send({ items: [apt(1, { price: '60 Lac' })] });
    expect((await get()).body.data.version > first).toBe(true);

    await new Promise((r) => setTimeout(r, 15));
    const afterUpdate = (await get()).body.data.version;
    await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send({ items: [{ kind: 'apartment', externalId: 'apt-1', removed: true }] });
    expect((await get()).body.data.version > afterUpdate).toBe(true); // a CRM delete is a change too
  });

  it('finance: admin only, and it moves when a record arrives', async () => {
    const { accessToken: admin } = await createUser({ role: 'admin' });
    const { accessToken: mod } = await createUser({ role: 'moderator' });
    expect((await request(app).get('/api/finance/version').set(...authHeader(mod))).status).toBe(403);
    expect((await request(app).get('/api/finance/version')).status).toBe(401);

    const get = async () => (await request(app).get('/api/finance/version').set(...authHeader(admin))).body.data.version;
    expect(await get()).toBeNull();
    await request(app).post('/api/integrations/crm/finance-records').set(...bearer(KEY)).send({ items: [fin(1)] });
    expect(await get()).toEqual(expect.any(String));
  });

  it('apartments version is closed to employees (403) and anonymous callers (401)', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    expect((await request(app).get('/api/apartments/version').set(...authHeader(accessToken))).status).toBe(403);
    expect((await request(app).get('/api/apartments/version')).status).toBe(401);
  });
});
