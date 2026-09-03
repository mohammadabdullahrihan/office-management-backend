import request from 'supertest';
import { app, createUser, authHeader } from './helpers';

async function createTaskAs(token: string, overrides: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/tasks')
    .set(...authHeader(token))
    .send({ title: 'Survey Plot 4B foundation', ...overrides });
}

describe('GET /api/search', () => {
  it('returns empty results for a blank query', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/search?q=').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ tasks: [], users: [], properties: [] });
  });

  it('finds a task by a partial, case-insensitive title match', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    await createTaskAs(accessToken);
    const res = await request(app).get('/api/search?q=plot 4b').set(...authHeader(accessToken));
    expect(res.body.data.tasks).toHaveLength(1);
  });

  it('scopes task results to only what an employee is assigned to', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { user: emp, accessToken: empToken } = await createUser({ role: 'employee' });
    await createTaskAs(adminToken); // not assigned to emp
    await createTaskAs(adminToken, { assignedTo: [emp._id.toString()] });

    const res = await request(app).get('/api/search?q=survey').set(...authHeader(empToken));
    expect(res.body.data.tasks).toHaveLength(1);
  });

  it('never returns user results to a plain employee', async () => {
    const { accessToken: empToken } = await createUser({ role: 'employee', name: 'Findable Person' });
    const res = await request(app).get('/api/search?q=findable').set(...authHeader(empToken));
    expect(res.body.data.users).toEqual([]);
  });

  it('returns matching users for an admin', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    await createUser({ role: 'employee', name: 'Rashida Khatun' });

    const res = await request(app).get('/api/search?q=rashida').set(...authHeader(adminToken));
    expect(res.body.data.users).toHaveLength(1);
    expect(res.body.data.users[0].name).toBe('Rashida Khatun');
  });

  it('finds a property by a partial, case-insensitive title or address match, for any role', async () => {
    const { accessToken: adminToken } = await createUser({ role: 'admin' });
    const { accessToken: empToken } = await createUser({ role: 'employee' });
    await request(app)
      .post('/api/properties')
      .set(...authHeader(adminToken))
      .send({ title: 'Plot 4B', address: 'Gulshan, Dhaka' });

    const byTitle = await request(app).get('/api/search?q=plot 4b').set(...authHeader(empToken));
    expect(byTitle.body.data.properties).toHaveLength(1);

    const byAddress = await request(app).get('/api/search?q=gulshan').set(...authHeader(empToken));
    expect(byAddress.body.data.properties).toHaveLength(1);
  });

  it('does not choke on regex metacharacters in the query', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app).get('/api/search?q=' + encodeURIComponent('a(b)[c]*+?')).set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});
