import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { Task, ITask } from '../models/Task';
import { ActivityLog } from '../models/ActivityLog';
import { TaskComment } from '../models/TaskComment';
import { Visit } from '../models/Visit';
import { CrmApartmentRecord } from '../models/CrmApartmentRecord';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { notifyUsers, notifyTaskReviewers } from '../utils/notify';
import { advanceRecurrence } from '../utils/recurrence';
import { getBusinessCalendar } from '../utils/businessTime';
import { CreateTaskInput, UpdateTaskInput } from '../validators/task.validators';
import { assertAssignable, assertTaskAccess, scopeTaskFilter, teamMemberIds } from '../utils/scope';

/** Fields an assigned employee may change on their own task (everything else is admin/moderator-only). */
const EMPLOYEE_EDITABLE_TASK_FIELDS = new Set<keyof UpdateTaskInput>(['status', 'attachments']);

/**
 * What a task response shows of its linked CRM apartment (P6-9): enough for a field employee to know where to
 * go, never the owner, phone or price (those stay admin / moderator only, on /apartments).
 */
export const TASK_APARTMENT_SELECT = 'kind location area floor unit';

/** 400 unless `id` is a CRM apartment that exists and has not been deleted in the CRM. */
async function assertApartmentLinkable(id: string): Promise<void> {
  const found = await CrmApartmentRecord.exists({ _id: id, removed: false });
  if (!found) throw ApiError.badRequest('Apartment not found', [{ path: 'apartmentRecordId', message: id }]);
}

