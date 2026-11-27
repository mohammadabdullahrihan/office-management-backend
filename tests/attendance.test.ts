import request from 'supertest';
import { app, createUser, createTeam, authHeader } from './helpers';
import { Settings } from '../src/models/Settings';
import { Notification } from '../src/models/Notification';

const OFFICE = { lat: 23.7808, lng: 90.2792 };
// ~600m from OFFICE — well outside a 150m geofence, close enough it isn't a
// different city (keeps the test's intent obvious: "just outside the fence").
const NEARBY_OUTSIDE_FENCE = { lat: 23.7860, lng: 90.2792 };

/**
 * Working-hours window chosen so neither "late" (checkIn.controller.ts:
 * late iff now > start) nor "early" (checkOut: early iff now < end) ever
 * triggers during a normal test run — start is late in the day, end is
 * early in the day, on purpose. Isolates geofence/RBAC/scoping assertions
 * from the wall-clock-dependent status logic tested explicitly above.
 */
async function seedNeverLateSettings() {
  await Settings.create({
    officeLocation: OFFICE,
    geofenceRadiusMeters: 150,
    workingHours: { start: '23:58', end: '00:02' },
  });
}

describe('POST /api/attendance/check-in — geofence', () => {
  it('allows an office check-in inside the geofence radius', async () => {
    await seedNeverLateSettings();
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'office', location: OFFICE });
    expect(res.status).toBe(201);
    expect(res.body.data.attendance.status).toBe('present');
  });

  it('rejects an office check-in outside the geofence radius', async () => {
    await seedNeverLateSettings();
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'office', location: NEARBY_OUTSIDE_FENCE });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/outside/i);
  });

  it('never geofence-checks a "field" check-in, even far from the office', async () => {
    await seedNeverLateSettings();
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'field', location: { lat: 24.9, lng: 91.8 } }); // Sylhet — nowhere near Dhaka
    expect(res.status).toBe(201);
  });

  it('refuses an office check-in with no location — the geofence cannot be verified', async () => {
    await seedNeverLateSettings();
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'office' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/location is required/i);
  });

  it('still allows a field check-in with no location (permission denied on the client)', async () => {
    await seedNeverLateSettings();
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'field' });
    expect(res.status).toBe(201);
  });

  it('rejects a second open check-in on the same day (conflict)', async () => {
    await seedNeverLateSettings();
    const { accessToken } = await createUser();
    await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'office', location: OFFICE });

    const res = await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'office', location: OFFICE });
    expect(res.status).toBe(409);
  });

  it('accepts an optional selfieUrl on check-in', async () => {
    await seedNeverLateSettings();
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'office', location: OFFICE, selfieUrl: 'https://example.com/selfie.jpg' });
    expect(res.status).toBe(201);
    expect(res.body.data.attendance.selfieUrl).toBe('https://example.com/selfie.jpg');
  });
});

