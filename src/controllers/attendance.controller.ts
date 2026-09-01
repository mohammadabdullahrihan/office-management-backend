import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { Attendance, IAttendance } from '../models/Attendance';
import { Settings } from '../models/Settings';
import { User } from '../models/User';
import { Team } from '../models/Team';
import { Visit } from '../models/Visit';
import { Notification } from '../models/Notification';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { sendPushToUser } from '../services/push';
import { CheckInInput, CheckOutInput } from '../validators/attendance.validators';
import { getWorkingHours, timeOnDate } from '../utils/workingHours';
import { distanceMeters } from '../utils/geo';

/** POST /api/attendance/check-in */
export const checkIn = asyncHandler(async (req: Request, res: Response) => {
  const { type, location, selfieUrl } = req.body as CheckInInput;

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
    selfieUrl,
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
  const isEarly = now < timeOnDate(now, end);
  if (isEarly) {
    attendance.status = 'early_checkout';
  }

  await attendance.save();

  await logActivity(req.user!.id, 'attendance.checkout', `Attendance:${attendance._id}`);

  // Mirrors the late-check-in alert in reminders.ts, but fires immediately
  // (checkout is a one-time event, not a state a cron tick needs to poll
  // for) rather than on a schedule — the employee's moderator + all admins
  // get notified the moment an early checkout happens.
  if (isEarly) {
    await notifyEarlyCheckout(req.user!.id);
  }

  sendSuccess(res, { attendance }, 'Checked out successfully');
});

async function notifyEarlyCheckout(userId: string): Promise<void> {
  const employee = await User.findById(userId).select('name teamId').lean();
  if (!employee) return;

  const recipientIds = new Set<string>((await User.find({ role: 'admin', status: 'active' }).distinct('_id')).map((id: Types.ObjectId) => id.toString()));

  if (employee.teamId) {
    const team = await Team.findById(employee.teamId).select('moderatorId').lean();
    if (team?.moderatorId) recipientIds.add(team.moderatorId.toString());
  }
  // Don't notify the employee about their own checkout.
  recipientIds.delete(userId);
  if (recipientIds.size === 0) return;

  const title = 'Early check-out';
  const body = `${employee.name as string} checked out early today.`;
  const ids = Array.from(recipientIds);

  await Notification.insertMany(ids.map((id) => ({ userId: id, title, body, type: 'checkin_reminder' as const })));
  ids.forEach((id) => {
    sendPushToUser(id, { title, body }).catch(() => undefined);
  });
}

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

/**
 * GET /api/attendance/route?userId=&date=YYYY-MM-DD — one employee's day
 * "route": their field check-in pin, every site visit they logged (across
 * any task) in timestamp order, and their check-out pin, for the Live Map's
 * route-history overlay. This is a *reconstruction* from point-in-time
 * events, not continuous GPS breadcrumbs (see plan.md 2.1 — the browser
 * can't do true background tracking), so consecutive points can be far
 * apart in time; the map draws a straight line between them, which is an
 * approximation, not a real path. `date` defaults to today; admin can view
 * anyone, moderator only their own team, employee only themself.
 */
export const getUserRoute = asyncHandler(async (req: Request, res: Response) => {
  const targetUserId = (req.query.userId as string | undefined) || req.user!.id;

  if (req.user!.role === 'employee' && targetUserId !== req.user!.id) {
    throw ApiError.forbidden('You can only view your own route');
  }
  if (req.user!.role === 'moderator' && targetUserId !== req.user!.id) {
    const target = await User.findById(targetUserId).select('teamId').lean();
    if (!target || String(target.teamId) !== String(req.user!.teamId)) {
      throw ApiError.forbidden('You can only view your own team’s route');
    }
  }

  const dateParam = req.query.date as string | undefined;
  const reference = dateParam ? new Date(dateParam) : new Date();
  if (Number.isNaN(reference.getTime())) {
    throw ApiError.badRequest('Invalid date');
  }
  const dayStart = new Date(reference);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(reference);
  dayEnd.setHours(23, 59, 59, 999);

  const [attendance, visits] = await Promise.all([
    Attendance.findOne({ userId: targetUserId, checkIn: { $gte: dayStart, $lte: dayEnd } })
      .sort({ checkIn: -1 })
      .lean(),
    Visit.find({ userId: targetUserId, timestamp: { $gte: dayStart, $lte: dayEnd } })
      .sort({ timestamp: 1 })
      .populate('taskId', 'title')
      .lean(),
  ]);

  const points: Array<{ kind: 'check_in' | 'visit' | 'check_out'; lat: number; lng: number; timestamp: Date; label: string }> = [];

  if (attendance?.checkInLocation) {
    points.push({
      kind: 'check_in',
      lat: attendance.checkInLocation.lat,
      lng: attendance.checkInLocation.lng,
      timestamp: attendance.checkIn,
      label: 'Check-in',
    });
  }

  for (const visit of visits) {
    const taskTitle = (visit.taskId as unknown as { title?: string } | null)?.title;
    points.push({
      kind: 'visit',
      lat: visit.lat,
      lng: visit.lng,
      timestamp: visit.timestamp,
      label: taskTitle ? `Visit — ${taskTitle}` : 'Site visit',
    });
  }

  if (attendance?.checkOutLocation) {
    points.push({
      kind: 'check_out',
      lat: attendance.checkOutLocation.lat,
      lng: attendance.checkOutLocation.lng,
      timestamp: attendance.checkOut as Date,
      label: 'Check-out',
    });
  }

  points.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  sendSuccess(res, { userId: targetUserId, date: dayStart.toISOString().slice(0, 10), points }, 'Route fetched');
});
