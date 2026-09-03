import { Request, Response } from 'express';
import { TaskComment } from '../models/TaskComment';
import { Task } from '../models/Task';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { notifyUsers } from '../utils/notify';
import { assertTaskAccess } from './tasks.controller';
import { CreateCommentInput } from '../validators/task.validators';

/** GET /api/tasks/:id/comments */
export const listComments = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  assertTaskAccess(task, req);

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
  assertTaskAccess(task, req);

  const { text, mentions } = req.body as CreateCommentInput;

  const comment = await TaskComment.create({
    taskId: task._id,
    userId: req.user!.id,
    text,
    mentions,
  });

  if (mentions.length > 0) {
    await notifyUsers(mentions, {
      title: 'You were mentioned in a comment',
      body: `On task "${task.title}": ${text.slice(0, 140)}`,
      type: 'comment_mention',
    });
  }

  await logActivity(req.user!.id, 'task.comment', `Task:${task._id}`, { commentId: comment._id });

  sendSuccess(res, { comment }, 'Comment added successfully', 201);
});
