import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { Team } from '../src/models/Team';
import { Task } from '../src/models/Task';
import { Visit } from '../src/models/Visit';
import { CrmApartmentRecord } from '../src/models/CrmApartmentRecord';

/**
 * P6-9: tasks and visits can be linked to a CRM apartment (docs/05_Schema.md §3.2, §3.5, §4).
 */
const KEY = 'test-crm-integration-key';
const bearer = (key: string): [string, string] => ['Authorization', `Bearer ${key}`];

async function pushApartments(items: Record<string, unknown>[]) {
  await request(app).post('/api/integrations/crm/apartment-records').set(...bearer(KEY)).send({ items });
}

const apt = (n: number, extra: Record<string, unknown> = {}) => ({
  kind: 'apartment',
  externalId: `apt-${n}`,
  location: `Zone ${n}-Road ${n}`,
  size: '800',
  price: '45 Lac',
  floor: '2nd',
  unit: 'B',
  developer: 'RNZ',
  ownerName: 'Secret Owner',
  contactPhone: '01700000000',
  ...extra,
});

async function world() {
  const admin = await createUser({ role: 'admin' });
  const emp = await createUser({ role: 'employee' });
  await pushApartments([apt(1), apt(2), { kind: 'vip', externalId: 'vip-1', location: 'Gulshan 2', price: '2 Cr' }]);
  const a1 = (await CrmApartmentRecord.findOne({ externalId: 'apt-1' }))!._id.toString();
  const a2 = (await CrmApartmentRecord.findOne({ externalId: 'apt-2' }))!._id.toString();
  const vip = (await CrmApartmentRecord.findOne({ externalId: 'vip-1' }))!._id.toString();
  return { admin, emp, a1, a2, vip };
}

async function createTask(token: string, body: Record<string, unknown>) {
  return request(app).post('/api/tasks').set(...authHeader(token)).send({ title: 'Visit apartment', ...body });
}

describe('linking a task to a CRM apartment', () => {
  it('admin links a task to an All Apartment and to a VIP record; the response carries the short form only', async () => {
    const w = await world();
    const res = await createTask(w.admin.accessToken, { apartmentRecordId: w.a1, assignedTo: [w.emp.user._id.toString()] });
    expect(res.status).toBe(201);
    const linked = res.body.data.task.apartmentRecordId;
    expect(linked).toMatchObject({ _id: w.a1, kind: 'apartment', location: 'Zone 1-Road 1', area: 'Zone 1', floor: '2nd', unit: 'B' });
    expect(linked).not.toHaveProperty('ownerName');
    expect(linked).not.toHaveProperty('contactPhone');
    expect(linked).not.toHaveProperty('price');

    const vipRes = await createTask(w.admin.accessToken, { apartmentRecordId: w.vip });
    expect(vipRes.status).toBe(201);
    expect(vipRes.body.data.task.apartmentRecordId.kind).toBe('vip');
  });

  it('rejects an unknown id, a malformed id and a record deleted in the CRM (400)', async () => {
    const w = await world();
    const unknown = await createTask(w.admin.accessToken, { apartmentRecordId: '64b64c8f8f8f8f8f8f8f8f8f' });
    expect(unknown.status).toBe(400);
    const malformed = await createTask(w.admin.accessToken, { apartmentRecordId: 'not-an-id' });
    expect(malformed.status).toBe(400);

    await pushApartments([{ kind: 'apartment', externalId: 'apt-2', removed: true }]);
    const removed = await createTask(w.admin.accessToken, { apartmentRecordId: w.a2 });
    expect(removed.status).toBe(400);
    expect(await Task.countDocuments({ apartmentRecordId: w.a2 })).toBe(0);
  });

  it('a task cannot hold a property and an apartment at once (400), on create and on update', async () => {
    const w = await world();
    const property = await request(app)
      .post('/api/properties')
      .set(...authHeader(w.admin.accessToken))
      .send({ title: 'Plot 4B', address: 'Gulshan' });
    const propertyId = property.body.data.property._id;

    const both = await createTask(w.admin.accessToken, { propertyId, apartmentRecordId: w.a1 });
    expect(both.status).toBe(400);

    const withProperty = await createTask(w.admin.accessToken, { propertyId });
    const taskId = withProperty.body.data.task._id;
    const addApartment = await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(w.admin.accessToken)).send({ apartmentRecordId: w.a1 });
    expect(addApartment.status).toBe(400);

    // Switching in one request is fine: the property is cleared in the same PATCH.
    const swap = await request(app)
      .patch(`/api/tasks/${taskId}`)
      .set(...authHeader(w.admin.accessToken))
      .send({ propertyId: null, apartmentRecordId: w.a1 });
    expect(swap.status).toBe(200);
    expect(swap.body.data.task.apartmentRecordId._id).toBe(w.a1);
    expect(swap.body.data.task.propertyId).toBeNull();

    const clear = await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(w.admin.accessToken)).send({ apartmentRecordId: null });
    expect(clear.status).toBe(200);
    expect(clear.body.data.task.apartmentRecordId).toBeNull();
  });

  it('a task keeps an apartment that was later deleted in the CRM, and can still be edited', async () => {
    const w = await world();
    const created = await createTask(w.admin.accessToken, { apartmentRecordId: w.a1 });
    const taskId = created.body.data.task._id;
    await pushApartments([{ kind: 'apartment', externalId: 'apt-1', removed: true }]);

    const edit = await request(app)
      .patch(`/api/tasks/${taskId}`)
      .set(...authHeader(w.admin.accessToken))
      .send({ title: 'Renamed', apartmentRecordId: w.a1 });
    expect(edit.status).toBe(200);
    expect((await Task.findById(taskId))!.apartmentRecordId!.toString()).toBe(w.a1);
  });

  it('an employee cannot set or clear the link (403)', async () => {
    const w = await world();
    const created = await createTask(w.admin.accessToken, { apartmentRecordId: w.a1, assignedTo: [w.emp.user._id.toString()] });
    const taskId = created.body.data.task._id;

    for (const body of [{ apartmentRecordId: w.a2 }, { apartmentRecordId: null }]) {
      const res = await request(app).patch(`/api/tasks/${taskId}`).set(...authHeader(w.emp.accessToken)).send(body);
      expect(res.status).toBe(403);
    }
    expect((await Task.findById(taskId))!.apartmentRecordId!.toString()).toBe(w.a1);

    const create = await createTask(w.emp.accessToken, { apartmentRecordId: w.a1 });
    expect(create.status).toBe(403);
  });
});

