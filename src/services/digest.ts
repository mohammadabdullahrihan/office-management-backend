import * as cron from 'node-cron';
import { Types } from 'mongoose';
import { Task } from '../models/Task';
import { Visit } from '../models/Visit';
import { Attendance } from '../models/Attendance';
import { LeaveRequest } from '../models/LeaveRequest';
import { AttendanceCorrectionRequest } from '../models/AttendanceCorrectionRequest';
import { ExpenseClaim } from '../models/ExpenseClaim';
import { User } from '../models/User';
import { sendEmail } from './email';
import { runGuarded } from './reminders';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Monday 08:00, local server time — same "no UTC handling" convention as
// services/reminders.ts's own cron expressions.
const DIGEST_CRON = '0 8 * * 1';

/**
 * Registers the in-process weekly-digest cron job. Safe to call once at
 * process startup — mirrors startReminderScheduler()'s exact Vercel-skip
 * shape (node-cron needs a long-lived process; see that function's doc
 * comment for the full explanation).
 */
export function startDigestScheduler(): void {
  if (process.env.VERCEL) {
    // eslint-disable-next-line no-console
    console.log('[digest] Running on Vercel — skipping in-process scheduler. Use GET /api/cron/digest on an external schedule instead.');
    return;
  }

  cron.schedule(DIGEST_CRON, () => {
    void runGuarded('weekly digest', runWeeklyDigest);
  });

  // eslint-disable-next-line no-console
  console.log(`[digest] Scheduler started — weekly digest: "${DIGEST_CRON}"`);
}

interface DigestRecipient {
  _id: Types.ObjectId;
  name: string;
  email: string;
  role: 'admin' | 'moderator';
  teamId?: Types.ObjectId | null;
}

interface DigestSummary {
  tasksCompleted: number;
  tasksOverdue: number;
  visitsLogged: number;
  lateCheckIns: number;
  pendingLeaveRequests: number;
  pendingCorrections: number;
  pendingExpenseClaims: number;
}

/** admin: org-wide. moderator: scoped to their own team's members. */
async function buildSummary(recipient: DigestRecipient): Promise<DigestSummary> {
  const now = new Date();
  const since = new Date(now.getTime() - 7 * ONE_DAY_MS);

  const scopedUserIds = recipient.role === 'moderator' ? await User.find({ teamId: recipient.teamId }).distinct('_id') : null;

  const taskScope = scopedUserIds ? { assignedTo: { $in: scopedUserIds } } : {};
  const userScope = scopedUserIds ? { userId: { $in: scopedUserIds } } : {};

  const [tasksCompleted, tasksOverdue, visitsLogged, lateCheckIns, pendingLeaveRequests, pendingCorrections, pendingExpenseClaims] =
    await Promise.all([
      Task.countDocuments({ ...taskScope, status: 'done', updatedAt: { $gte: since } }),
      Task.countDocuments({ ...taskScope, status: { $ne: 'done' }, deadline: { $lt: now } }),
      Visit.countDocuments({ ...userScope, timestamp: { $gte: since } }),
      Attendance.countDocuments({ ...userScope, status: 'late', checkIn: { $gte: since } }),
      LeaveRequest.countDocuments({ ...userScope, status: 'pending' }),
      AttendanceCorrectionRequest.countDocuments({ ...userScope, status: 'pending' }),
      ExpenseClaim.countDocuments({ ...userScope, status: 'pending' }),
    ]);

  return { tasksCompleted, tasksOverdue, visitsLogged, lateCheckIns, pendingLeaveRequests, pendingCorrections, pendingExpenseClaims };
}

function renderDigestHtml(name: string, summary: DigestSummary): string {
  const row = (label: string, value: number) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#555;">${label}</td><td style="padding:4px 0;font-weight:600;">${value}</td></tr>`;

  return `
    <div style="font-family:-apple-system,Helvetica,Arial,sans-serif;max-width:480px;color:#111;">
      <h2 style="margin-bottom:4px;">Fieldwise — your weekly digest</h2>
      <p style="color:#555;">Hi ${name}, here's what happened over the last 7 days:</p>
      <table style="border-collapse:collapse;margin-top:12px;">
        ${row('Tasks completed', summary.tasksCompleted)}
        ${row('Tasks currently overdue', summary.tasksOverdue)}
        ${row('Site visits logged', summary.visitsLogged)}
        ${row('Late check-ins', summary.lateCheckIns)}
        ${row('Pending leave requests', summary.pendingLeaveRequests)}
        ${row('Pending attendance corrections', summary.pendingCorrections)}
        ${row('Pending expense claims', summary.pendingExpenseClaims)}
      </table>
    </div>
  `;
}

/**
 * Sends one weekly summary email to every active admin/moderator. A no-op
 * (via sendEmail's own graceful degrade) until SMTP_* env vars are set —
 * see config/env.ts's isEmailConfigured().
 */
export async function runWeeklyDigest(): Promise<void> {
  const recipients = await User.find({ role: { $in: ['admin', 'moderator'] }, status: 'active' })
    .select('name email role teamId')
    .lean<DigestRecipient[]>();

  if (recipients.length === 0) return;

  for (const recipient of recipients) {
    // eslint-disable-next-line no-await-in-loop
    const summary = await buildSummary(recipient);
    // eslint-disable-next-line no-await-in-loop
    await sendEmail({
      to: recipient.email,
      subject: 'Your Fieldwise weekly digest',
      html: renderDigestHtml(recipient.name, summary),
    });
  }

  // eslint-disable-next-line no-console
  console.log(`[digest] weekly digest processed for ${recipients.length} recipient(s)`);
}
