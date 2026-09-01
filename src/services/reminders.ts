import * as cron from 'node-cron';
import { Types } from 'mongoose';
import { Task } from '../models/Task';
import { Attendance } from '../models/Attendance';
import { Visit } from '../models/Visit';
import { User } from '../models/User';
import { Team } from '../models/Team';
import { Notification, NotificationType } from '../models/Notification';
import { ReminderLog } from '../models/ReminderLog';
import { sendPushToUser } from './push';
// Settings is owned by another agent working in parallel in this same
// backend (see office-management-backend/src/models/Settings.ts). We only
// *read* it here (best-effort, never a hard dependency) — if the collection
// isn't reachable/seeded for any reason, `getCheckinCutoff()` below falls
// back to the documented default (09:00 + 30min grace) so this job never
// breaks on that account.
import { Settings } from '../models/Settings';
import { isDbConnected } from '../config/db';

// ---------------------------------------------------------------------------
// Constants / schedule
// ---------------------------------------------------------------------------

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Fallback used only when the Settings singleton can't be read (not yet
// created, or DB hiccup). Swapping in a different fallback, or changing how
// the real value is read, is a one-line change inside `getCheckinCutoff`.
const DEFAULT_WORKING_HOURS_START = '09:00';
const CHECKIN_GRACE_PERIOD_MINUTES = 30;

// node-cron expressions: minute-granularity, always local server time (this
// codebase does all date/time handling in local time — see setHour/daysFromNow
// in src/seed.ts and startOfDay/endOfDay in dashboard.controller.ts — so we
// follow the same convention here rather than introducing UTC handling).
const DEADLINE_CHECK_CRON = '*/30 * * * *'; // every 30 minutes
const LATE_CHECKIN_CHECK_CRON = '*/15 * * * *'; // every 15 minutes
// The "missed check-in" reminder is conceptually a once-a-day job fired at
// (workingHours.start + grace). Because that cutoff can change at runtime
// (admin edits Settings) we can't bake a fixed hour/minute into a cron
// expression and have it stay correct, so instead we tick frequently and
// gate the actual work on "has today's cutoff passed yet, and have we not
// already run today" (tracked via ReminderLog, so it's restart-safe too).
const MISSED_CHECKIN_TICK_CRON = '*/10 * * * *'; // every 10 minutes

/**
 * Registers all reminder cron jobs. Safe to call once at process startup.
 *
 * `node-cron` needs a long-lived Node process to fire its interval — that's
 * true for `npm start`/`npm run dev` (server.ts keeps a process alive), but
 * NOT true for a Vercel serverless function, which is spun up per-request
 * and frozen/torn down between them. Registering the cron there would be a
 * silent no-op at best (the interval never gets a chance to fire again once
 * the container freezes) so it's skipped entirely when `VERCEL` is set —
 * `runAllReminderChecks()` below is the serverless equivalent, meant to be
 * triggered externally on a schedule (see controllers/cron.controller.ts).
 */
export function startReminderScheduler(): void {
  if (process.env.VERCEL) {
    // eslint-disable-next-line no-console
    console.log('[reminders] Running on Vercel — skipping in-process scheduler. Use POST /api/cron/reminders on an external schedule instead.');
    return;
  }

  cron.schedule(DEADLINE_CHECK_CRON, () => {
    void runGuarded('deadline reminders', checkDeadlineReminders);
  });

  cron.schedule(LATE_CHECKIN_CHECK_CRON, () => {
    void runGuarded('late check-in reminders', checkLateCheckinReminders);
  });

  cron.schedule(MISSED_CHECKIN_TICK_CRON, () => {
    void runGuarded('missed check-in reminders', checkMissedCheckinReminders);
  });

  // eslint-disable-next-line no-console
  console.log(
    `[reminders] Scheduler started — deadlines: "${DEADLINE_CHECK_CRON}", ` +
      `late check-ins: "${LATE_CHECKIN_CHECK_CRON}", ` +
      `missed check-ins: "${MISSED_CHECKIN_TICK_CRON}" (gated on Settings-driven cutoff, weekdays only)`
  );
}

/**
 * Runs all three reminder checks once, back-to-back. The serverless
 * equivalent of what `startReminderScheduler()`'s three separate cron
 * intervals do over time — meant to be called from an externally-triggered
 * endpoint (POST /api/cron/reminders), not on a timer of its own. Each check
 * is already idempotent/dedup-safe (see their own doc comments), so calling
 * all three on one shared schedule instead of three independent ones just
 * means some categories get checked more often than their "native" interval
 * — harmless, since a no-op check (nothing due) is cheap.
 */
export async function runAllReminderChecks(): Promise<void> {
  await runGuarded('deadline reminders', checkDeadlineReminders);
  await runGuarded('late check-in reminders', checkLateCheckinReminders);
  await runGuarded('missed check-in reminders', checkMissedCheckinReminders);
}

