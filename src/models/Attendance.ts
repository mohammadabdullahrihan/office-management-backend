import { Schema, model, Document, Types } from 'mongoose';

export type AttendanceType = 'office' | 'field';
export type AttendanceStatus = 'present' | 'late' | 'early_checkout';

export interface IGeoLocation {
  lat: number;
  lng: number;
}

export interface IAttendance extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: AttendanceType;
  checkIn: Date;
  checkOut?: Date | null;
  checkInLocation?: IGeoLocation;
  checkOutLocation?: IGeoLocation;
  status: AttendanceStatus;
  /**
   * Dedup marker for the "late check-in" scheduled reminder (see
   * src/services/reminders.ts) — set true once the moderator/admin have
   * been notified about this late record, so a restart or a fresh
   * 15-minute tick never re-notifies for the same record.
   */
  notifiedLate: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const geoLocationSchema = new Schema<IGeoLocation>(
  {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  { _id: false }
);

const attendanceSchema = new Schema<IAttendance>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['office', 'field'], default: 'office', required: true },
    checkIn: { type: Date, required: true },
    checkOut: { type: Date, default: null },
    checkInLocation: { type: geoLocationSchema },
    checkOutLocation: { type: geoLocationSchema },
    status: { type: String, enum: ['present', 'late', 'early_checkout'], default: 'present' },
    notifiedLate: { type: Boolean, default: false },
  },
  { timestamps: true }
);

attendanceSchema.index({ userId: 1, checkIn: -1 });

export const Attendance = model<IAttendance>('Attendance', attendanceSchema);
