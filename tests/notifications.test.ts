import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { Notification } from '../src/models/Notification';
import { notifyUsers } from '../src/utils/notify';
import { User } from '../src/models/User';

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

describe('notifyUsers() — notification preferences', () => {
  it('does not create a Notification row for a muted type', async () => {
    const { user } = await createUser();
    await User.findByIdAndUpdate(user._id, { notificationPreferences: { task_assigned: false } });

    await notifyUsers([user._id], { title: 'Assigned', body: 'body', type: 'task_assigned' });

    const notifs = await Notification.find({ userId: user._id, type: 'task_assigned' });
    expect(notifs).toHaveLength(0);
  });

  it('still notifies for a type the user has not muted', async () => {
    const { user } = await createUser();
    await User.findByIdAndUpdate(user._id, { notificationPreferences: { task_assigned: false } });

    await notifyUsers([user._id], { title: 'Mentioned', body: 'body', type: 'comment_mention' });

    const notifs = await Notification.find({ userId: user._id, type: 'comment_mention' });
    expect(notifs).toHaveLength(1);
  });

  it('defaults to enabled for a user with no notificationPreferences set at all', async () => {
    const { user } = await createUser();

    await notifyUsers([user._id], { title: 'Assigned', body: 'body', type: 'task_assigned' });

    const notifs = await Notification.find({ userId: user._id, type: 'task_assigned' });
    expect(notifs).toHaveLength(1);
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
