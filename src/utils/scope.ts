import { Request } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { User } from '../models/User';
import { ITask } from '../models/Task';
import { ApiError } from './ApiError';

/**
 * Row-level scoping — the application-layer equivalent of RLS. Every
 * controller that reads or writes another user's data goes through these
 * helpers so the rules live in one place (see docs/05_Schema.md §4):
 *   admin     → everything
 *   moderator → users whose teamId === their own teamId (+ themselves)
 *   employee  → only themselves / tasks they're assigned to
 */

/**
 * Ids of every user in `teamId`. A null/undefined team yields an empty list —
 * never `User.find({ teamId: undefined })`, which Mongoose turns into `{}`
 * and would match every user in the database.
 */
export async function teamMemberIds(teamId: string | null | undefined): Promise<Types.ObjectId[]> {
  if (!teamId) return [];
  return User.find({ teamId }).distinct('_id');
}

/** The caller's own team members (empty for a moderator with no team). */
export function myTeamMemberIds(req: Request): Promise<Types.ObjectId[]> {
  return teamMemberIds(req.user!.teamId);
}

/** Throws 403 unless the caller may see/act on `userId`'s records. */
export async function assertUserInScope(req: Request, userId: string, message = 'You can only access your own team’s data'): Promise<void> {
  const { role, id, teamId } = req.user!;
  if (role === 'admin' || userId === id) return;
  if (role === 'moderator' && teamId) {
    const target = await User.findById(userId).select('teamId').lean();
    if (target && String(target.teamId) === String(teamId)) return;
  }
  throw ApiError.forbidden(message);
}

/**
 * Task access: admin always; employee when assigned; moderator when they
 * created the task or at least one assignee is on their team. Call it with
 * the *unpopulated* task (populated `assignedTo` entries are objects).
 */
export async function assertTaskAccess(task: ITask, req: Request): Promise<void> {
  const { role, id, teamId } = req.user!;
  if (role === 'admin') return;

  const assigneeIds = task.assignedTo.map((a) => String(a));
  if (role === 'employee') {
    if (assigneeIds.includes(id)) return;
    throw ApiError.forbidden('You do not have access to this task');
  }

  if (String(task.createdBy) === id || assigneeIds.includes(id)) return;
  if (teamId && assigneeIds.length > 0) {
    const inTeam = await User.exists({ _id: { $in: assigneeIds }, teamId });
    if (inTeam) return;
  }
  throw ApiError.forbidden('You can only access tasks for your own team');
}

/** Adds the caller's task visibility constraint to a Task filter (mutates and returns it). */
export async function scopeTaskFilter(req: Request, filter: FilterQuery<ITask>): Promise<FilterQuery<ITask>> {
  const { role, id } = req.user!;
  if (role === 'employee') {
    filter.assignedTo = id;
  } else if (role === 'moderator') {
    const memberIds = await myTeamMemberIds(req);
    const visibility = [{ assignedTo: { $in: memberIds } }, { createdBy: new Types.ObjectId(id) }];
    filter.$and = [...(filter.$and ?? []), { $or: visibility }];
  }
  return filter;
}

/**
 * Validates that every id in `userIds` is an active user the caller may
 * assign work to (moderator: own team only). Throws 400 listing the bad ids.
 */
export async function assertAssignable(req: Request, userIds: string[]): Promise<void> {
  if (userIds.length === 0) return;
  const unique = Array.from(new Set(userIds.map(String)));
  const invalidFormat = unique.filter((u) => !Types.ObjectId.isValid(u));
  if (invalidFormat.length > 0) {
    throw ApiError.badRequest('Invalid assignee id(s)', invalidFormat.map((u) => ({ path: 'assignedTo', message: u })));
  }
  const isModerator = req.user!.role === 'moderator';
  const filter: FilterQuery<unknown> = { _id: { $in: unique }, status: 'active' };
  if (isModerator) filter.teamId = req.user!.teamId;
  const found =
    isModerator && !req.user!.teamId ? [] : (await User.find(filter).distinct('_id')).map(String);
  const invalid = unique.filter((u) => !found.includes(u));
  if (invalid.length > 0) {
    throw ApiError.badRequest(
      isModerator
        ? 'You can only assign active members of your own team'
        : 'Some assignees do not exist or are inactive',
      invalid.map((u) => ({ path: 'assignedTo', message: u }))
    );
  }
}
