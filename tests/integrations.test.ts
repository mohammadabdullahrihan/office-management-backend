import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { env } from '../src/config/env';
import { Property } from '../src/models/Property';

const KEY = 'test-crm-integration-key';
const bearer = (key: string): [string, string] => ['Authorization', `Bearer ${key}`];

const item = (n: number, extra: Record<string, unknown> = {}) => ({
  externalId: `crm-${n}`,
  title: `Plot ${n}`,
  address: `Road ${n}, Dhaka`,
  ...extra,
});

describe('POST /api/integrations/crm/properties — auth', () => {
  it('rejects a request with no key (401)', async () => {
    const res = await request(app).post('/api/integrations/crm/properties').send({ items: [item(1)] });
    expect(res.status).toBe(401);
  });

  it('rejects a wrong key (401)', async () => {
    const res = await request(app)
      .post('/api/integrations/crm/properties')
      .set(...bearer('not-the-key'))
      .send({ items: [item(1)] });
    expect(res.status).toBe(401);
  });

  it('a logged-in admin JWT is NOT accepted in place of the key (401)', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/integrations/crm/properties')
      .set(...authHeader(accessToken))
      .send({ items: [item(1)] });
    expect(res.status).toBe(401);
  });

  it('is disabled (503) when CRM_INTEGRATION_KEY is not configured', async () => {
    const original = env.crmIntegrationKey;
    env.crmIntegrationKey = '';
    try {
      const res = await request(app)
        .post('/api/integrations/crm/properties')
        .set(...bearer(KEY))
        .send({ items: [item(1)] });
      expect(res.status).toBe(503);
    } finally {
      env.crmIntegrationKey = original;
    }
  });
});

describe('POST /api/integrations/crm/properties — sync', () => {
  it('creates new properties as available, attributed to an active admin', async () => {
    const { user: admin } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/integrations/crm/properties')
      .set(...bearer(KEY))
      .send({ items: [item(1, { contactName: 'Karim', contactPhone: '01711111111' }), item(2)] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ received: 2, created: 2, updated: 0, failed: [] });

    const row = await Property.findOne({ source: 'crm', externalId: 'crm-1' });
    expect(row?.status).toBe('available');
    expect(row?.contactName).toBe('Karim');
    expect(String(row?.createdBy)).toBe(String(admin._id));
  });

  it('is idempotent: re-sending the same batch creates nothing new', async () => {
    await createUser({ role: 'admin' });
    const body = { items: [item(1), item(2)] };
    await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send(body);
    const again = await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send(body);

    expect(again.body.data).toMatchObject({ created: 0, updated: 2, failed: [] });
    expect(await Property.countDocuments({ source: 'crm' })).toBe(2);
  });

  it('updates CRM fields but keeps a status that staff changed in the office', async () => {
    await createUser({ role: 'admin' });
    await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send({ items: [item(1)] });
    await Property.updateOne({ externalId: 'crm-1' }, { status: 'sold' });

    const res = await request(app)
      .post('/api/integrations/crm/properties')
      .set(...bearer(KEY))
      .send({ items: [item(1, { title: 'Plot 1 (renamed)', notes: 'Corner plot' })] });

    expect(res.body.data).toMatchObject({ created: 0, updated: 1 });
    const row = await Property.findOne({ externalId: 'crm-1' });
    expect(row?.title).toBe('Plot 1 (renamed)');
    expect(row?.notes).toBe('Corner plot');
    expect(row?.status).toBe('sold');
  });

  it('applies a status only when the CRM sends one', async () => {
    await createUser({ role: 'admin' });
    await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send({ items: [item(1)] });
    await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send({ items: [item(1, { status: 'reserved' })] });
    expect((await Property.findOne({ externalId: 'crm-1' }))?.status).toBe('reserved');
  });

  it('does not touch properties created in the office', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await request(app).post('/api/properties').set(...authHeader(accessToken)).send({ title: 'Office plot', address: 'Gulshan' });
    await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send({ items: [item(1)] });
    expect(await Property.countDocuments()).toBe(2);
    expect(await Property.countDocuments({ source: 'crm' })).toBe(1);
  });

  it('fails with 500 and writes nothing when there is no active admin to attribute rows to', async () => {
    const res = await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send({ items: [item(1)] });
    expect(res.status).toBe(500);
    expect(await Property.countDocuments()).toBe(0);
  });

  it.each([
    ['an empty batch', { items: [] }],
    ['a missing items array', {}],
    ['an item without externalId', { items: [{ title: 'Plot', address: 'Road 1' }] }],
    ['a latitude out of range', { items: [item(1, { lat: 200 })] }],
    ['an unknown status', { items: [item(1, { status: 'demolished' })] }],
  ])('rejects %s (400)', async (_name, body) => {
    await createUser({ role: 'admin' });
    const res = await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send(body);
    expect(res.status).toBe(400);
  });

  it('rejects more than 200 items (400)', async () => {
    await createUser({ role: 'admin' });
    const items = Array.from({ length: 201 }, (_v, i) => item(i));
    const res = await request(app).post('/api/integrations/crm/properties').set(...bearer(KEY)).send({ items });
    expect(res.status).toBe(400);
  });
});