describe('POST /api/attendance/check-out', () => {
  it('rejects checkout with no open check-in', async () => {
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/attendance/check-out')
      .set(...authHeader(accessToken));
    expect(res.status).toBe(400);
  });

  it('flags early_checkout and notifies the team moderator + admins (not the employee)', async () => {
    // end: '23:58' — "now" is always before that in a normal test run, so
    // checkout is deterministically "early".
    await Settings.create({ officeLocation: OFFICE, geofenceRadiusMeters: 150, workingHours: { start: '00:01', end: '23:58' } });

    const { user: admin } = await createUser({ role: 'admin' });
    const { user: moderator } = await createUser({ role: 'moderator' });
    const team = await createTeam(moderator._id.toString());
    const { user: employee, accessToken: empToken } = await createUser({ role: 'employee', teamId: team._id.toString() });

    await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(empToken))
      .send({ type: 'office', location: OFFICE });

    const res = await request(app)
      .post('/api/attendance/check-out')
      .set(...authHeader(empToken))
      .send({ location: OFFICE });

    expect(res.status).toBe(200);
    expect(res.body.data.attendance.status).toBe('early_checkout');

    // Recipients are the team's moderator + every active admin, never the
    // employee themself — see notifyEarlyCheckout in attendance.controller.ts.
    const earlyCheckoutNotifs = await Notification.find({ title: 'Early check-out' });
    const recipientIds = earlyCheckoutNotifs.map((n) => n.userId.toString());
    expect(recipientIds).toContain(moderator._id.toString());
    expect(recipientIds).toContain(admin._id.toString());
    expect(recipientIds).not.toContain(employee._id.toString());
  });

  it('does not flag early_checkout when checking out after working hours end', async () => {
    // start '23:58' -> check-in is never "late" in a normal test run;
    // end '00:02' -> check-out is never "early" either. Isolates this test
    // from the early-checkout path so status should simply stay 'present'.
    await Settings.create({ officeLocation: OFFICE, geofenceRadiusMeters: 150, workingHours: { start: '23:58', end: '00:02' } });
    const { accessToken } = await createUser();
    await request(app)
      .post('/api/attendance/check-in')
      .set(...authHeader(accessToken))
      .send({ type: 'office', location: OFFICE });

    const res = await request(app)
      .post('/api/attendance/check-out')
      .set(...authHeader(accessToken))
      .send({ location: OFFICE });
    expect(res.body.data.attendance.status).toBe('present');
  });
});

describe('GET /api/attendance — role scoping', () => {
  it('scopes an employee to only their own records', async () => {
    await seedNeverLateSettings();
    const { accessToken: empA } = await createUser({ role: 'employee' });
    const { accessToken: empB } = await createUser({ role: 'employee' });

    await request(app).post('/api/attendance/check-in').set(...authHeader(empA)).send({ type: 'office', location: OFFICE });
    await request(app).post('/api/attendance/check-in').set(...authHeader(empB)).send({ type: 'office', location: OFFICE });

    const res = await request(app).get('/api/attendance').set(...authHeader(empA));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('lets an admin see everyone’s records', async () => {
    await seedNeverLateSettings();
    const { accessToken: admin } = await createUser({ role: 'admin' });
    const { accessToken: emp } = await createUser({ role: 'employee' });
    await request(app).post('/api/attendance/check-in').set(...authHeader(emp)).send({ type: 'office', location: OFFICE });

    const res = await request(app).get('/api/attendance').set(...authHeader(admin));
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
  });
});

describe('GET /api/attendance/live', () => {
  it('rejects a plain employee (admin/moderator only)', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const res = await request(app).get('/api/attendance/live').set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('returns today’s field check-ins for an admin', async () => {
    await seedNeverLateSettings();
    const { accessToken: admin } = await createUser({ role: 'admin' });
    const { accessToken: emp } = await createUser({ role: 'employee' });
    await request(app).post('/api/attendance/check-in').set(...authHeader(emp)).send({ type: 'field', location: OFFICE });

    const res = await request(app).get('/api/attendance/live').set(...authHeader(admin));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].onSite).toBe(true);
  });
});

describe('GET /api/attendance/route', () => {
  it('lets an employee fetch their own route with check-in as the first point', async () => {
    await seedNeverLateSettings();
    const { accessToken } = await createUser({ role: 'employee' });
    await request(app).post('/api/attendance/check-in').set(...authHeader(accessToken)).send({ type: 'field', location: OFFICE });

    const res = await request(app).get('/api/attendance/route').set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.points.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.points[0].kind).toBe('check_in');
  });

  it('forbids an employee from viewing someone else’s route', async () => {
    const { accessToken } = await createUser({ role: 'employee' });
    const { user: other } = await createUser({ role: 'employee' });
    const res = await request(app)
      .get(`/api/attendance/route?userId=${other._id.toString()}`)
      .set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });
});
