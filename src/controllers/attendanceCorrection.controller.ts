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

  if (String(correction.userId) === req.user!.id) {
    throw ApiError.forbidden('You cannot review your own attendance correction request');
  }
  if (req.user!.role === 'moderator') {
    const requester = await User.findById(correction.userId);
    if (!requester || !req.user!.teamId || String(requester.teamId) !== String(req.user!.teamId)) {
      throw ApiError.forbidden('You can only review attendance corrections from your own team');
    }
  }
  // Checked before anything is written: an approved correction must never be applied to the attendance row twice.
  if (correction.status !== 'pending') {
    throw ApiError.conflict(`This request has already been ${correction.status}`);
  }

  // Validate and build the attendance change first (nothing is written yet), so a 400 leaves the request pending.
  let attendance: InstanceType<typeof Attendance> | null = null;
  if (status === 'approved') {
    const { timezone } = await getBusinessCalendar();
    const dayStart = parseRangeParam(correction.date, timezone, 'start')!;
    const dayEnd = parseRangeParam(correction.date, timezone, 'end')!;
    attendance = await Attendance.findOne({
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
  }

  // Atomic claim BEFORE the attendance write: of two simultaneous reviews only one gets past this line,
  // so the attendance row is never written twice.
  const reviewed = await AttendanceCorrectionRequest.findOneAndUpdate(
    { _id: correction._id, status: 'pending' },
    { $set: { status, reviewedBy: new Types.ObjectId(req.user!.id) } },
    { new: true }
  );
  if (!reviewed) throw ApiError.conflict('This request has already been reviewed');

  if (attendance) {
    try {
      await attendance.save();
    } catch (err) {
      // Give the request back so it can be reviewed again instead of staying "approved" with nothing applied.
      await AttendanceCorrectionRequest.updateOne(
        { _id: reviewed._id, status },
        { $set: { status: 'pending', reviewedBy: null } }
      );
      throw err;
    }
  }

  await notifyUsers([reviewed.userId], {
    title: `Attendance correction ${status}`,
    body: `Your attendance correction request for ${reviewed.date} was ${status}.`,
    type: 'attendance_correction_status',
  });

  await logActivity(req.user!.id, 'attendance.correction_review', `AttendanceCorrectionRequest:${reviewed._id}`, {
    status,
  });

  await reviewed.populate('userId', 'name avatarUrl');

  sendSuccess(res, { correctionRequest: reviewed }, `Attendance correction request ${status}`);
});
