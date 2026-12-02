import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { AttendanceCorrectionRequest, IAttendanceCorrectionRequest } from '../models/AttendanceCorrectionRequest';
import { Attendance } from '../models/Attendance';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { notifyUsers, notifyRequestReviewers } from '../utils/notify';
import { myTeamMemberIds } from '../utils/scope';
import { getBusinessCalendar, parseRangeParam } from '../utils/businessTime';
import {
  CreateAttendanceCorrectionInput,
  ReviewAttendanceCorrectionInput,
} from '../validators/attendanceCorrection.validators';

/** POST /api/attendance-corrections — any authenticated user requests a correction for themselves. */
export const createCorrectionRequest = asyncHandler(async (req: Request, res: Response) => {
  const { date, type, requestedCheckIn, requestedCheckOut, reason } = req.body as CreateAttendanceCorrectionInput;

  const correctionRequest = await AttendanceCorrectionRequest.create({
    userId: req.user!.id,
    date,
    type,
    requestedCheckIn,
    requestedCheckOut,
    reason,
    status: 'pending',
  });

  await notifyRequestReviewers(req.user!.id, (name) => ({
    title: 'Attendance correction request',
    body: `${name} asked to correct their attendance for ${date}.`,
    type: 'attendance_correction_status',
  }));

  await logActivity(req.user!.id, 'attendance.correction_request', `AttendanceCorrectionRequest:${correctionRequest._id}`);

  sendSuccess(res, { correctionRequest }, 'Attendance correction request submitted successfully', 201);
});

/**
 * GET /api/attendance-corrections
 * - admin: all requests
 * - moderator: requests from their own team
 * - employee: only their own requests
 */
export const listCorrectionRequests = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<IAttendanceCorrectionRequest> = {};

  if (req.user!.role === 'employee') {
    filter.userId = req.user!.id;
  } else if (req.user!.role === 'moderator') {
    // myTeamMemberIds is [] for a moderator with no team; `{ teamId: null }` would match every team-less user.
    filter.userId = { $in: await myTeamMemberIds(req) };
  } else if (req.query.userId) {
    filter.userId = req.query.userId;
  }

  if (req.query.status) filter.status = req.query.status;

  const [items, total] = await Promise.all([
    AttendanceCorrectionRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('userId', 'name avatarUrl'),
    AttendanceCorrectionRequest.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/**
 * PATCH /api/attendance-corrections/:id — approve/reject, admin & moderator
 * only. Approving applies the requested check-in/check-out time(s) to the
 * Attendance record for that user+date (creating one if none exists yet, as
 * long as a check-in time was requested — there's no sensible Attendance
 * record to create from a check-out time alone).
 */
export const reviewCorrectionRequest = asyncHandler(async (req: Request, res: Response) => {
  const { status } = req.body as ReviewAttendanceCorrectionInput;

  const correction = await AttendanceCorrectionRequest.findById(req.params.id);
  if (!correction) throw ApiError.notFound('Attendance correction request not found');

  if (req.user!.role === 'moderator') {
    const requester = await User.findById(correction.userId);
    if (!requester || !req.user!.teamId || String(requester.teamId) !== String(req.user!.teamId)) {
      throw ApiError.forbidden('You can only review attendance corrections from your own team');
    }
  }

  if (status === 'approved') {
    const { timezone } = await getBusinessCalendar();
    const dayStart = parseRangeParam(correction.date, timezone, 'start')!;
    const dayEnd = parseRangeParam(correction.date, timezone, 'end')!;
    let attendance = await Attendance.findOne({
      userId: correction.userId,
      checkIn: { $gte: dayStart, $lte: dayEnd },
    });

    if (!attendance && !correction.requestedCheckIn) {
      throw ApiError.badRequest(
        'No existing attendance record for this date — a requested check-in time is required to create one'
      );
    }

    if (!attendance) {
      attendance = new Attendance({
        userId: correction.userId,
        type: correction.type,
        checkIn: correction.requestedCheckIn!,
      });
    } else if (correction.requestedCheckIn) {
      attendance.checkIn = correction.requestedCheckIn;
    }
    if (correction.requestedCheckOut) attendance.checkOut = correction.requestedCheckOut;
    // A corrected record is, by definition, no longer late/early — the
    // admin/moderator just confirmed the real times.
    attendance.status = 'present';
    await attendance.save();
  }

  correction.status = status;
  correction.reviewedBy = new Types.ObjectId(req.user!.id);
  await correction.save();

  await notifyUsers([correction.userId], {
    title: `Attendance correction ${status}`,
    body: `Your attendance correction request for ${correction.date} was ${status}.`,
    type: 'attendance_correction_status',
  });

  await logActivity(req.user!.id, 'attendance.correction_review', `AttendanceCorrectionRequest:${correction._id}`, {
    status,
  });

  await correction.populate('userId', 'name avatarUrl');

  sendSuccess(res, { correctionRequest: correction }, `Attendance correction request ${status}`);
});
