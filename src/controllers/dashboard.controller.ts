import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { User } from '../models/User';
import { Task, TaskStatus } from '../models/Task';
import { Visit } from '../models/Visit';
import { Attendance } from '../models/Attendance';
import { Team } from '../models/Team';
import { ActivityLog } from '../models/ActivityLog';
import { LeaveRequest } from '../models/LeaveRequest';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';

const TREND_DAYS = 7;
const RECENT_ACTIVITY_LIMIT = 8;
const UPCOMING_DEADLINES_LIMIT = 5;
const KANBAN_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'review', 'done'];

// Keys match the exact `action` string each controller passes to
// logActivity() — see grep across src/controllers/*.ts before editing this.
// 'leave.review' is intentionally absent: it's ambiguous between approved
// and rejected, so buildRecentActivity() resolves it from meta.status instead.
const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'signed in',
  'auth.logout': 'signed out',
  'user.register': 'joined the workspace',
  'user.create': 'added a new team member',
  'user.update': 'updated a team member',
  'user.delete': 'removed a team member',
  'team.create': 'created a team',
  'team.update': 'updated a team',
  'task.create': 'created a task',
  'task.update': 'updated a task',
  'task.delete': 'deleted a task',
  'task.comment': 'commented on a task',
  'task.visit': 'logged a site visit',
  'attendance.checkin': 'checked in',
  'attendance.checkout': 'checked out',
  'leave.request': 'requested leave',
  'auth.webauthn_register': 'registered a device for biometric login',
  'auth.webauthn_remove': 'removed a biometric login device',
  'auth.login_webauthn': 'signed in with biometrics',
};

