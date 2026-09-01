import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { ActivityLog, IActivityLog } from '../models/ActivityLog';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated } from '../utils/ApiResponse';
import { getPagination } from '../utils/pagination';
import { describeAction, describeTarget } from '../utils/activityLabels';

/**
 * GET /api/activity-logs — admin-only audit trail browser (query: actorId,
 * action, target, from, to). `action`/`target` use a case-insensitive
 * "starts with" match so `action=task.` finds every task.* event and
 * `target=Task:507f...` finds one specific record's history — the same
 * `target` format every controller already writes via `logActivity()`
 * (e.g. `Task:<id>`, `Attendance:<id>`, `User:<id>`). Each returned row also
 * carries `label`/`targetLabel` — the same plain-English phrasing the
 * Overview dashboard's Recent Activity feed uses (see utils/activityLabels.ts)
 * — so the frontend never has to show a raw action code or a Mongo ObjectId
 * to a non-technical admin. The raw `action`/`target` stay in the response
 * too, for anyone who does want to filter/inspect by them.
 */
export const listActivityLogs = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const { actorId, action, target, from, to } = req.query as {
    actorId?: string;
    action?: string;
    target?: string;
    from?: string;
    to?: string;
  };

  const filter: FilterQuery<IActivityLog> = {};
  if (actorId) filter.actorId = actorId;
  if (action) filter.action = { $regex: `^${escapeRegex(action)}`, $options: 'i' };
  if (target) filter.target = { $regex: `^${escapeRegex(target)}`, $options: 'i' };
  if (from || to) {
    const range: { $gte?: Date; $lte?: Date } = {};
    if (from) range.$gte = new Date(from);
    if (to) range.$lte = new Date(to);
    filter.timestamp = range;
  }

  await sendLabeledActivityLogs(res, filter, page, limit, skip);
});

/**
 * GET /api/activity-logs/me — any authenticated role: the caller's own
 * activity, same shape/labeling as listActivityLogs but with no admin gate
 * and no way to see anyone else's — backs Profile's "My Recent Activity"
 * card. `req.user.id` always wins over any `actorId` query param, exactly
 * so a non-admin can never widen this into someone else's history.
 */
export const listMyActivity = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  await sendLabeledActivityLogs(res, { actorId: req.user!.id }, page, limit, skip);
});

async function sendLabeledActivityLogs(
  res: Response,
  filter: FilterQuery<IActivityLog>,
  page: number,
  limit: number,
  skip: number,
): Promise<void> {
  const [logs, total] = await Promise.all([
    ActivityLog.find(filter).sort({ timestamp: -1 }).skip(skip).limit(limit).populate('actorId', 'name avatarUrl email').lean(),
    ActivityLog.countDocuments(filter),
  ]);

  const items = logs.map((log) => {
    const meta = (log.meta ?? {}) as Record<string, unknown>;
    return {
      ...log,
      label: describeAction(log.action, meta),
      targetLabel: describeTarget(log.target, meta),
    };
  });

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
}

/** Escapes regex metacharacters so query params can't break the `$regex` filter above. */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