/** Runs a check function, but only when the DB is actually connected, and never lets it crash the process. */
async function runGuarded(label: string, fn: () => Promise<void>): Promise<void> {
  if (!isDbConnected()) return;
  try {
    await fn();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`[reminders] ${label} check failed:`, (error as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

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

function dateKey(date: Date): string {
  return startOfDay(date).toISOString().slice(0, 10);
}

/**
 * Bangladesh work-week convention used throughout this codebase (weekend is
 * Friday + Saturday, not Saturday + Sunday) — mirrors the exact check in
 * `src/seed.ts`'s attendance generator, don't invent a different rule here.
 */
function isWeekend(date: Date): boolean {
  const day = date.getDay(); // 0=Sun ... 5=Fri, 6=Sat
  return day === 5 || day === 6;
}

async function getAdminIds(): Promise<Types.ObjectId[]> {
  return User.find({ role: 'admin', status: 'active' }).distinct('_id');
}

async function getModeratorIdForTeam(teamId: Types.ObjectId | null | undefined): Promise<Types.ObjectId | null> {
  if (!teamId) return null;
  const team = await Team.findById(teamId).select('moderatorId').lean();
  return team?.moderatorId ?? null;
}

async function notifyRecipients(
  recipientIds: Iterable<string>,
  title: string,
  body: string,
  type: NotificationType
): Promise<void> {
  const ids = Array.from(new Set(recipientIds)).filter(Boolean);
  if (ids.length === 0) return;
  await Notification.insertMany(
    ids.map((userId) => ({
      userId,
      title,
      body,
      type,
    }))
  );
  // Best-effort web push, mirrors the Notification content. Never awaited in
  // a way that blocks the reminder job — a slow/failing push must not delay
  // or fail the (already-committed) notification rows above.
  ids.forEach((userId) => {
    sendPushToUser(userId, { title, body }).catch(() => undefined);
  });
}

// ---------------------------------------------------------------------------
// 1. Deadline reminders — every 30 minutes
// ---------------------------------------------------------------------------

/**
 * Non-done tasks whose deadline is within the next 24h ("approaching") or
 * already passed ("overdue") get a Notification for every assignee plus the
 * creator (if the creator is a moderator/admin). Dedup: `approachingReminderSentAt`
 * / `overdueReminderSentAt` on Task — each is a one-shot marker set
 * immediately after the notifications for that category are created, so a
 * restart mid-batch can, at worst, skip a tick's worth of tasks (picked up
 * on the next tick) rather than double-notify.
 */
async function checkDeadlineReminders(): Promise<void> {
  const now = new Date();
  const within24h = new Date(now.getTime() + ONE_DAY_MS);

  const [approaching, overdue] = await Promise.all([
    Task.find({
      status: { $ne: 'done' },
      deadline: { $gte: now, $lte: within24h },
      approachingReminderSentAt: null,
    }),
    Task.find({
      status: { $ne: 'done' },
      deadline: { $lt: now },
      overdueReminderSentAt: null,
    }),
  ]);

  for (const task of approaching) {
    await notifyTaskDeadline(task.assignedTo, task.createdBy, 'Deadline approaching', `"${task.title}" is due within 24 hours.`);
    task.approachingReminderSentAt = now;
    await task.save();
  }

  for (const task of overdue) {
    // A task with zero logged site visits by its deadline is a stronger
    // signal than "overdue" alone (per plan.md 5.5's "নির্ধারিত সময়ে ভিজিট
    // না দিলে" admin alert) — reuses this same cron/dedup pass rather than a
    // separate job, since "overdue" is already the trigger condition we
    // need and a task can only fire this once (overdueReminderSentAt).
    // eslint-disable-next-line no-await-in-loop
    const visitCount = await Visit.countDocuments({ taskId: task._id });
    const body =
      visitCount === 0
        ? `"${task.title}" is overdue and has no site visit logged yet.`
        : `"${task.title}" is overdue.`;
    await notifyTaskDeadline(task.assignedTo, task.createdBy, 'Task overdue', body);
    task.overdueReminderSentAt = now;
    await task.save();
  }

  if (approaching.length > 0 || overdue.length > 0) {
    // eslint-disable-next-line no-console
    console.log(
      `[reminders] deadline check: ${approaching.length} approaching, ${overdue.length} overdue task(s) notified`
    );
  }
}

async function notifyTaskDeadline(
  assignedTo: Types.ObjectId[],
  createdBy: Types.ObjectId,
  title: string,
  body: string
): Promise<void> {
  const recipientIds = new Set<string>(assignedTo.map((id) => id.toString()));

  const creator = await User.findById(createdBy).select('role').lean();
  if (creator && (creator.role === 'moderator' || creator.role === 'admin')) {
    recipientIds.add(createdBy.toString());
  }

  await notifyRecipients(recipientIds, title, body, 'deadline_reminder');
}

// ---------------------------------------------------------------------------
// 2. Late check-in reminders — every 15 minutes
// ---------------------------------------------------------------------------

/**
 * Attendance records marked `late` that haven't been notified about yet
 * (`notifiedLate: false`, which also naturally covers records created before
 * this field existed). Notifies the employee's moderator (via their team)
 * and all admins. Dedup: `notifiedLate` flipped to `true` right after the
 * Notification rows are created for that record.
 */
async function checkLateCheckinReminders(): Promise<void> {
  const lateRecords = await Attendance.find({ status: 'late', notifiedLate: { $ne: true } });
  if (lateRecords.length === 0) return;

  const adminIds = await getAdminIds();
  let notifiedCount = 0;

  for (const record of lateRecords) {
    const employee = await User.findById(record.userId).select('name teamId').lean();

    if (employee) {
      const moderatorId = await getModeratorIdForTeam(employee.teamId);
      const recipientIds = new Set<string>(adminIds.map((id) => id.toString()));
      if (moderatorId) recipientIds.add(moderatorId.toString());

      await notifyRecipients(
        recipientIds,
        'Late check-in',
        `${employee.name} checked in late today.`,
        'checkin_reminder'
      );
      notifiedCount += 1;
    }

    record.notifiedLate = true;
    // eslint-disable-next-line no-await-in-loop
    await record.save();
  }

  if (notifiedCount > 0) {
    // eslint-disable-next-line no-console
    console.log(`[reminders] late check-in check: ${notifiedCount} record(s) notified`);
  }
}

// ---------------------------------------------------------------------------
// 3. Missed check-in reminders — once/day, gated on a Settings-driven cutoff
// ---------------------------------------------------------------------------

/**
 * Reads the check-in cutoff (workingHours.start + grace period) from the
 * Settings singleton. Falls back to the documented default if Settings
 * hasn't been created yet or isn't reachable — this is the one place that
 * needs to change if the fallback or the source of truth ever changes.
 */
async function getCheckinCutoff(reference: Date): Promise<Date> {
  let start = DEFAULT_WORKING_HOURS_START;

  try {
    const settings = await Settings.findOne().lean();
    if (settings?.workingHours?.start) {
      start = settings.workingHours.start;
    }
  } catch {
    // Settings collection unreachable/not migrated yet — use the default above.
  }

  const [hourStr, minuteStr] = start.split(':');
  const hour = Number(hourStr);
  const minute = Number(minuteStr);

  const cutoff = new Date(reference);
  cutoff.setHours(Number.isFinite(hour) ? hour : 9, (Number.isFinite(minute) ? minute : 0) + CHECKIN_GRACE_PERIOD_MINUTES, 0, 0);
  return cutoff;
}

/**
 * Once per weekday, after the check-in cutoff has passed: any active
 * employee with no Attendance record yet today gets their moderator + all
 * admins notified once. Dedup: a `ReminderLog` row per (userId, date) —
 * there's no Attendance record to attach a marker to (that's the whole
 * point — the employee hasn't checked in), so this is the one reminder
 * category that needs its own tiny ledger collection rather than a field on
 * an existing model.
 */
async function checkMissedCheckinReminders(now: Date = new Date()): Promise<void> {
  if (isWeekend(now)) return;

  const cutoff = await getCheckinCutoff(now);
  if (now < cutoff) return;

  const today = dateKey(now);
  const employees = await User.find({ role: 'employee', status: 'active' }).select('name teamId').lean();
  if (employees.length === 0) return;

  const checkedInIds = await Attendance.find({
    checkIn: { $gte: startOfDay(now), $lte: endOfDay(now) },
  }).distinct('userId');
  const checkedInSet = new Set(checkedInIds.map((id) => id.toString()));

  const missing = employees.filter((e) => !checkedInSet.has(e._id.toString()));
  if (missing.length === 0) return;

  const adminIds = await getAdminIds();
  let notifiedCount = 0;

  for (const employee of missing) {
    // eslint-disable-next-line no-await-in-loop
    const alreadyLogged = await ReminderLog.exists({ type: 'missed_checkin', userId: employee._id, date: today });
    if (alreadyLogged) continue;

    const moderatorId = await getModeratorIdForTeam(employee.teamId);
    const recipientIds = new Set<string>(adminIds.map((id) => id.toString()));
    if (moderatorId) recipientIds.add(moderatorId.toString());

    // eslint-disable-next-line no-await-in-loop
    await notifyRecipients(
      recipientIds,
      'Missed check-in',
      `${employee.name} hasn't checked in yet today.`,
      'checkin_reminder'
    );

    try {
      // eslint-disable-next-line no-await-in-loop
      await ReminderLog.create({ type: 'missed_checkin', userId: employee._id, date: today });
      notifiedCount += 1;
    } catch (error) {
      // Duplicate key (E11000) means another tick/process already logged
      // this exact (userId, date) — safe to ignore, dedup did its job.
      const isDuplicateKey = (error as { code?: number }).code === 11000;
      if (!isDuplicateKey) throw error;
    }
  }

  if (notifiedCount > 0) {
    // eslint-disable-next-line no-console
    console.log(`[reminders] missed check-in check: ${notifiedCount} employee(s) notified for ${today}`);
  }
}