// Only used where a fair like-for-like baseline actually exists (see call
// sites) — never fabricated. Returns null (not 0, not "+Infinity%") when
// there's no honest baseline to compare against, so the UI can hide the
// delta rather than show a made-up number.
function computeDeltaPct(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * GET /api/dashboard/overview
 * Admin sees org-wide stats. Moderator's stats are scoped to their own team.
 * All numbers are computed live from MongoDB (no hardcoded values).
 */
export const getOverview = asyncHandler(async (req: Request, res: Response) => {
  const isModerator = req.user!.role === 'moderator';
  const teamScopeUserIds = isModerator
    ? await User.find({ teamId: req.user!.teamId }).distinct('_id')
    : null;

  const userFilter = teamScopeUserIds ? { _id: { $in: teamScopeUserIds } } : {};
  const taskAssigneeFilter = teamScopeUserIds ? { assignedTo: { $in: teamScopeUserIds } } : {};
  const attendanceFilter = teamScopeUserIds ? { userId: { $in: teamScopeUserIds } } : {};
  const visitFilter = teamScopeUserIds ? { userId: { $in: teamScopeUserIds } } : {};

  const today = new Date();
  const todayStart = startOfDay(today);
  const todayEnd = endOfDay(today);

  // Same weekday, one week back — the only fair apples-to-apples baseline we
  // have without a proper historical snapshot table (Tue vs Tue, not Tue vs
  // Mon, which would just reflect the weekly attendance/visit rhythm).
  const lastWeekSameDay = new Date(today);
  lastWeekSameDay.setDate(lastWeekSameDay.getDate() - 7);
  const lastWeekStart = startOfDay(lastWeekSameDay);
  const lastWeekEnd = endOfDay(lastWeekSameDay);

  // Computed once upfront since buildAttendanceTrend needs the same headcount
  // to derive "absent" per day (total scoped employees minus present/late).
  const totalEmployees = await User.countDocuments({ ...userFilter, role: 'employee', status: 'active' });

  const [
    todayAttendanceCount,
    activeTasksCount,
    todayVisitsCount,
    totalTasksCount,
    doneTasksCount,
    overdueTasksCount,
    pendingLeaveCount,
    onSiteNowCount,
    taskBreakdown,
    attendanceTrend,
    teamPerformance,
    recentActivity,
    upcomingDeadlines,
  ] = await Promise.all([
    Attendance.countDocuments({ ...attendanceFilter, checkIn: { $gte: todayStart, $lte: todayEnd } }),
    Task.countDocuments({ ...taskAssigneeFilter, status: { $ne: 'done' } }),
    Visit.countDocuments({ ...visitFilter, timestamp: { $gte: todayStart, $lte: todayEnd } }),
    Task.countDocuments({ ...taskAssigneeFilter }),
    Task.countDocuments({ ...taskAssigneeFilter, status: 'done' }),
    Task.countDocuments({ ...taskAssigneeFilter, status: { $ne: 'done' }, deadline: { $lt: today } }),
    LeaveRequest.countDocuments({ ...(teamScopeUserIds ? { userId: { $in: teamScopeUserIds } } : {}), status: 'pending' }),
    // Currently out on a site visit right now — a field check-in from today
    // that hasn't checked out yet. Distinct from `todayAttendanceCount`
    // (everyone who showed up today, office + field, checked out or not).
    Attendance.countDocuments({
      ...attendanceFilter,
      type: 'field',
      checkIn: { $gte: todayStart, $lte: todayEnd },
      checkOut: null,
    }),
    buildTaskBreakdown(taskAssigneeFilter),
    buildAttendanceTrend(attendanceFilter, totalEmployees),
    buildTeamPerformance(isModerator ? req.user!.teamId : null),
    buildRecentActivity(teamScopeUserIds),
    buildUpcomingDeadlines(taskAssigneeFilter, today),
  ]);

  // Deltas only for metrics with an honest same-weekday baseline (see
  // computeDeltaPct). totalEmployees and activeTasksCount are point-in-time
  // gauges we have no historical snapshot of, so they intentionally get no
  // delta rather than a fabricated one.
  const [lastWeekAttendanceCount, lastWeekVisitsCount] = await Promise.all([
    Attendance.countDocuments({ ...attendanceFilter, checkIn: { $gte: lastWeekStart, $lte: lastWeekEnd } }),
    Visit.countDocuments({ ...visitFilter, timestamp: { $gte: lastWeekStart, $lte: lastWeekEnd } }),
  ]);
  const attendanceDelta = computeDeltaPct(todayAttendanceCount, lastWeekAttendanceCount);
  const visitsDelta = computeDeltaPct(todayVisitsCount, lastWeekVisitsCount);

  const taskCompletionRate = totalTasksCount > 0 ? Math.round((doneTasksCount / totalTasksCount) * 1000) / 10 : 0;
  const notCheckedInCount = Math.max(totalEmployees - todayAttendanceCount, 0);

  sendSuccess(
    res,
    {
      totalEmployees,
      todayAttendanceCount,
      activeTasksCount,
      todayVisitsCount,
      attendanceDelta,
      visitsDelta,
      taskCompletionRate,
      overdueTasksCount,
      pendingLeaveCount,
      notCheckedInCount,
      onSiteNowCount,
      taskBreakdown,
      attendanceTrend,
      teamPerformance,
      recentActivity,
      upcomingDeadlines,
    },
    'Dashboard overview'
  );
});

async function buildUpcomingDeadlines(taskAssigneeFilter: Record<string, unknown>, from: Date) {
  const tasks = await Task.find({ ...taskAssigneeFilter, status: { $ne: 'done' }, deadline: { $gte: from } })
    .sort({ deadline: 1 })
    .limit(UPCOMING_DEADLINES_LIMIT)
    .populate('assignedTo', 'name avatarUrl')
    .lean();

  return tasks.map((t) => ({
    _id: t._id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    deadline: t.deadline,
    assignedTo: (t.assignedTo as unknown as { _id: Types.ObjectId; name: string; avatarUrl?: string }[]).map((u) => ({
      _id: u._id,
      name: u.name,
      avatarUrl: u.avatarUrl,
    })),
  }));
}

async function buildTaskBreakdown(taskAssigneeFilter: Record<string, unknown>) {
  const counts = await Promise.all(
    KANBAN_STATUSES.map((status) => Task.countDocuments({ ...taskAssigneeFilter, status }))
  );
  return KANBAN_STATUSES.map((status, i) => ({ status, count: counts[i] }));
}

async function buildRecentActivity(scopedUserIds: Types.ObjectId[] | null) {
  const filter = scopedUserIds ? { actorId: { $in: scopedUserIds } } : {};
  const logs = await ActivityLog.find(filter)
    .sort({ timestamp: -1 })
    .limit(RECENT_ACTIVITY_LIMIT)
    .populate('actorId', 'name')
    .lean();

  return logs.map((log) => {
    const meta = (log.meta ?? {}) as Record<string, unknown>;
    const readableTarget = typeof meta.title === 'string' ? meta.title : typeof meta.name === 'string' ? meta.name : '';
    const actor = log.actorId as unknown as { _id: Types.ObjectId; name: string } | null;

    // 'leave.review' logs one action for both approve and reject — the
    // human-readable label depends on meta.status, so it can't live in the
    // static ACTION_LABELS map.
    let action: string = ACTION_LABELS[log.action] ?? log.action;
    if (log.action === 'leave.review') {
      action = meta.status === 'approved' ? 'approved a leave request' : 'rejected a leave request';
    }

    return {
      _id: log._id,
      actor: actor ? { name: actor.name } : null,
      action,
      target: readableTarget,
      timestamp: log.timestamp,
    };
  });
}

interface AttendanceFilter {
  userId?: { $in: Types.ObjectId[] };
}

// Matches the AttendanceTrendChart legend (Present / Late / Absent). "Present"
// folds in early_checkout — they did show up, they just left early. "Absent"
// isn't a stored status (see AttendanceCalendar's own derivation) — it's the
// headcount gap: scoped employees minus everyone with a record that day.
async function buildAttendanceTrend(baseFilter: AttendanceFilter, totalEmployeesInScope: number) {
  const days: { date: string; present: number; late: number; absent: number }[] = [];
  for (let i = TREND_DAYS - 1; i >= 0; i -= 1) {
    const day = new Date();
    day.setDate(day.getDate() - i);
    const dayStart = startOfDay(day);
    const dayEnd = endOfDay(day);
    const dayFilter = { ...baseFilter, checkIn: { $gte: dayStart, $lte: dayEnd } };
    // eslint-disable-next-line no-await-in-loop
    const [present, late] = await Promise.all([
      Attendance.countDocuments({ ...dayFilter, status: { $in: ['present', 'early_checkout'] } }),
      Attendance.countDocuments({ ...dayFilter, status: 'late' }),
    ]);
    const absent = Math.max(totalEmployeesInScope - present - late, 0);
    days.push({ date: dayStart.toISOString().slice(0, 10), present, late, absent });
  }
  return days;
}

async function buildTeamPerformance(scopedTeamId: string | null) {
  const teams = scopedTeamId ? await Team.find({ _id: scopedTeamId }) : await Team.find();

  return Promise.all(
    teams.map(async (team) => {
      const memberIds = await User.find({ teamId: team._id }).distinct('_id');
      const [totalTasks, completedTasks] = await Promise.all([
        Task.countDocuments({ assignedTo: { $in: memberIds } }),
        Task.countDocuments({ assignedTo: { $in: memberIds }, status: 'done' }),
      ]);
      const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 1000) / 10 : 0;
      return {
        teamId: team._id.toString(),
        teamName: team.name,
        memberCount: memberIds.length,
        totalTasks,
        completedTasks,
        completionRate,
      };
    })
  );
}
