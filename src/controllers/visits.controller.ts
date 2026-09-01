import { Request, Response } from 'express';
import { Visit } from '../models/Visit';
import { Task } from '../models/Task';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { CreateVisitInput } from '../validators/task.validators';

/** GET /api/tasks/:id/visits */
export const listVisits = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');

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
  });

  await logActivity(req.user!.id, 'task.visit', `Task:${task._id}`, { visitId: visit._id });

  sendSuccess(res, { visit }, 'Visit recorded successfully', 201);
});
