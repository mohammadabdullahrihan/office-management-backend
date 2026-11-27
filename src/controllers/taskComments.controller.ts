import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { TaskComment } from '../models/TaskComment';
import { Task, ITask } from '../models/Task';
import { User } from '../models/User';
import { Notification } from '../models/Notification';
import { sendPushToUser } from '../services/push';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { assertTaskAccess } from '../utils/scope';
import { CreateCommentInput } from '../validators/task.validators';

/**
 * Keeps only mentions of active users who can actually open this task
 * (admins, assignees, the creator, moderators of an assignee's team), minus
 * the author. Anyone else would get a notification for a task they can't see.
 */
async function mentionableUserIds(task: ITask, requested: string[], authorId: string): Promise<string[]> {
  const ids = Array.from(new Set(requested.map(String))).filter((id) => id !== authorId && Types.ObjectId.isValid(id));
  if (ids.length === 0) return [];
  const assigneeIds = task.assignedTo.map(String);
  const assigneeTeamIds = await User.find({ _id: { $in: assigneeIds }, teamId: { $ne: null } }).distinct('teamId');
  const allowed = await User.find({
    _id: { $in: ids },
    status: 'active',
    $or: [
      { role: 'admin' },
      { _id: { $in: [...assigneeIds, String(task.createdBy)] } },
      { role: 'moderator', teamId: { $in: assigneeTeamIds } },
    ],
  }).distinct('_id');
  return allowed.map(String);
}

/** GET /api/tasks/:id/comments */
export const listComments = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const { page, limit, skip } = getPagination(req);
  const filter = { taskId: req.params.id };

  const [items, total] = await Promise.all([
    TaskComment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('userId', 'name avatarUrl'),
    TaskComment.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** POST /api/tasks/:id/comments */
export const createComment = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const { text, mentions: requestedMentions } = req.body as CreateCommentInput;
  const mentions = await mentionableUserIds(task, requestedMentions, req.user!.id);

  const comment = await TaskComment.create({
    taskId: task._id,
    userId: req.user!.id,
    text,
    mentions,
  });

  if (mentions.length > 0) {
    const title = 'You were mentioned in a comment';
    const notificationBody = `On task "${task.title}": ${text.slice(0, 140)}`;
    await Notification.insertMany(
      mentions.map((userId) => ({
        userId,
        title,
        body: notificationBody,
        type: 'comment_mention' as const,
      }))
    );
    mentions.forEach((userId) => {
      sendPushToUser(userId, { title, body: notificationBody }).catch(() => undefined);
    });
  }

  await logActivity(req.user!.id, 'task.comment', `Task:${task._id}`, { commentId: comment._id });

  sendSuccess(res, { comment }, 'Comment added successfully', 201);
});
