import { Request, Response } from 'express';
import { TaskTemplate } from '../models/TaskTemplate';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { CreateTaskTemplateInput, UpdateTaskTemplateInput } from '../validators/taskTemplate.validators';

/**
 * GET /api/task-templates — admin & moderator only (management tool, not a
 * per-employee resource). Templates are org-wide, not team-scoped, since any
 * moderator/admin creating a task may want to reuse any template.
 */
export const listTaskTemplates = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);

  const [items, total] = await Promise.all([
    TaskTemplate.find().sort({ name: 1 }).skip(skip).limit(limit),
    TaskTemplate.countDocuments(),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** POST /api/task-templates */
export const createTaskTemplate = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as CreateTaskTemplateInput;

  const template = await TaskTemplate.create({ ...body, createdBy: req.user!.id });

  await logActivity(req.user!.id, 'tasktemplate.create', `TaskTemplate:${template._id}`, { name: template.name });

  sendSuccess(res, { template }, 'Template created successfully', 201);
});

/** PATCH /api/task-templates/:id */
export const updateTaskTemplate = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as UpdateTaskTemplateInput;
  const template = await TaskTemplate.findById(req.params.id);
  if (!template) throw ApiError.notFound('Template not found');

  if (body.name !== undefined) template.name = body.name;
  if (body.title !== undefined) template.title = body.title;
  if (body.description !== undefined) template.description = body.description;
  if (body.priority !== undefined) template.priority = body.priority;
  if (body.tags !== undefined) template.tags = body.tags;
  if (body.checklist !== undefined) template.checklist = body.checklist;

  await template.save();

  await logActivity(req.user!.id, 'tasktemplate.update', `TaskTemplate:${template._id}`, { fields: Object.keys(body) });

  sendSuccess(res, { template }, 'Template updated successfully');
});

/** DELETE /api/task-templates/:id */
export const deleteTaskTemplate = asyncHandler(async (req: Request, res: Response) => {
  const template = await TaskTemplate.findById(req.params.id);
  if (!template) throw ApiError.notFound('Template not found');

  await template.deleteOne();

  await logActivity(req.user!.id, 'tasktemplate.delete', `TaskTemplate:${req.params.id}`);

  sendSuccess(res, {}, 'Template deleted successfully');
});
