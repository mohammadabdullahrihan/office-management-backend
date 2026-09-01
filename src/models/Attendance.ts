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
  /**
   * Optional selfie captured at check-in time (per plan.md 5.2's "সেলফি/ফেস
   * ভেরিফিকেশন — চেক-ইনের সময় প্রতারণা রোধে"). Purely an add-on: never
   * required, never automatically verified against anything — it's a photo
   * an admin/moderator can glance at from the attendance record, the same
   * trust model as a visit's `imageUrl`.
   */
  selfieUrl?: string;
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
    selfieUrl: { type: String },
    status: { type: String, enum: ['present', 'late', 'early_checkout'], default: 'present' },
    notifiedLate: { type: Boolean, default: false },
  },
  { timestamps: true }
);

attendanceSchema.index({ userId: 1, checkIn: -1 });

export const Attendance = model<IAttendance>('Attendance', attendanceSchema);
