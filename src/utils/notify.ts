import { Types } from 'mongoose';
import { User } from '../models/User';
import { Notification, NotificationType } from '../models/Notification';
import { sendPushToUser } from '../services/push';

export interface NotifyPayload {
  title: string;
  body: string;
  type: NotificationType;
}

/** A user with no `notificationPreferences[type]` set at all — including
 * every user created before this field (or this specific type) existed —
 * must read as "on". Only an explicit `false` turns a type off. */
function isNotificationEnabled(prefs: Partial<Record<string, boolean>> | undefined, type: NotificationType): boolean {
  return prefs?.[type] !== false;
}

/**
 * Central fan-out for "create a Notification row + best-effort push" —
 * every controller/service that notifies users (task assignment, leave
 * review, comment mentions, deadline reminders, ...) should call this
 * instead of touching `Notification.insertMany`/`sendPushToUser` directly.
 * Looks up each recipient's `notificationPreferences[type]` and silently
 * drops anyone who's turned that category off, so callers never need to
 * check preferences themselves.
 */
export async function notifyUsers(
  recipientIds: Iterable<string | Types.ObjectId>,
  payload: NotifyPayload
): Promise<void> {
  const ids = Array.from(new Set(Array.from(recipientIds, (id) => id.toString()))).filter(Boolean);
  if (ids.length === 0) return;

  const recipients = await User.find({ _id: { $in: ids } })
    .select('notificationPreferences')
    .lean();
  const enabledIds = recipients
    .filter((u) => isNotificationEnabled(u.notificationPreferences, payload.type))
    .map((u) => u._id.toString());

  if (enabledIds.length === 0) return;

  await Notification.insertMany(
    enabledIds.map((userId) => ({
      userId,
      title: payload.title,
      body: payload.body,
      type: payload.type,
    }))
  );

  enabledIds.forEach((userId) => {
    sendPushToUser(userId, { title: payload.title, body: payload.body }).catch(() => undefined);
  });
}