describe('visits inherit the apartment link', () => {
  it('a visit logged by an employee gets the task\'s apartmentRecordId', async () => {
    const w = await world();
    const created = await createTask(w.admin.accessToken, { apartmentRecordId: w.a1, assignedTo: [w.emp.user._id.toString()] });
    const taskId = created.body.data.task._id;

    const visit = await request(app)
      .post(`/api/tasks/${taskId}/visits`)
      .set(...authHeader(w.emp.accessToken))
      .send({ lat: 23.78, lng: 90.27, note: 'Visited' });
    expect(visit.status).toBe(201);
    expect(visit.body.data.visit.apartmentRecordId).toBe(w.a1);
    expect((await Visit.findById(visit.body.data.visit._id))!.apartmentRecordId!.toString()).toBe(w.a1);
  });

  it('a visit client cannot choose the apartment itself', async () => {
    const w = await world();
    const created = await createTask(w.admin.accessToken, { assignedTo: [w.emp.user._id.toString()] });
    const visit = await request(app)
      .post(`/api/tasks/${created.body.data.task._id}/visits`)
      .set(...authHeader(w.emp.accessToken))
      .send({ lat: 1, lng: 1, apartmentRecordId: w.a1 });
    expect(visit.status).toBe(201);
    expect(visit.body.data.visit.apartmentRecordId).toBeNull();
  });
});

describe('an employee sees the apartment on their own task, in the short form', () => {
  it('GET /tasks and GET /tasks/:id include location, area, floor and unit but not owner, phone or price', async () => {
    const w = await world();
    const created = await createTask(w.admin.accessToken, { apartmentRecordId: w.a1, assignedTo: [w.emp.user._id.toString()] });
    const taskId = created.body.data.task._id;

    const one = await request(app).get(`/api/tasks/${taskId}`).set(...authHeader(w.emp.accessToken));
    expect(one.status).toBe(200);
    const list = await request(app).get('/api/tasks').set(...authHeader(w.emp.accessToken));
    for (const linked of [one.body.data.task.apartmentRecordId, list.body.data[0].apartmentRecordId]) {
      expect(linked).toMatchObject({ location: 'Zone 1-Road 1', area: 'Zone 1', floor: '2nd', unit: 'B' });
      expect(JSON.stringify(linked)).not.toMatch(/Secret Owner|01700000000|45 Lac|ownerName|contactPhone|price/);
    }
  });

  it('the employee still cannot read the apartment itself (403 on list and on detail)', async () => {
    const w = await world();
    expect((await request(app).get('/api/apartments').set(...authHeader(w.emp.accessToken))).status).toBe(403);
    expect((await request(app).get(`/api/apartments/${w.a1}`).set(...authHeader(w.emp.accessToken))).status).toBe(403);
  });
});