/** 400 when the task would end up linked to both a property and an apartment. */
function assertSingleLink(propertyId: unknown, apartmentRecordId: unknown): void {
  if (propertyId && apartmentRecordId) {
    throw ApiError.badRequest('A task can be linked to a property or to an apartment, not both', [
      { path: 'apartmentRecordId', message: 'Clear propertyId to link an apartment' },
    ]);
  }
}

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
  // Instances generated from a recurring template — see Task.ts's
  // `recurringParentId` doc comment. Used by the frontend's "generated
  // instances" history list on a template task's detail drawer.
  if (req.query.recurringParentId) filter.recurringParentId = req.query.recurringParentId;

  // Admin-only team filter; a moderator is always pinned to their own team
  // by scopeTaskFilter below, whatever ?teamId= says.
  if (req.user!.role === 'admin' && req.query.teamId) {
    const teamUserIds = await teamMemberIds(String(req.query.teamId));
    filter.$and = [{ assignedTo: { $in: teamUserIds } }];
  }

  await scopeTaskFilter(req, filter);

  const [items, total] = await Promise.all([
    Task.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('assignedTo', 'name email avatarUrl')
      .populate('apartmentRecordId', TASK_APARTMENT_SELECT),
    Task.countDocuments(filter),
  ]);

  // Comment/visit counts — the Kanban board used to have no signal at all
  // that a card had any comments or site visits behind it without opening
  // it. Two aggregations across this page's task ids (not one per task) so
  // this stays cheap regardless of page size.
  const taskIds = items.map((t) => t._id);
  const [commentCounts, visitCounts] = await Promise.all([
    TaskComment.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { taskId: { $in: taskIds } } },
      { $group: { _id: '$taskId', count: { $sum: 1 } } },
    ]),
    Visit.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { taskId: { $in: taskIds } } },
      { $group: { _id: '$taskId', count: { $sum: 1 } } },
    ]),
  ]);
  const commentCountMap = new Map(commentCounts.map((c) => [c._id.toString(), c.count]));
  const visitCountMap = new Map(visitCounts.map((c) => [c._id.toString(), c.count]));

  const itemsWithCounts = items.map((task) => ({
    ...task.toObject(),
    commentsCount: commentCountMap.get(task._id.toString()) ?? 0,
    visitsCount: visitCountMap.get(task._id.toString()) ?? 0,
  }));

  sendPaginated(res, { items: itemsWithCounts, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** GET /api/tasks/:id */
export const getTask = asyncHandler(async (req: Request, res: Response) => {
  // Access-check on the *unpopulated* doc, then populate — assertTaskAccess
  // compares `assignedTo` entries via `.toString()` against `req.user.id`
  // (a plain hex string). Populating first turns each entry into a full
  // User document, whose `.toString()` is `[object Object]`, not its id —
  // that would make every employee fail this check, always 403, even on a
  // task genuinely assigned to them.
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);
  await task.populate([
    { path: 'assignedTo', select: 'name email avatarUrl' },
    { path: 'apartmentRecordId', select: TASK_APARTMENT_SELECT },
  ]);
  sendSuccess(res, { task }, 'Task fetched');
});

/** POST /api/tasks — admin & moderator can create; assigns to given users. */
export const createTask = asyncHandler(async (req: Request, res: Response) => {
  const { recurrence, ...body } = req.body as CreateTaskInput;
  await assertAssignable(req, body.assignedTo);
  assertSingleLink(body.propertyId, body.apartmentRecordId);
  if (body.apartmentRecordId) await assertApartmentLinkable(body.apartmentRecordId);

  const task = await Task.create({
    ...body,
    createdBy: req.user!.id,
    // `recurrence` (if given) arrives without `nextRunAt` — the client only
    // picks frequency/interval/endDate, the first occurrence is always "one
    // interval from now" rather than something the client could submit as
    // an arbitrary/stale date.
    recurrence: recurrence
      ? { ...recurrence, nextRunAt: advanceRecurrence(new Date(), recurrence.frequency, recurrence.interval, (await getBusinessCalendar()).timezone) }
      : undefined,
  });

  if (body.assignedTo.length > 0) {
    await notifyUsers(body.assignedTo, {
      title: 'New task assigned',
      body: `You have been assigned to: ${task.title}`,
      type: 'task_assigned',
    });
  }

  await logActivity(req.user!.id, 'task.create', `Task:${task._id}`, { title: task.title });

  // Populate before responding — the frontend renders assignee avatars
  // straight off this response (as well as off the list endpoint), so an
  // unpopulated assignedTo here would silently blank them out.
  await task.populate([
    { path: 'assignedTo', select: 'name email avatarUrl' },
    { path: 'apartmentRecordId', select: TASK_APARTMENT_SELECT },
  ]);

  sendSuccess(res, { task }, 'Task created successfully', 201);
});

/** PATCH /api/tasks/:id */
export const updateTask = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as UpdateTaskInput;
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  if (req.user!.role === 'employee') {
    const forbidden = (Object.keys(body) as (keyof UpdateTaskInput)[]).filter(
      (field) => body[field] !== undefined && !EMPLOYEE_EDITABLE_TASK_FIELDS.has(field)
    );
    if (forbidden.length > 0) {
      throw ApiError.forbidden(`You can only update the status and attachments of your task (not: ${forbidden.join(', ')})`);
    }
  }
  if (body.assignedTo !== undefined) {
    // Only newly added assignees need checking — keeping an existing
    // (possibly since-deactivated) assignee on the task must not block an edit.
    const existing = task.assignedTo.map(String);
    await assertAssignable(req, body.assignedTo.filter((id) => !existing.includes(String(id))));
  }

  const previousAssignees = task.assignedTo.map((id) => id.toString());
  const previousStatus = task.status;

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
  if (body.propertyId !== undefined) {
    task.propertyId = body.propertyId ? new Types.ObjectId(body.propertyId) : null;
  }
  if (body.apartmentRecordId !== undefined) {
    // Only a newly chosen apartment must still exist: a task may keep one that was later deleted in the CRM.
    if (body.apartmentRecordId && String(task.apartmentRecordId ?? '') !== body.apartmentRecordId) {
      await assertApartmentLinkable(body.apartmentRecordId);
    }
    task.apartmentRecordId = body.apartmentRecordId ? new Types.ObjectId(body.apartmentRecordId) : null;
  }
  assertSingleLink(task.propertyId, task.apartmentRecordId);

  await task.save();

  const newAssignees = task.assignedTo
    .map((id) => id.toString())
    .filter((id) => !previousAssignees.includes(id));
  if (newAssignees.length > 0) {
    await notifyUsers(newAssignees, {
      title: 'New task assigned',
      body: `You have been assigned to: ${task.title}`,
      type: 'task_assigned',
    });
  }

  // An employee submitting work (moving it to review/done) must reach the
  // people who review it; before this nobody was told, so submitted work sat
  // unnoticed until someone opened the board.
  if (
    req.user!.role === 'employee' &&
    task.status !== previousStatus &&
    (task.status === 'review' || task.status === 'done')
  ) {
    const submittedAs = task.status === 'review' ? 'submitted for review' : 'marked as done';
    await notifyTaskReviewers(task, req.user!.id, (actorName) => ({
      title: task.status === 'review' ? 'Task submitted for review' : 'Task completed',
      body: `${actorName} ${submittedAs}: ${task.title}`,
      type: 'task_updated',
    }));
  }

  // The other direction: an admin or moderator moving someone's task (sent
  // back to In progress, approved to Done) must reach the assignees. Newly
  // added assignees already got "New task assigned", so skip them.
  if (req.user!.role !== 'employee' && task.status !== previousStatus) {
    const toTell = task.assignedTo.map(String).filter((id) => id !== req.user!.id && previousAssignees.includes(id));
    await notifyUsers(toTell, {
      title: 'Task status changed',
      body: `"${task.title}" was moved to ${task.status.replace('_', ' ')}.`,
      type: 'task_updated',
    });
  }

  await logActivity(req.user!.id, 'task.update', `Task:${task._id}`, { fields: Object.keys(body) });

  // See createTask's populate note — this response feeds the frontend's
  // task-cache patch (TaskDetailDrawer's syncTaskCache), so an unpopulated
  // assignedTo here would blank out assignee avatars after every edit.
  await task.populate([
    { path: 'assignedTo', select: 'name email avatarUrl' },
    { path: 'apartmentRecordId', select: TASK_APARTMENT_SELECT },
  ]);

  sendSuccess(res, { task }, 'Task updated successfully');
});

