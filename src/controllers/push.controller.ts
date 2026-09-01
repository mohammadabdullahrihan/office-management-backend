import { Request, Response } from 'express';
import { PushSubscription } from '../models/PushSubscription';
import { env } from '../config/env';
import { isPushEnabled } from '../services/push';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';

/**
 * GET /api/push/vapid-public-key — any authenticated role. The frontend
 * needs this to call `PushManager.subscribe()`. Mirrors the graceful-degrade
 * 503 pattern used by requireDb: push isn't wired to auth/db availability,
 * it's its own optional feature, so it gets its own guard here rather than
 * a shared middleware.
 */
export const getVapidPublicKey = asyncHandler(async (_req: Request, res: Response) => {
  if (!isPushEnabled()) {
    throw ApiError.serviceUnavailable(
      'Web Push is not configured. Set VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY to enable this feature.'
    );
  }
  sendSuccess(res, { publicKey: env.vapidPublicKey }, 'VAPID public key fetched');
});

interface SubscribeBody {
  endpoint?: string;
  keys?: { p256dh?: string; auth?: string };
}

/**
 * POST /api/push/subscribe — authenticated. Body is the raw browser
 * `PushSubscription` shape (`{endpoint, keys: {p256dh, auth}}`). Upserts by
 * `endpoint` so a re-subscribe (e.g. after clearing site data) replaces the
 * old row instead of duplicating.
 */
export const subscribe = asyncHandler(async (req: Request, res: Response) => {
  const { endpoint, keys } = req.body as SubscribeBody;

  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    throw ApiError.badRequest('endpoint and keys.p256dh/keys.auth are required');
  }

  const subscription = await PushSubscription.findOneAndUpdate(
    { endpoint },
    { userId: req.user!.id, endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  sendSuccess(res, { subscription }, 'Push subscription saved', 201);
});

/**
 * DELETE /api/push/subscribe — authenticated. Body `{endpoint}`. No-op
 * success if it's already gone (called both from an explicit "disable push"
 * action and when the browser reports the subscription as expired) — never
 * 404s on that.
 */
export const unsubscribe = asyncHandler(async (req: Request, res: Response) => {
  const { endpoint } = req.body as { endpoint?: string };

  if (!endpoint) {
    throw ApiError.badRequest('endpoint is required');
  }

  await PushSubscription.deleteOne({ endpoint, userId: req.user!.id });

  sendSuccess(res, {}, 'Push subscription removed');
});
