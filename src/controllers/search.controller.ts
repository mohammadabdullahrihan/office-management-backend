import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { Task, ITask } from '../models/Task';
import { User, IUser } from '../models/User';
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
    sendSuccess(res, { tasks: [], users: [] }, 'Search results');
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

  const [tasks, users] = await Promise.all([taskPromise, userPromise]);

  sendSuccess(res, { tasks, users }, 'Search results');
});