describe('GET /api/apartments/:id', () => {
  it('admin gets the record with task and visit counts and the recent linked tasks', async () => {
    const w = await world();
    const t1 = await createTask(w.admin.accessToken, { title: 'First visit', apartmentRecordId: w.a1, assignedTo: [w.emp.user._id.toString()] });
    await createTask(w.admin.accessToken, { title: 'Other apartment', apartmentRecordId: w.a2 });
    for (let i = 0; i < 2; i += 1) {
      await request(app).post(`/api/tasks/${t1.body.data.task._id}/visits`).set(...authHeader(w.emp.accessToken)).send({ lat: 1, lng: 1 });
    }

    const res = await request(app).get(`/api/apartments/${w.a1}`).set(...authHeader(w.admin.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.record).toMatchObject({ location: 'Zone 1-Road 1', ownerName: 'Secret Owner', taskCount: 1, visitCount: 2 });
    expect(res.body.data.recentTasks).toHaveLength(1);
    expect(res.body.data.recentTasks[0].title).toBe('First visit');
  });

  it('is 404 for an unknown or removed record and 400 for a malformed id', async () => {
    const w = await world();
    const auth = authHeader(w.admin.accessToken);
    expect((await request(app).get('/api/apartments/64b64c8f8f8f8f8f8f8f8f8f').set(...auth)).status).toBe(404);
    expect((await request(app).get('/api/apartments/nope').set(...auth)).status).toBe(400);
    await pushApartments([{ kind: 'apartment', externalId: 'apt-1', removed: true }]);
    expect((await request(app).get(`/api/apartments/${w.a1}`).set(...auth)).status).toBe(404);
  });

  it('a moderator only counts and sees tasks of their own team; a moderator with no team sees none', async () => {
    const w = await world();
    const teamA = await Team.create({ name: 'Team A' });
    const teamB = await Team.create({ name: 'Team B' });
    const modA = await createUser({ role: 'moderator', teamId: teamA._id.toString() });
    const modB = await createUser({ role: 'moderator', teamId: teamB._id.toString() });
    const loneMod = await createUser({ role: 'moderator', teamId: null });
    const empA = await createUser({ role: 'employee', teamId: teamA._id.toString() });

    const t = await createTask(w.admin.accessToken, { title: 'Team A visit', apartmentRecordId: w.a1, assignedTo: [empA.user._id.toString()] });
    await request(app).post(`/api/tasks/${t.body.data.task._id}/visits`).set(...authHeader(empA.accessToken)).send({ lat: 1, lng: 1 });

    const asA = await request(app).get(`/api/apartments/${w.a1}`).set(...authHeader(modA.accessToken));
    expect(asA.body.data.record).toMatchObject({ taskCount: 1, visitCount: 1 });
    expect(asA.body.data.recentTasks).toHaveLength(1);

    for (const other of [modB, loneMod]) {
      const res = await request(app).get(`/api/apartments/${w.a1}`).set(...authHeader(other.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.data.record).toMatchObject({ taskCount: 0, visitCount: 0 });
      expect(res.body.data.recentTasks).toEqual([]);
    }
  });

  it('a moderator cannot link a task to an apartment for another team\'s employee (existing assignment scope still applies)', async () => {
    const w = await world();
    const teamA = await Team.create({ name: 'Team A' });
    const teamB = await Team.create({ name: 'Team B' });
    const modA = await createUser({ role: 'moderator', teamId: teamA._id.toString() });
    const empB = await createUser({ role: 'employee', teamId: teamB._id.toString() });
    const res = await createTask(modA.accessToken, { apartmentRecordId: w.a1, assignedTo: [empB.user._id.toString()] });
    expect(res.status).toBe(400);
  });
});

describe('recurring tasks keep the apartment', () => {
  it('a generated copy carries the template\'s apartmentRecordId', async () => {
    const w = await world();
    const { checkRecurringTasks } = await import('../src/services/reminders');
    await Task.create({
      title: 'Weekly visit',
      createdBy: w.admin.user._id,
      apartmentRecordId: w.a1,
      recurrence: { frequency: 'weekly', interval: 1, endDate: null, nextRunAt: new Date(Date.now() - 1000) },
    });
    await checkRecurringTasks(new Date());
    const copy = await Task.findOne({ recurringParentId: { $ne: null } });
    expect(copy?.apartmentRecordId?.toString()).toBe(w.a1);
  });
});
