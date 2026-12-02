import webpush, { WebPushError } from 'web-push';
import { env, isPushConfigured } from '../config/env';
import { PushSubscription } from '../models/PushSubscription';

let hasWarned = false;
let configured = false;

/**
 * Configures the `web-push` module with this server's VAPID keys at module
 * load. Mirrors the graceful-degrade pattern used for MONGODB_URI in
 * src/config/db.ts / src/middleware/requireDb.ts: if VAPID_PUBLIC_KEY /
 * VAPID_PRIVATE_KEY aren't set, we log a warning once and every exported
 * function below becomes a safe no-op instead of crashing the server.
 */
if (isPushConfigured()) {
  webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);
  configured = true;
} else if (!hasWarned) {
  // eslint-disable-next-line no-console
  console.warn(
    '[push] WARNING: VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY are not set. Web Push delivery is disabled ' +
      '(GET /api/push/vapid-public-key will respond 503, and sendPushToUser() is a no-op) until configured.'
  );
  hasWarned = true;
}

/** Whether web-push is configured and able to send. Used by the controller for the 503 case. */
export function isPushEnabled(): boolean {
  return configured;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Notification type; the service worker forwards it to open tabs so they can refresh the right lists. */
  type?: string;
}

/**
 * Sends a web push notification to every subscription on file for a user.
 * Best-effort: never throws past its own boundary — one bad/expired
 * subscription is caught, cleaned up (410/404), and skipped, never blocking
 * the others or bubbling up to whatever called it (the caller should also
 * treat this as fire-and-forget, see call sites in controllers/reminders.ts).
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  if (!configured) return;

  try {
    const subscriptions = await PushSubscription.find({ userId });
    if (subscriptions.length === 0) return;

    const body = JSON.stringify({ title: payload.title, body: payload.body, type: payload.type });

    await Promise.all(
      subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
            },
            body
          );
        } catch (error) {
          const statusCode = error instanceof WebPushError ? error.statusCode : undefined;
          if (statusCode === 404 || statusCode === 410) {
            // Subscription is expired/gone — clean it up rather than retry forever.
            await PushSubscription.deleteOne({ _id: sub._id }).catch(() => undefined);
          } else {
            // eslint-disable-next-line no-console
            console.error('[push] Failed to deliver notification:', (error as Error).message);
          }
        }
      })
    );
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[push] sendPushToUser failed:', (error as Error).message);
  }
}
