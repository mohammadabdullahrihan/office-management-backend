import { Schema, model, Document, Types } from 'mongoose';
import { AttendanceType } from './Attendance';

export type AttendanceCorrectionStatus = 'pending' | 'approved' | 'rejected';

export interface IAttendanceCorrectionRequest extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  // Calendar day being corrected, "YYYY-MM-DD" — same plain-string
  // convention as Settings.holidays, not a Date, since this identifies a day
  // rather than a specific instant.
  date: string;
  type: AttendanceType;
  requestedCheckIn?: Date | null;
  requestedCheckOut?: Date | null;
  reason: string;
  status: AttendanceCorrectionStatus;
  reviewedBy?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const attendanceCorrectionRequestSchema = new Schema<IAttendanceCorrectionRequest>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true },
    type: { type: String, enum: ['office', 'field'], default: 'office', required: true },
    requestedCheckIn: { type: Date, default: null },
    requestedCheckOut: { type: Date, default: null },
    reason: { type: String, required: true, trim: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

attendanceCorrectionRequestSchema.index({ userId: 1, status: 1 });

export const AttendanceCorrectionRequest = model<IAttendanceCorrectionRequest>(
  'AttendanceCorrectionRequest',
  attendanceCorrectionRequestSchema
);
