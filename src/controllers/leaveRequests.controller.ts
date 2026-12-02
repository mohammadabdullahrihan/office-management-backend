import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { LeaveRequest, ILeaveRequest } from '../models/LeaveRequest';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { myTeamMemberIds } from '../utils/scope';
import { notifyUsers, notifyRequestReviewers } from '../utils/notify';
import { computeLeaveBalance } from '../utils/leaveBalance';
import { CreateLeaveRequestInput, ReviewLeaveRequestInput } from '../validators/attendance.validators';

/** POST /api/leave-requests — any authenticated user requests leave for themselves. */
export const createLeaveRequest = asyncHandler(async (req: Request, res: Response) => {
  const { startDate, endDate, reason, type } = req.body as CreateLeaveRequestInput;

  if (endDate < startDate) {
    throw ApiError.badRequest('endDate cannot be before startDate');
  }

  // Inclusive overlap with any of this user's pending or approved leave.
  const overlapping = await LeaveRequest.exists({
    userId: req.user!.id,
    status: { $in: ['pending', 'approved'] },
    startDate: { $lte: endDate },
    endDate: { $gte: startDate },
  });
  if (overlapping) {
    throw ApiError.conflict('These dates overlap an existing pending or approved leave request');
  }

  const leaveRequest = await LeaveRequest.create({
    userId: req.user!.id,
    startDate,
    endDate,
    reason,
    type,
    status: 'pending',
  });

  await notifyRequestReviewers(req.user!.id, (name) => ({
    title: 'Leave request',
    body: `${name} requested leave${type ? ` (${type})` : ''} and is waiting for approval.`,
    type: 'leave_status',
  }));

  await logActivity(req.user!.id, 'leave.request', `LeaveRequest:${leaveRequest._id}`);

  sendSuccess(res, { leaveRequest }, 'Leave request submitted successfully', 201);
});

/**
 * GET /api/leave-requests
 * - admin: all requests
 * - moderator: requests from their own team
 * - employee: only their own requests
 */
export const listLeaveRequests = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<ILeaveRequest> = {};

  if (req.user!.role === 'employee') {
    filter.userId = req.user!.id;
  } else if (req.user!.role === 'moderator') {
    filter.userId = { $in: await myTeamMemberIds(req) };
  } else if (req.query.userId) {
    filter.userId = req.query.userId;
  }

  if (req.query.status) filter.status = req.query.status;

  const [items, total] = await Promise.all([
    LeaveRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('userId', 'name avatarUrl'),
    LeaveRequest.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** PATCH /api/leave-requests/:id — approve/reject, admin & moderator only. */
export const reviewLeaveRequest = asyncHandler(async (req: Request, res: Response) => {
  const { status } = req.body as ReviewLeaveRequestInput;

  const leaveRequest = await LeaveRequest.findById(req.params.id);
  if (!leaveRequest) throw ApiError.notFound('Leave request not found');

  if (String(leaveRequest.userId) === req.user!.id) {
    throw ApiError.forbidden('You cannot review your own leave request');
  }
  if (req.user!.role === 'moderator') {
    const requester = await User.findById(leaveRequest.userId);
    if (!requester || !req.user!.teamId || String(requester.teamId) !== String(req.user!.teamId)) {
      throw ApiError.forbidden('You can only review leave requests from your own team');
    }
  }
  if (leaveRequest.status !== 'pending') {
    throw ApiError.conflict(`This request has already been ${leaveRequest.status}`);
  }

  // Atomic claim: only one of two simultaneous reviews can move the request out of `pending`.
  const reviewed = await LeaveRequest.findOneAndUpdate(
    { _id: leaveRequest._id, status: 'pending' },
    { $set: { status, reviewedBy: new Types.ObjectId(req.user!.id) } },
    { new: true }
  );
  if (!reviewed) throw ApiError.conflict('This request has already been reviewed');

  await notifyUsers([reviewed.userId], {
    title: `Leave request ${status}`,
    body: `Your leave request from ${reviewed.startDate.toDateString()} to ${reviewed.endDate.toDateString()} was ${status}.`,
    type: 'leave_status',
  });

  await logActivity(req.user!.id, 'leave.review', `LeaveRequest:${reviewed._id}`, { status });

  // Not currently read by the frontend (it just invalidates and refetches
  // the populated list), but populate anyway — same latent trap as the
  // tasks controller's unpopulated-response bug if a future caller ever
  // reads this response directly instead of refetching.
  await reviewed.populate('userId', 'name avatarUrl');

  sendSuccess(res, { leaveRequest: reviewed }, `Leave request ${status}`);
});

/**
 * DELETE /api/leave-requests/:id — the requester withdraws their own
 * request while it's still pending. Reviewed requests are part of the
 * record and can't be removed.
 */
export const cancelLeaveRequest = asyncHandler(async (req: Request, res: Response) => {
  const leaveRequest = await LeaveRequest.findById(req.params.id);
  if (!leaveRequest) throw ApiError.notFound('Leave request not found');
  if (String(leaveRequest.userId) !== req.user!.id) {
    throw ApiError.forbidden('You can only cancel your own leave requests');
  }
  if (leaveRequest.status !== 'pending') {
    throw ApiError.conflict(`This request has already been ${leaveRequest.status} and can no longer be cancelled`);
  }

  await leaveRequest.deleteOne();
  await logActivity(req.user!.id, 'leave.cancel', `LeaveRequest:${leaveRequest._id}`);

  sendSuccess(res, {}, 'Leave request cancelled');
});

/**
 * GET /api/leave-requests/balance/:target — `:target` is either the literal
 * "me" or another user's id (admin: anyone; moderator: only their own team).
 * A plain employee may only ever resolve their own balance.
 */
export const getLeaveBalance = asyncHandler(async (req: Request, res: Response) => {
  const targetUserId = req.params.target === 'me' ? req.user!.id : req.params.target;

  if (targetUserId !== req.user!.id) {
    if (req.user!.role === 'employee') {
      throw ApiError.forbidden('You can only view your own leave balance');
    }
    if (req.user!.role === 'moderator') {
      const target = await User.findById(targetUserId);
      if (!target || String(target.teamId) !== String(req.user!.teamId)) {
        throw ApiError.forbidden('You can only view leave balances within your own team');
      }
    }
  }

  const balance = await computeLeaveBalance(targetUserId);
  sendSuccess(res, { balance }, 'Leave balance fetched');
});
