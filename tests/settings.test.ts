import request from 'supertest';
import { app, createUser, authHeader } from './helpers';

describe('GET /api/settings', () => {
  it('returns sane defaults when no Settings document exists yet', async () => {
    const { accessToken } = await createUser();
    const res = await request(app).get('/api/settings').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.settings).toEqual(
      expect.objectContaining({ geofenceRadiusMeters: 150, workingHours: { start: '09:00', end: '18:00' } }),
    );
  });

  it('is readable by any authenticated role, including employee', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/settings').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
  });
});

describe('PATCH /api/settings', () => {
  it('admin can update settings (upserts the singleton on first write)', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .patch('/api/settings')
      .set(...authHeader(accessToken))
      .send({ geofenceRadiusMeters: 250, workingHours: { start: '08:30', end: '17:30' } });
    expect(res.status).toBe(200);
    expect(res.body.data.settings.geofenceRadiusMeters).toBe(250);

    const refetched = await request(app).get('/api/settings').set(...authHeader(accessToken));
    expect(refetched.body.data.settings.geofenceRadiusMeters).toBe(250);
    expect(refetched.body.data.settings.workingHours.start).toBe('08:30');
  });

  it('rejects a non-admin', async () => {
    const { accessToken } = await createUser({ role: 'moderator' });
    const res = await request(app)
      .patch('/api/settings')
      .set(...authHeader(accessToken))
      .send({ geofenceRadiusMeters: 300 });
    expect(res.status).toBe(403);
  });

  it('rejects a malformed working-hours value', async () => {
    const { accessToken } = await createUser({ role: 'admin' });
    const res = await request(app)
      .patch('/api/settings')
      .set(...authHeader(accessToken))
      .send({ workingHours: { start: '9am', end: '18:00' } });
    expect(res.status).toBe(400);
  });
});
