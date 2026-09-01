import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { Task, ITask } from '../models/Task';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { Notification } from '../models/Notification';
import { sendPushToUser } from '../services/push';
import { CreateTaskInput, UpdateTaskInput } from '../validators/task.validators';

/**
 * GET /api/tasks (query: status, assignee, teamId)
 * - admin: all tasks
 * - moderator: tasks involving their own team's members
 * - employee: only tasks assigned to them
 */
export const listTasks = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<ITask> = {};

  if (req.query.status) filter.status = req.query.status;
  if (req.query.assignee) filter.assignedTo = req.query.assignee;

  let teamId = req.query.teamId as string | undefined;
  if (req.user!.role === 'moderator') {
    teamId = req.user!.teamId || teamId;
  }
  if (teamId) {
    const teamUserIds = await User.find({ teamId }).distinct('_id');
    filter.assignedTo = { $in: teamUserIds };
  }

  if (req.user!.role === 'employee') {
    filter.assignedTo = req.user!.id;
  }

  const [items, total] = await Promise.all([
    Task.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('assignedTo', 'name email avatarUrl'),
    Task.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** GET /api/tasks/:id */
export const getTask = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id).populate('assignedTo', 'name email avatarUrl');
  if (!task) throw ApiError.notFound('Task not found');
  assertTaskAccess(task, req);
  sendSuccess(res, { task }, 'Task fetched');
});

/** POST /api/tasks — admin & moderator can create; assigns to given users. */
export const createTask = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as CreateTaskInput;

  const task = await Task.create({
    ...body,
    createdBy: req.user!.id,
  });

  if (body.assignedTo.length > 0) {
    const title = 'New task assigned';
    const notificationBody = `You have been assigned to: ${task.title}`;
    await Notification.insertMany(
      body.assignedTo.map((userId) => ({
        userId,
        title,
        body: notificationBody,
        type: 'task_assigned' as const,
      }))
    );
    body.assignedTo.forEach((userId) => {
      sendPushToUser(userId, { title, body: notificationBody }).catch(() => undefined);
    });
  }

  await logActivity(req.user!.id, 'task.create', `Task:${task._id}`, { title: task.title });

  // Populate before responding — the frontend renders assignee avatars
  // straight off this response (as well as off the list endpoint), so an
  // unpopulated assignedTo here would silently blank them out.
  await task.populate('assignedTo', 'name email avatarUrl');

  sendSuccess(res, { task }, 'Task created successfully', 201);
});

/** PATCH /api/tasks/:id */
export const updateTask = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as UpdateTaskInput;
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  assertTaskAccess(task, req);

  const previousAssignees = task.assignedTo.map((id) => id.toString());

  if (body.title !== undefined) task.title = body.title;
  if (body.description !== undefined) task.description = body.description;
  if (body.status !== undefined) task.status = body.status;
  if (body.priority !== undefined) task.priority = body.priority;
  if (body.deadline !== undefined) task.deadline = body.deadline;
  if (body.tags !== undefined) task.tags = body.tags;
  if (body.attachments !== undefined) task.attachments = body.attachments;
  if (body.assignedTo !== undefined) {
    task.assignedTo = body.assignedTo.map((id) => new Types.ObjectId(id));
  }

  await task.save();

  const newAssignees = task.assignedTo
    .map((id) => id.toString())
    .filter((id) => !previousAssignees.includes(id));
  if (newAssignees.length > 0) {
    const title = 'New task assigned';
    const notificationBody = `You have been assigned to: ${task.title}`;
    await Notification.insertMany(
      newAssignees.map((userId) => ({
        userId,
        title,
        body: notificationBody,
        type: 'task_assigned' as const,
      }))
    );
    newAssignees.forEach((userId) => {
      sendPushToUser(userId, { title, body: notificationBody }).catch(() => undefined);
    });
  }

  await logActivity(req.user!.id, 'task.update', `Task:${task._id}`, { fields: Object.keys(body) });

  // See createTask's populate note — this response feeds the frontend's
  // task-cache patch (TaskDetailDrawer's syncTaskCache), so an unpopulated
  // assignedTo here would blank out assignee avatars after every edit.
  await task.populate('assignedTo', 'name email avatarUrl');

  sendSuccess(res, { task }, 'Task updated successfully');
});

/** DELETE /api/tasks/:id — admin & moderator only (enforced at route level). */
export const deleteTask = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  assertTaskAccess(task, req);

  await task.deleteOne();

  await logActivity(req.user!.id, 'task.delete', `Task:${req.params.id}`);

  sendSuccess(res, {}, 'Task deleted successfully');
});

/**
 * Throws 403 if an employee tries to access a task not assigned to them.
 * Reused by any sub-resource controller (comments, visits, checklist) that
 * needs the same "can this user touch this task" check as `updateTask`.
 */
export function assertTaskAccess(task: ITask, req: Request): void {
  if (req.user!.role === 'employee') {
    const isAssigned = task.assignedTo.some((id) => id.toString() === req.user!.id);
    if (!isAssigned) {
      throw ApiError.forbidden('You do not have access to this task');
    }
  }
}
