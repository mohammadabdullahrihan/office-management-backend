import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { User, IUser } from '../models/User';
import { Task } from '../models/Task';
import { Attendance, IAttendance } from '../models/Attendance';
import { Visit, IVisit } from '../models/Visit';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { teamMemberIds } from '../utils/scope';
import { addBusinessDays, getBusinessCalendar, inZone, parseRangeParam } from '../utils/businessTime';
import { TZDate } from '@date-fns/tz';

export type ReportPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

interface ReportMetrics {
  tasksCompleted: number;
  attendanceRate: number;
  visits: number;
  hoursLogged: number;
}

/**
 * Explicit `from`/`to` (YYYY-MM-DD = whole business days, inclusive) win;
 * otherwise the period's default window ending now. All calendar math runs
 * in the business timezone via TZDate (a Date whose setters are zone-aware).
 */
function resolveDateRange(period: ReportPeriod, tz: string, from?: string, to?: string): { start: Date; end: Date } {
  if (from && to) {
    const start = parseRangeParam(from, tz, 'start');
    const end = parseRangeParam(to, tz, 'end');
    if (!start || !end) throw ApiError.badRequest('Invalid "from" or "to" date');
    return { start, end };
  }
  const end = new Date();
  const start = inZone(end, tz);
  switch (period) {
    case 'daily':
      start.setHours(0, 0, 0, 0);
      break;
    case 'weekly':
      start.setDate(start.getDate() - 7);
      break;
    case 'monthly':
      start.setMonth(start.getMonth() - 1);
      break;
    case 'yearly':
      start.setFullYear(start.getFullYear() - 1);
      break;
    default:
      start.setDate(start.getDate() - 7);
  }
  return { start: new Date(start.getTime()), end };
}

/** Scorecard window: explicit from/to, else the last SCORECARD_DEFAULT_DAYS days. */
async function resolveScorecardRange(from?: string, to?: string): Promise<{ start: Date; end: Date }> {
  const { timezone } = await getBusinessCalendar();
  if (from && to) {
    const start = parseRangeParam(from, timezone, 'start');
    const end = parseRangeParam(to, timezone, 'end');
    if (!start || !end) throw ApiError.badRequest('Invalid "from" or "to" date');
    return { start, end };
  }
  const end = new Date();
  return { start: addBusinessDays(end, -SCORECARD_DEFAULT_DAYS, timezone), end };
}

/**
 * Aggregates the four report metrics for one date range + scope.
 * `attendanceRate` is the share of attendance records in range with
 * status 'present' (on-time, full day) — a proxy, not a literal
 * headcount-vs-expected-working-days rate (we don't model holidays/leave
 * here yet). `hoursLogged` sums checkOut-checkIn for records that have
 * both timestamps.
 */
async function computeMetrics(
  start: Date,
  end: Date,
  userIds: string[] | undefined
): Promise<ReportMetrics> {
  const taskFilter: Record<string, unknown> = { updatedAt: { $gte: start, $lte: end } };
  if (userIds) taskFilter.assignedTo = { $in: userIds };

  const attendanceFilter: FilterQuery<IAttendance> = { checkIn: { $gte: start, $lte: end } };
  if (userIds) attendanceFilter.userId = { $in: userIds };

  const visitFilter: FilterQuery<IVisit> = { timestamp: { $gte: start, $lte: end } };
  if (userIds) visitFilter.userId = { $in: userIds };

  const [completedTasks, totalAttendance, presentAttendance, visitsCount, hoursAgg] = await Promise.all([
    Task.countDocuments({ ...taskFilter, status: 'done' }),
    Attendance.countDocuments(attendanceFilter),
    Attendance.countDocuments({ ...attendanceFilter, status: 'present' }),
    Visit.countDocuments(visitFilter),
    Attendance.aggregate<{ totalMs: number }>([
      { $match: { ...attendanceFilter, checkOut: { $ne: null } } },
      { $group: { _id: null, totalMs: { $sum: { $subtract: ['$checkOut', '$checkIn'] } } } },
    ]),
  ]);

  return {
    tasksCompleted: completedTasks,
    attendanceRate: totalAttendance > 0 ? Math.round((presentAttendance / totalAttendance) * 1000) / 10 : 0,
    visits: visitsCount,
    hoursLogged: Math.round(((hoursAgg[0]?.totalMs ?? 0) / 3_600_000) * 10) / 10,
  };
}

