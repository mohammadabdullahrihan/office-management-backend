import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { Attendance, IAttendance } from '../models/Attendance';
import { Settings } from '../models/Settings';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { CheckInInput, CheckOutInput } from '../validators/attendance.validators';
import { getWorkingHours, timeOnDate } from '../utils/workingHours';
import { distanceMeters } from '../utils/geo';

/** POST /api/attendance/check-in */
export const checkIn = asyncHandler(async (req: Request, res: Response) => {
  const { type, location } = req.body as CheckInInput;

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  const existing = await Attendance.findOne({
    userId: req.user!.id,
    checkIn: { $gte: startOfDay, $lte: endOfDay },
    checkOut: null,
  });
  if (existing) {
    throw ApiError.conflict('You already have an open check-in for today');
  }

  // Geofence enforcement — only for "office" check-ins. "field" check-ins
  // are, by definition, expected to happen away from the office (a site
  // visit), so they're never distance-checked. Skipped entirely when no
  // Settings doc exists yet (admin hasn't configured office location) or
  // the client didn't send a location (e.g. geolocation permission denied
  // — checkInLocation is optional, and we don't want to hard-block on that).
  if (type === 'office' && location) {
    const settings = await Settings.findOne().lean();
    if (settings?.officeLocation) {
      const distance = distanceMeters(location, settings.officeLocation);
      if (distance > settings.geofenceRadiusMeters) {
        throw ApiError.badRequest(
          `You're ${Math.round(distance)}m from the office — outside the ${settings.geofenceRadiusMeters}m check-in radius. Switch to "Field" if you're at a site visit.`,
        );
      }
    }
  }

  const now = new Date();
  const { start } = await getWorkingHours();
  const status = now > timeOnDate(now, start) ? 'late' : 'present';

  const attendance = await Attendance.create({
    userId: req.user!.id,
    type,
    checkIn: now,
    checkInLocation: location,
    status,
  });

  await logActivity(req.user!.id, 'attendance.checkin', `Attendance:${attendance._id}`, { type });

  sendSuccess(res, { attendance }, 'Checked in successfully', 201);
});

/** POST /api/attendance/check-out */
export const checkOut = asyncHandler(async (req: Request, res: Response) => {
  const { location } = req.body as CheckOutInput;

  const attendance = await Attendance.findOne({
    userId: req.user!.id,
    checkOut: null,
  }).sort({ checkIn: -1 });

  if (!attendance) {
    throw ApiError.badRequest('No open check-in found to check out from');
  }

  const now = new Date();
  attendance.checkOut = now;
  attendance.checkOutLocation = location;
  const { end } = await getWorkingHours();
  if (now < timeOnDate(now, end)) {
    attendance.status = 'early_checkout';
  }

  await attendance.save();

  await logActivity(req.user!.id, 'attendance.checkout', `Attendance:${attendance._id}`);

  sendSuccess(res, { attendance }, 'Checked out successfully');
});

/** GET /api/attendance (query: userId, from, to) */
export const listAttendance = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<IAttendance> = {};

  if (req.user!.role === 'employee') {
    filter.userId = req.user!.id;
  } else if (req.query.userId) {
    filter.userId = req.query.userId;
  }

  if (req.query.from || req.query.to) {
    const range: { $gte?: Date; $lte?: Date } = {};
    if (req.query.from) range.$gte = new Date(String(req.query.from));
    if (req.query.to) range.$lte = new Date(String(req.query.to));
    filter.checkIn = range;
  }

  const [items, total] = await Promise.all([
    Attendance.find(filter).sort({ checkIn: -1 }).skip(skip).limit(limit).populate('userId', 'name avatarUrl'),
    Attendance.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/**
 * GET /api/attendance/live — today's field check-ins with a location, for
 * the Live Map. Only field-type check-ins carry a meaningful GPS pin (office
 * check-ins just plot the fixed office location, which isn't useful on a
 * "where is everyone right now" map). Admin sees everyone; moderator is
 * scoped to their own team. This is a point-in-time snapshot (their location
 * at check-in), not continuous tracking — see plan.md 2.1 for why the web
 * app can't do true background GPS.
 */
export const listLiveLocations = asyncHandler(async (req: Request, res: Response) => {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  const filter: FilterQuery<IAttendance> = {
    type: 'field',
    checkIn: { $gte: startOfDay, $lte: endOfDay },
    checkInLocation: { $ne: null },
  };

  if (req.user!.role === 'moderator') {
    const teamUserIds = await User.find({ teamId: req.user!.teamId }).distinct('_id');
    filter.userId = { $in: teamUserIds };
  }

  const records = await Attendance.find(filter).sort({ checkIn: -1 }).populate('userId', 'name avatarUrl');

  sendSuccess(
    res,
    records.map((r) => ({
      _id: r._id,
      user: r.userId,
      location: r.checkInLocation,
      checkIn: r.checkIn,
      checkOut: r.checkOut,
      onSite: !r.checkOut,
    })),
    'Live locations fetched'
  );
});
