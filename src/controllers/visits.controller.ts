import { Request, Response } from 'express';
import { Visit } from '../models/Visit';
import { Task } from '../models/Task';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { notifyTaskReviewers } from '../utils/notify';
import { assertTaskAccess } from '../utils/scope';
import { CreateVisitInput, UpdateVisitInput } from '../validators/task.validators';

/**
 * Shared guard for update/delete: the visit's own logger may edit it, and so
 * may admin/moderator (team leads correcting a field employee's entry) — but
 * only while the parent task isn't 'done' yet, per product spec (same rule
 * `createVisit` already enforces for adding new visits).
 */
function assertCanMutateVisit(
  actorId: string,
  actorRole: string,
  visitUserId: { toString(): string },
  taskStatus: string,
): void {
  if (taskStatus === 'done') {
    throw ApiError.badRequest('Cannot modify a visit on a task that is already done');
  }
  const isOwner = visitUserId.toString() === actorId;
  const isPrivileged = actorRole === 'admin' || actorRole === 'moderator';
  if (!isOwner && !isPrivileged) {
    throw ApiError.forbidden('You can only edit or delete your own site visits');
  }
}

/** GET /api/tasks/:id/visits */
export const listVisits = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const { page, limit, skip } = getPagination(req);
  const filter = { taskId: req.params.id };

  const [items, total] = await Promise.all([
    Visit.find(filter).sort({ timestamp: -1 }).skip(skip).limit(limit).populate('userId', 'name avatarUrl'),
    Visit.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/**
 * POST /api/tasks/:id/visits — a task may accumulate multiple site visits.
 * Not allowed once the task is marked 'done', per product spec.
 */
export const createVisit = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  if (task.status === 'done') {
    throw ApiError.badRequest('Cannot add a visit to a task that is already done');
  }

  const { lat, lng, address, note, imageUrl, timestamp } = req.body as CreateVisitInput;

  const visit = await Visit.create({
    taskId: task._id,
    userId: req.user!.id,
    lat,
    lng,
    address,
    note,
    imageUrl,
    timestamp: timestamp || new Date(),
    // Inherited, not independently settable — see Visit.ts's propertyId doc
    // comment. Keeps "visits per property" always in sync with the task.
    propertyId: task.propertyId ?? null,
    apartmentRecordId: task.apartmentRecordId ?? null,
  });

  if (req.user!.role === 'employee') {
    await notifyTaskReviewers(task, req.user!.id, (actorName) => ({
      title: 'Site visit report',
      body: `${actorName} logged a site visit on: ${task.title}`,
      type: 'task_updated',
    }));
  }

  await logActivity(req.user!.id, 'task.visit', `Task:${task._id}`, { visitId: visit._id });

  sendSuccess(res, { visit }, 'Visit recorded successfully', 201);
});

/**
 * PATCH /api/tasks/:id/visits/:visitId — fix a mistyped note, wrong photo,
 * or (rarely) a manually-entered pin. Not allowed once the task is 'done'.
 */
export const updateVisit = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const visit = await Visit.findOne({ _id: req.params.visitId, taskId: task._id });
  if (!visit) throw ApiError.notFound('Visit not found');

  assertCanMutateVisit(req.user!.id, req.user!.role, visit.userId, task.status);

  const { lat, lng, address, note, imageUrl } = req.body as UpdateVisitInput;
  if (lat !== undefined) visit.lat = lat;
  if (lng !== undefined) visit.lng = lng;
  if (address !== undefined) visit.address = address;
  if (note !== undefined) visit.note = note;
  if (imageUrl !== undefined) visit.imageUrl = imageUrl ?? undefined;

  await visit.save();

  await logActivity(req.user!.id, 'task.visit_update', `Task:${task._id}`, { visitId: visit._id });

  sendSuccess(res, { visit }, 'Visit updated successfully');
});

/** DELETE /api/tasks/:id/visits/:visitId — not allowed once the task is 'done'. */
export const deleteVisit = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const visit = await Visit.findOne({ _id: req.params.visitId, taskId: task._id });
  if (!visit) throw ApiError.notFound('Visit not found');

  assertCanMutateVisit(req.user!.id, req.user!.role, visit.userId, task.status);

  await visit.deleteOne();

  await logActivity(req.user!.id, 'task.visit_delete', `Task:${task._id}`, { visitId: visit._id });

  sendSuccess(res, {}, 'Visit deleted successfully');
});
