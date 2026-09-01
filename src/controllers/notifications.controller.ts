import { Request, Response } from 'express';
import { Notification } from '../models/Notification';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';

/** GET /api/notifications — current user's notifications, newest first. */
export const listNotifications = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: Record<string, unknown> = { userId: req.user!.id };
  if (req.query.readStatus !== undefined) {
    filter.readStatus = req.query.readStatus === 'true';
  }

  const [items, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Notification.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** PATCH /api/notifications/:id/read */
export const markNotificationRead = asyncHandler(async (req: Request, res: Response) => {
  const notification = await Notification.findById(req.params.id);
  if (!notification) throw ApiError.notFound('Notification not found');

  if (String(notification.userId) !== req.user!.id) {
    throw ApiError.forbidden('You can only manage your own notifications');
  }

  notification.readStatus = true;
  await notification.save();

  sendSuccess(res, { notification }, 'Notification marked as read');
});
