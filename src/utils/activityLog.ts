import { Types } from 'mongoose';
import { ActivityLog } from '../models/ActivityLog';
import { isDbConnected } from '../config/db';

/**
 * Writes an audit-trail entry to the ActivityLog collection. Fails silently
 * (logs to console) so that logging never breaks the primary request flow.
 */
export async function logActivity(
  actorId: string | Types.ObjectId,
  action: string,
  target: string,
  meta: Record<string, unknown> = {}
): Promise<void> {
  if (!isDbConnected()) return;
  try {
    await ActivityLog.create({ actorId, action, target, meta, timestamp: new Date() });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[activityLog] Failed to write activity log:', (error as Error).message);
  }
}
