import { Request, Response } from 'express';
import { Task } from '../models/Task';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { logActivity } from '../utils/activityLog';
import { assertTaskAccess } from '../utils/scope';
import { AddChecklistItemInput, UpdateChecklistItemInput } from '../validators/task.validators';

/** POST /api/tasks/:id/checklist — {text} */
export const addChecklistItem = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const { text } = req.body as AddChecklistItemInput;

  task.checklist.push({ text, done: false, createdAt: new Date() });
  await task.save();

  const addedItem = task.checklist[task.checklist.length - 1];

  await logActivity(req.user!.id, 'task.checklist_add', `Task:${task._id}`, {
    itemId: addedItem._id,
    text: addedItem.text,
  });

  // See tasks.controller.ts's updateTask populate note — this response
  // patches the frontend's task cache too, same risk of blanking avatars.
  await task.populate('assignedTo', 'name email avatarUrl');

  sendSuccess(res, { task }, 'Checklist item added successfully', 201);
});

/** PATCH /api/tasks/:id/checklist/:itemId — {done?, text?} */
export const updateChecklistItem = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const item = task.checklist.id(req.params.itemId);
  if (!item) throw ApiError.notFound('Checklist item not found');

  const { done, text } = req.body as UpdateChecklistItemInput;
  if (done !== undefined) item.done = done;
  if (text !== undefined) item.text = text;

  await task.save();

  await logActivity(req.user!.id, 'task.checklist_update', `Task:${task._id}`, {
    itemId: item._id,
    text: item.text,
  });

  await task.populate('assignedTo', 'name email avatarUrl');

  sendSuccess(res, { task }, 'Checklist item updated successfully');
});

/** DELETE /api/tasks/:id/checklist/:itemId */
export const deleteChecklistItem = asyncHandler(async (req: Request, res: Response) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw ApiError.notFound('Task not found');
  await assertTaskAccess(task, req);

  const item = task.checklist.id(req.params.itemId);
  if (!item) throw ApiError.notFound('Checklist item not found');

  const { itemId } = req.params;
  const { text } = item;
  item.deleteOne();
  await task.save();

  await logActivity(req.user!.id, 'task.checklist_delete', `Task:${task._id}`, { itemId, text });

  await task.populate('assignedTo', 'name email avatarUrl');

  sendSuccess(res, { task }, 'Checklist item deleted successfully');
});