/** DELETE /api/tasks/:id — admin & moderator only (enforced at route level). */
export const deleteTask = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  // Comments and visits have no meaning without their task — remove them too
  // rather than leaving orphans that still count toward reports.
  await Promise.all([TaskComment.deleteMany({ taskId: task._id }), Visit.deleteMany({ taskId: task._id })]);
  await task.deleteOne();

  await logActivity(req.user!.id, 'task.delete', `Task:${req.params.id}`);

  sendSuccess(res, {}, 'Task deleted successfully');
});

/**
 * GET /api/tasks/:id/activity — chronological "who changed what" timeline
 * for one task, sourced from the same ActivityLog rows every controller in
 * this app already writes via `logActivity()` (task.create/update/delete,
 * task.comment, task.visit*, checklist add/update/delete). Nothing new is
 * logged here — this just surfaces what was already being recorded, scoped
 * to `target: "Task:<id>"` and newest-first.
 */
export const listTaskActivity = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const { page, limit, skip } = getPagination(req);
  const filter = { target: `Task:${task._id}` };

  const [items, total] = await Promise.all([
    ActivityLog.find(filter).sort({ timestamp: -1 }).skip(skip).limit(limit).populate('actorId', 'name avatarUrl'),
    ActivityLog.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

// Re-exported for the sub-resource controllers (comments, visits, checklist)
// that historically imported it from here. The implementation lives in
// utils/scope.ts alongside the other row-scoping helpers.
export { assertTaskAccess };
