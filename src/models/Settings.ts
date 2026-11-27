import { Schema, model, Document } from 'mongoose';

/**
 * Org-wide configuration — a singleton document (there is only ever one
 * row). Reads/writes always target the single existing document via
 * `findOne()` / `findOneAndUpdate({}, ..., {upsert:true})` rather than an
 * `_id` lookup, so there's no risk of accidentally creating a second row.
 */
export interface ILeavePolicy {
  casual: number;
  sick: number;
  earned: number;
}

export interface ISettings extends Document {
  officeLocation: { lat: number; lng: number };
  geofenceRadiusMeters: number;
  workingHours: { start: string; end: string };
  holidays: string[];
  /** IANA zone all working-hours / day-boundary logic runs in (utils/businessTime.ts). */
  timezone: string;
  // Annual allocation per leave type, in days — used to compute each
  // employee's remaining leave balance (allocation minus approved days taken
  // this calendar year, see GET /api/leave-requests/balance/me).
  leavePolicy: ILeavePolicy;
  // Suggested reimbursement rate for a mileage-category expense claim (see
  // models/ExpenseClaim.ts) — purely a frontend auto-fill hint, the claim's
  // own `amount` is whatever gets submitted, never recomputed server-side.
  mileageRatePerKm: number;
  // How many days a task may sit overdue before services/reminders.ts's
  // checkOverdueEscalation notifies every admin about it. Configurable here
  // instead of a hardcoded constant so different orgs can tune how
  // aggressively they want that escalation to fire.
  escalationAfterDays: number;
  createdAt: Date;
  updatedAt: Date;
}

const settingsSchema = new Schema<ISettings>(
  {
    officeLocation: {
      lat: { type: Number, required: true, default: 23.7808 },
      lng: { type: Number, required: true, default: 90.2792 },
    },
    geofenceRadiusMeters: { type: Number, required: true, default: 150 },
    workingHours: {
      start: { type: String, required: true, default: '09:00' },
      end: { type: String, required: true, default: '18:00' },
    },
    holidays: { type: [String], default: [] },
    timezone: { type: String, required: true, default: 'Asia/Dhaka' },
    leavePolicy: {
      casual: { type: Number, required: true, default: 10 },
      sick: { type: Number, required: true, default: 10 },
      earned: { type: Number, required: true, default: 15 },
    },
    mileageRatePerKm: { type: Number, required: true, default: 10 },
    escalationAfterDays: { type: Number, required: true, default: 2 },
  },
  { timestamps: true }
);

export const Settings = model<ISettings>('Settings', settingsSchema);
