import { Schema, model, Document } from 'mongoose';

/**
 * Org-wide configuration — a singleton document (there is only ever one
 * row). Reads/writes always target the single existing document via
 * `findOne()` / `findOneAndUpdate({}, ..., {upsert:true})` rather than an
 * `_id` lookup, so there's no risk of accidentally creating a second row.
 */
export interface ISettings extends Document {
  officeLocation: { lat: number; lng: number };
  geofenceRadiusMeters: number;
  workingHours: { start: string; end: string };
  holidays: string[];
  /** IANA zone all working-hours / day-boundary logic runs in (utils/businessTime.ts). */
  timezone: string;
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
  },
  { timestamps: true }
);

export const Settings = model<ISettings>('Settings', settingsSchema);
