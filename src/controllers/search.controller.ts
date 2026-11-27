import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { Task, ITask } from '../models/Task';
import { User, IUser } from '../models/User';
import { Property, IProperty } from '../models/Property';
import { asyncHandler } from '../utils/asyncHandler';
import { scopeTaskFilter } from '../utils/scope';
import { sendSuccess } from '../utils/ApiResponse';

const SEARCH_LIMIT = 6;

/** Escapes regex special characters so user input can't break/inject the query. */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * GET /api/search?q=... — a small cross-resource search used by the topbar
 * search box. Tasks are scoped exactly like GET /api/tasks (employee: own
 * tasks only, moderator: own team, admin: everyone). Users are only
 * searched for admin/moderator (employees can't see the Users page, so
 * there's nothing useful to link a user result to for them).
 */
export const search = asyncHandler(async (req: Request, res: Response) => {
  const q = String(req.query.q ?? '').trim();
  if (!q) {
    sendSuccess(res, { tasks: [], users: [], properties: [] }, 'Search results');
    return;
  }

  const regex = new RegExp(escapeRegex(q), 'i');

  // Same visibility rules as GET /api/tasks (utils/scope.ts).
  const taskFilter = await scopeTaskFilter(req, { title: regex } as FilterQuery<ITask>);

  const taskPromise = Task.find(taskFilter)
    .sort({ updatedAt: -1 })
    .limit(SEARCH_LIMIT)
    .select('title status priority')
    .lean();

  // A moderator without a team can't search users at all (an unset teamId
  // filter would otherwise match every teamless user).
  const canSearchUsers = req.user!.role === 'admin' || (req.user!.role === 'moderator' && Boolean(req.user!.teamId));
  const userFilter: FilterQuery<IUser> = { $or: [{ name: regex }, { email: regex }] };
  if (req.user!.role === 'moderator') {
    userFilter.teamId = req.user!.teamId;
  }
  const userPromise = canSearchUsers
    ? User.find(userFilter).limit(SEARCH_LIMIT).select('name email role avatarUrl').lean()
    : Promise.resolve([]);

  // Properties have no role-based visibility restriction (see
  // properties.controller.ts's listProperties — every role can list them),
  // so this is a plain regex match on title/address, same shape as tasks.
  const propertyFilter: FilterQuery<IProperty> = { $or: [{ title: regex }, { address: regex }] };
  const propertyPromise = Property.find(propertyFilter)
    .sort({ updatedAt: -1 })
    .limit(SEARCH_LIMIT)
    .select('title address status')
    .lean();

  const [tasks, users, properties] = await Promise.all([taskPromise, userPromise, propertyPromise]);

  sendSuccess(res, { tasks, users, properties }, 'Search results');
});
