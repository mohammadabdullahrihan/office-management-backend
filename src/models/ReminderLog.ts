import { Schema, model, Document, Types } from 'mongoose';

/**
 * Lightweight dedup ledger used only by the scheduled reminder job
 * (src/services/reminders.ts) for reminder categories that have no natural
 * document of their own to attach a "already notified" marker to.
 *
 * Concretely: "missed check-in" reminders fire for an *absence* of an
 * Attendance record, so there's nothing on Attendance to flag. Deadline
 * reminders (Task) and late check-in reminders (Attendance) instead use a
 * dedup field directly on their own model — see `approachingReminderSentAt`
 * / `overdueReminderSentAt` on Task and `notifiedLate` on Attendance.
 *
 * One row = "user X was already notified-about for reminder type Y on date
 * Z" — the unique index makes re-running the same check on the same day a
 * safe no-op even across a server restart.
 */
export type ReminderLogType = 'missed_checkin';

export interface IReminderLog extends Document {
  _id: Types.ObjectId;
  type: ReminderLogType;
  userId: Types.ObjectId;
  /** Local calendar date this reminder applies to, 'YYYY-MM-DD'. */
  date: string;
  createdAt: Date;
}

const reminderLogSchema = new Schema<IReminderLog>(
  {
    type: { type: String, enum: ['missed_checkin'], required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

reminderLogSchema.index({ type: 1, userId: 1, date: 1 }, { unique: true });

export const ReminderLog = model<IReminderLog>('ReminderLog', reminderLogSchema);
