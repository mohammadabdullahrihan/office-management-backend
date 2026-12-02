// VAPID is faked as configured and web-push is mocked, only in this file's module registry,
// so the rest of the suite keeps exercising the "push not configured" path (tests/push.test.ts).
import { Types } from 'mongoose';
import { PushSubscription } from '../src/models/PushSubscription';
import { sendPushToUser } from '../src/services/push';

const sendNotification = jest.fn().mockResolvedValue({});

jest.mock('web-push', () => ({
  __esModule: true,
  default: { setVapidDetails: jest.fn(), sendNotification: (...args: unknown[]) => sendNotification(...args) },
  WebPushError: class WebPushError extends Error {
    statusCode = 0;
  },
}));

jest.mock('../src/config/env', () => {
  const actual = jest.requireActual('../src/config/env');
  return {
    ...actual,
    env: { ...actual.env, vapidPublicKey: 'pub', vapidPrivateKey: 'priv' },
    isPushConfigured: () => true,
  };
});

describe('sendPushToUser payload', () => {
  it('carries the notification type so an open tab can refresh the right lists', async () => {
    const userId = new Types.ObjectId();
    await PushSubscription.create({ userId, endpoint: 'https://push.example/live', keys: { p256dh: 'a', auth: 'b' } });

    await sendPushToUser(userId.toString(), { title: 'Task completed', body: 'Rifat finished it', type: 'task_updated' });

    expect(sendNotification).toHaveBeenCalledTimes(1);
    const [subscription, body] = sendNotification.mock.calls[0];
    expect(subscription.endpoint).toBe('https://push.example/live');
    expect(JSON.parse(body)).toEqual({ title: 'Task completed', body: 'Rifat finished it', type: 'task_updated' });
  });
});
