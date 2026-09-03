import request from 'supertest';
import { app, createUser, authHeader } from './helpers';

describe('POST /api/properties', () => {
  it('admin can create a property', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/properties')
      .set(...authHeader(accessToken))
      .send({ title: 'Plot 4B', address: 'Gulshan, Dhaka' });
    expect(res.status).toBe(201);
    expect(res.body.data.property.status).toBe('available');
  });

  it('a plain employee cannot create a property', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/properties')
      .set(...authHeader(accessToken))
      .send({ title: 'Plot 4B', address: 'Gulshan, Dhaka' });
    expect(res.status).toBe(403);
  });
});

describe('GET /api/properties', () => {
  it('an employee can list properties (needed to pick one when logging a visit)', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    await request(app).post('/api/properties').set(...authHeader(adminToken)).send({ title: 'Plot 4B', address: 'Gulshan' });

    const res = await request(app).get('/api/properties').set(...authHeader(empToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('includes taskCount/visitCount for a property linked to a task and a visit', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken, user: employee } = await createUser({ role: 'employee' });

    const property = await request(app)
      .post('/api/properties')
      .set(...authHeader(adminToken))
      .send({ title: 'Plot 4B', address: 'Gulshan' });
    const propertyId = property.body.data.property._id;

    const task = await request(app)
      .post('/api/tasks')
      .set(...authHeader(adminToken))
      .send({ title: 'Survey plot', assignedTo: [employee._id.toString()], propertyId });

    await request(app)
      .post(`/api/tasks/${task.body.data.task._id}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27, note: 'Visited' });

    const res = await request(app).get('/api/properties').set(...authHeader(adminToken));
    expect(res.body.data[0].taskCount).toBe(1);
    expect(res.body.data[0].visitCount).toBe(1);
  });
});

describe('Visit inherits propertyId from its task', () => {
  it('a visit logged on a property-linked task gets that propertyId automatically', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken, user: employee } = await createUser({ role: 'employee' });

    const property = await request(app)
      .post('/api/properties')
      .set(...authHeader(adminToken))
      .send({ title: 'Plot 4B', address: 'Gulshan' });
    const propertyId = property.body.data.property._id;

    const task = await request(app)
      .post('/api/tasks')
      .set(...authHeader(adminToken))
      .send({ title: 'Survey plot', assignedTo: [employee._id.toString()], propertyId });

    const visit = await request(app)
      .post(`/api/tasks/${task.body.data.task._id}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27, note: 'Visited' });

    expect(visit.body.data.visit.propertyId).toBe(propertyId);
  });
});

describe('GET /api/properties/:id', () => {
  it('returns the property enriched with task/visit counts and recent tasks', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken, user: employee } = await createUser({ role: 'employee' });

    const property = await request(app)
      .post('/api/properties')
      .set(...authHeader(adminToken))
      .send({ title: 'Plot 4B', address: 'Gulshan', contactName: 'Rahim', contactPhone: '+8801000000000' });
    const propertyId = property.body.data.property._id;

    const task = await request(app)
      .post('/api/tasks')
      .set(...authHeader(adminToken))
      .send({ title: 'Survey plot', assignedTo: [employee._id.toString()], propertyId });

    await request(app)
      .post(`/api/tasks/${task.body.data.task._id}/visits`)
      .set(...authHeader(empToken))
      .send({ lat: 23.78, lng: 90.27, note: 'Visited' });

    const res = await request(app).get(`/api/properties/${propertyId}`).set(...authHeader(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.data.property.taskCount).toBe(1);
    expect(res.body.data.property.visitCount).toBe(1);
    expect(res.body.data.property.contactName).toBe('Rahim');
    expect(res.body.data.recentTasks).toHaveLength(1);
    expect(res.body.data.recentTasks[0].title).toBe('Survey plot');
  });
});

describe('POST /api/properties/bulk-import', () => {
  it('admin can bulk-import properties, partial success reported per row', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/properties/bulk-import')
      .set(...authHeader(accessToken))
      .send({
        properties: [
          { title: 'Plot 4B', address: 'Gulshan, Dhaka' },
          { title: 'X', address: 'Too short title but this address is fine' }, // title too short
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.data.created).toHaveLength(1);
    expect(res.body.data.failed).toHaveLength(1);
    expect(res.body.data.failed[0].row).toBe(2);
  });

  it('a plain employee cannot bulk-import properties', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/properties/bulk-import')
      .set(...authHeader(accessToken))
      .send({ properties: [{ title: 'Plot 4B', address: 'Gulshan' }] });
    expect(res.status).toBe(403);
  });

  it('a moderator cannot bulk-import properties (admin only)', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app)
      .post('/api/properties/bulk-import')
      .set(...authHeader(accessToken))
      .send({ properties: [{ title: 'Plot 4B', address: 'Gulshan' }] });
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/properties/:id', () => {
  it('updates a property', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await request(app)
      .post('/api/properties')
      .set(...authHeader(accessToken))
      .send({ title: 'Plot 4B', address: 'Gulshan' });

    const res = await request(app)
      .patch(`/api/properties/${created.body.data.property._id}`)
      .set(...authHeader(accessToken))
      .send({ status: 'sold' });
    expect(res.status).toBe(200);
    expect(res.body.data.property.status).toBe('sold');
  });
});

describe('DELETE /api/properties/:id', () => {
  it('deletes a property', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await request(app)
      .post('/api/properties')
      .set(...authHeader(accessToken))
      .send({ title: 'Plot 4B', address: 'Gulshan' });

    const res = await request(app)
      .delete(`/api/properties/${created.body.data.property._id}`)
      .set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});