/** Splits [start, end) into sub-ranges to render as report table rows. */
function buildBuckets(period: ReportPeriod, start: Date, end: Date, tz: string): { label: string; start: Date; end: Date }[] {
  const fmt = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-US', { ...options, timeZone: tz });
  const buckets: { label: string; start: Date; end: Date }[] = [];

  if (period === 'daily') {
    buckets.push({ label: fmt(start, { month: 'short', day: 'numeric' }), start, end });
    return buckets;
  }

  if (period === 'weekly') {
    const cursor = inZone(start, tz);
    while (cursor < end) {
      const dayStart = new Date(cursor.getTime());
      const dayEnd = new Date(Math.min(inZone(cursor, tz).setHours(23, 59, 59, 999), end.getTime()));
      buckets.push({ label: fmt(dayStart, { weekday: 'short', month: 'short', day: 'numeric' }), start: dayStart, end: dayEnd });
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(0, 0, 0, 0);
    }
    return buckets;
  }

  if (period === 'monthly') {
    const cursor = inZone(start, tz);
    let weekIndex = 1;
    while (cursor < end) {
      const weekStart = new Date(cursor.getTime());
      const weekEnd = new Date(Math.min(inZone(cursor, tz).setDate(cursor.getDate() + 6), end.getTime()));
      buckets.push({ label: `Week ${weekIndex}`, start: weekStart, end: weekEnd });
      cursor.setDate(cursor.getDate() + 7);
      weekIndex += 1;
    }
    return buckets;
  }

  // yearly -> one bucket per calendar month
  const zonedStart = inZone(start, tz);
  const cursor = new TZDate(zonedStart.getFullYear(), zonedStart.getMonth(), 1, tz);
  while (cursor < end) {
    const monthStart = new Date(Math.max(cursor.getTime(), start.getTime()));
    const monthEndRaw = new TZDate(cursor.getFullYear(), cursor.getMonth() + 1, 0, 23, 59, 59, 999, tz);
    const monthEnd = new Date(Math.min(monthEndRaw.getTime(), end.getTime()));
    buckets.push({ label: fmt(monthStart, { month: 'short', year: '2-digit' }), start: monthStart, end: monthEnd });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return buckets;
}

/**
 * GET /api/reports/:period (daily|weekly|monthly|yearly)
 * query: from, to, teamId, userId — admin & moderator only.
 */
export function buildReportHandler(period: ReportPeriod) {
  return asyncHandler(async (req: Request, res: Response) => {
    const { from, to, teamId, userId } = req.query as {
      from?: string;
      to?: string;
      teamId?: string;
      userId?: string;
    };

    const { timezone } = await getBusinessCalendar();
    const { start, end } = resolveDateRange(period, timezone, from, to);

    let userIds: string[] | undefined;
    const effectiveTeamId = req.user!.role === 'moderator' ? req.user!.teamId : teamId;
    if (req.user!.role === 'moderator' || effectiveTeamId) {
      // teamMemberIds(null) is [] — a moderator with no team sees no data, not everyone's.
      userIds = (await teamMemberIds(effectiveTeamId)).map((id: Types.ObjectId) => String(id));
    }
    if (userId) {
      userIds = userIds ? userIds.filter((id) => id === userId) : [userId];
    }

    const buckets = buildBuckets(period, start, end, timezone);
    const [summary, rows] = await Promise.all([
      computeMetrics(start, end, userIds),
      Promise.all(
        buckets.map(async (bucket) => ({
          label: bucket.label,
          ...(await computeMetrics(bucket.start, bucket.end, userIds)),
        }))
      ),
    ]);

    sendSuccess(
      res,
      {
        period,
        range: { from: start.toISOString(), to: end.toISOString() },
        filters: { teamId: effectiveTeamId || null, userId: userId || null },
        summary,
        rows,
      },
      `${period[0].toUpperCase()}${period.slice(1)} report`
    );
  });
}

export const dailyReport = buildReportHandler('daily');
export const weeklyReport = buildReportHandler('weekly');
export const monthlyReport = buildReportHandler('monthly');
export const yearlyReport = buildReportHandler('yearly');

const SCORECARD_DEFAULT_DAYS = 30;

export interface ScorecardRow {
  userId: string;
  name: string;
  avatarUrl: string | null;
  tasksAssigned: number;
  tasksCompleted: number;
  completionRate: number;
  attendanceRecords: number;
  presentCount: number;
  lateCount: number;
  punctualityRate: number;
  visitsCount: number;
}

/**
 * GET /api/reports/scorecards
 * query: from, to, teamId — admin & moderator only.
 *
 * One row per active employee in scope. `completionRate` uses the same
 * task-scoping convention as computeMetrics() above (assignedTo + updatedAt
 * in range, not createdAt) for consistency with the rest of this file.
 * `punctualityRate` deliberately excludes 'late' (and 'early_checkout') from
 * "present" — unlike the dashboard's attendance-trend convention where
 * present folds in early_checkout — because punctuality specifically
 * measures on-time-and-full-day, not just "showed up". Rates are always a
 * number (0 when the denominator is 0), never null/NaN: a scorecard with no
 * activity is legitimately "0%", there's no missing-baseline ambiguity like
 * the dashboard's delta calculations.
 */
export const getScorecards = asyncHandler(async (req: Request, res: Response) => {
  const { from, to, teamId } = req.query as { from?: string; to?: string; teamId?: string };

  const { start, end } = await resolveScorecardRange(from, to);

  const effectiveTeamId = req.user!.role === 'moderator' ? req.user!.teamId : teamId;

  const userFilter: FilterQuery<IUser> = { role: 'employee', status: 'active' };
  if (effectiveTeamId) userFilter.teamId = effectiveTeamId;

  const employees =
    req.user!.role === 'moderator' && !effectiveTeamId
      ? []
      : await User.find(userFilter).select('_id name avatarUrl').lean();

  const scorecards: ScorecardRow[] = await Promise.all(
    employees.map((emp) => computeScorecardRow(String(emp._id), emp.name as string, (emp.avatarUrl as string) || null, start, end))
  );

  sendSuccess(res, scorecards, 'Employee scorecards');
});

/** Shared by `getScorecards` (one row per team member) and `getMyScorecard` (one row, self). */
async function computeScorecardRow(
  userId: string,
  name: string,
  avatarUrl: string | null,
  start: Date,
  end: Date
): Promise<ScorecardRow> {
  const taskFilter = { assignedTo: userId, updatedAt: { $gte: start, $lte: end } };
  const attendanceFilter: FilterQuery<IAttendance> = { userId, checkIn: { $gte: start, $lte: end } };
  const visitFilter: FilterQuery<IVisit> = { userId, timestamp: { $gte: start, $lte: end } };

  const [tasksAssigned, tasksCompleted, attendanceRecords, presentCount, lateCount, visitsCount] = await Promise.all([
    Task.countDocuments(taskFilter),
    Task.countDocuments({ ...taskFilter, status: 'done' }),
    Attendance.countDocuments(attendanceFilter),
    Attendance.countDocuments({ ...attendanceFilter, status: 'present' }),
    Attendance.countDocuments({ ...attendanceFilter, status: 'late' }),
    Visit.countDocuments(visitFilter),
  ]);

  return {
    userId,
    name,
    avatarUrl,
    tasksAssigned,
    tasksCompleted,
    completionRate: tasksAssigned > 0 ? Math.round((tasksCompleted / tasksAssigned) * 1000) / 10 : 0,
    attendanceRecords,
    presentCount,
    lateCount,
    punctualityRate: attendanceRecords > 0 ? Math.round((presentCount / attendanceRecords) * 1000) / 10 : 0,
    visitsCount,
  };
}

/**
 * GET /api/reports/scorecards/me — any authenticated role. The same
 * per-employee metrics `getScorecards` computes for a whole team, scoped to
 * the caller's own userId — restores the Profile page's "my performance"
 * card without exposing everyone else's scorecard to a plain employee (that
 * stays Admin/Moderator-only via `getScorecards`).
 */
export const getMyScorecard = asyncHandler(async (req: Request, res: Response) => {
  const { from, to } = req.query as { from?: string; to?: string };

  const { start, end } = await resolveScorecardRange(from, to);

  const me = await User.findById(req.user!.id).select('name avatarUrl').lean();
  if (!me) throw ApiError.notFound('User not found');

  const scorecard = await computeScorecardRow(req.user!.id, me.name as string, (me.avatarUrl as string) || null, start, end);

  sendSuccess(res, scorecard, 'Your scorecard');
});

/**
 * GET /api/reports/scorecards/:userId — admin & moderator only (moderator
 * restricted to their own team). Same metrics as getMyScorecard, for one
 * specific user — backs the Users page's Employee Profile drawer so an
 * admin can see someone else's performance at a glance instead of only
 * name/role/status/team.
 */
export const getUserScorecard = asyncHandler(async (req: Request, res: Response) => {
  const { from, to } = req.query as { from?: string; to?: string };
  const targetUserId = req.params.userId;

  const target = await User.findById(targetUserId).select('name avatarUrl teamId').lean();
  if (!target) throw ApiError.notFound('User not found');

  if (req.user!.role === 'moderator' && String(target.teamId) !== String(req.user!.teamId)) {
    throw ApiError.forbidden('You can only view scorecards for your own team');
  }

  const { start, end } = await resolveScorecardRange(from, to);

  const scorecard = await computeScorecardRow(
    targetUserId,
    target.name as string,
    (target.avatarUrl as string) || null,
    start,
    end,
  );

  sendSuccess(res, scorecard, 'User scorecard');
});
