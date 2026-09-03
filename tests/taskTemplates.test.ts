import request from 'supertest';
import { app, createUser, authHeader } from './helpers';

describe('POST /api/task-templates', () => {
  it('admin can create a template', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .post('/api/task-templates')
      .set(...authHeader(accessToken))
      .send({ name: 'Foundation survey', title: 'Survey plot foundation', checklist: [{ text: 'Check rebar' }] });
    expect(res.status).toBe(201);
    expect(res.body.data.template.name).toBe('Foundation survey');
    expect(res.body.data.template.checklist).toHaveLength(1);
  });

  it('moderator can create a template', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app)
      .post('/api/task-templates')
      .set(...authHeader(accessToken))
      .send({ name: 'Weekly check-in', title: 'Weekly client check-in' });
    expect(res.status).toBe(201);
  });

  it('a plain employee cannot create a template', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app)
      .post('/api/task-templates')
      .set(...authHeader(accessToken))
      .send({ name: 'X', title: 'Y' });
    expect(res.status).toBe(403);
  });
});

describe('GET /api/task-templates', () => {
  it('lists templates for moderator/admin', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await request(app).post('/api/task-templates').set(...authHeader(accessToken)).send({ name: 'Template A', title: 'Template A' });
    await request(app).post('/api/task-templates').set(...authHeader(accessToken)).send({ name: 'Template B', title: 'Template B' });

    const res = await request(app).get('/api/task-templates').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });

  it('a plain employee cannot list templates', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/task-templates').set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/task-templates/:id', () => {
  it('updates a template', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await request(app)
      .post('/api/task-templates')
      .set(...authHeader(accessToken))
      .send({ name: 'Original', title: 'Original' });

    const res = await request(app)
      .patch(`/api/task-templates/${created.body.data.template._id}`)
      .set(...authHeader(accessToken))
      .send({ name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(res.body.data.template.name).toBe('Renamed');
  });
});

describe('DELETE /api/task-templates/:id', () => {
  it('deletes a template', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const created = await request(app)
      .post('/api/task-templates')
      .set(...authHeader(accessToken))
      .send({ name: 'ToDelete', title: 'ToDelete' });

    const res = await request(app)
      .delete(`/api/task-templates/${created.body.data.template._id}`)
      .set(...authHeader(accessToken));
    expect(res.status).toBe(200);

    const list = await request(app).get('/api/task-templates').set(...authHeader(accessToken));
    expect(list.body.data).toHaveLength(0);
  });
});
