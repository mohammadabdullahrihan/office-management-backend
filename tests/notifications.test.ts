import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { Notification } from '../src/models/Notification';

describe('GET /api/notifications', () => {
  it('only returns the signed-in user’s own notifications', async () => {
    const { user: userA, accessToken: tokenA } = await createUser();
    const { user: userB } = await createUser();
    await Notification.create({ userId: userA._id, title: 'For A', body: 'body', type: 'general' });
    await Notification.create({ userId: userB._id, title: 'For B', body: 'body', type: 'general' });

    const res = await request(app).get('/api/notifications').set(...authHeader(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].title).toBe('For A');
  });

  it('filters by readStatus', async () => {
    const { user, accessToken } = await createUser();
    await Notification.create({ userId: user._id, title: 'Unread', body: 'b', type: 'general', readStatus: false });
    await Notification.create({ userId: user._id, title: 'Read', body: 'b', type: 'general', readStatus: true });

    const res = await request(app).get('/api/notifications?readStatus=false').set(...authHeader(accessToken));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].title).toBe('Unread');
  });
});

describe('PATCH /api/notifications/:id/read', () => {
  it('marks the caller’s own notification as read', async () => {
    const { user, accessToken } = await createUser();
    const notif = await Notification.create({ userId: user._id, title: 'Ping', body: 'b', type: 'general' });

    const res = await request(app).patch(`/api/notifications/${notif._id}/read`).set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.notification.readStatus).toBe(true);
  });

  it('403s marking someone else’s notification as read', async () => {
    const { accessToken } = await createUser();
    const { user: other } = await createUser();
    const notif = await Notification.create({ userId: other._id, title: 'Not yours', body: 'b', type: 'general' });

    const res = await request(app).patch(`/api/notifications/${notif._id}/read`).set(...authHeader(accessToken));
    expect(res.status).toBe(403);
  });

  it('404s a nonexistent notification', async () => {
    const { accessToken } = await createUser();
    const res = await request(app).patch('/api/notifications/507f1f77bcf86cd799439011/read').set(...authHeader(accessToken));
    expect(res.status).toBe(404);
  });
});
