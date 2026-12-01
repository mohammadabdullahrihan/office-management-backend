import { Schema, model, Document, Types } from 'mongoose';
import { NotificationType } from './Notification';

export type Role = 'admin' | 'moderator' | 'employee' | 'developer';
export type UserStatus = 'active' | 'inactive';

/**
 * Per-recipient opt-out switches, one per Notification `type` (see
 * models/Notification.ts — kept in sync automatically since this is keyed
 * off that same `NotificationType` union). Missing/undefined for any given
 * type — including every user created before this field existed, or before
 * a given type existed — must read as "on", never "off"; see
 * utils/notify.ts's `isNotificationEnabled()`, the only place allowed to
 * read this with a default.
 */
export type INotificationPreferences = Partial<Record<NotificationType, boolean>>;

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  passwordHash: string;
  role: Role;
  teamId?: Types.ObjectId | null;
  status: UserStatus;
  avatarUrl?: string;
  /**
   * Embedded in every refresh token as `tv`. Bumping it (password change,
   * role/team/status change, "sign out everywhere") invalidates every
   * refresh token issued before the bump — see controllers/auth.controller.ts
   * `refresh`. Access tokens are unaffected and simply expire (≤15 min).
   */
  tokenVersion: number;
  /** True after an admin reset or a bulk import (P7-1): the session is held to POST /auth/change-password. */
  mustChangePassword: boolean;
  /** A reset password stops working at login after this moment; null = no expiry (P7-1). */
  tempPasswordExpiresAt?: Date | null;
  notificationPreferences?: INotificationPreferences;
  createdAt: Date;
  updatedAt: Date;
}

// Every field defaults `true` — the absence of this whole sub-document
// (every user created before Phase 2) must behave identically to "all on".
const notificationPreferencesSchema = new Schema<INotificationPreferences>(
  {
    task_assigned: { type: Boolean, default: true },
    task_updated: { type: Boolean, default: true },
    comment_mention: { type: Boolean, default: true },
    deadline_reminder: { type: Boolean, default: true },
    checkin_reminder: { type: Boolean, default: true },
    leave_status: { type: Boolean, default: true },
    task_escalated: { type: Boolean, default: true },
    attendance_correction_status: { type: Boolean, default: true },
    expense_status: { type: Boolean, default: true },
    general: { type: Boolean, default: true },
  },
  { _id: false }
);

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['admin', 'moderator', 'employee', 'developer'], default: 'employee', required: true },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', default: null },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    avatarUrl: { type: String },
    tokenVersion: { type: Number, default: 0 },
    mustChangePassword: { type: Boolean, default: false },
    tempPasswordExpiresAt: { type: Date, default: null },
    notificationPreferences: { type: notificationPreferencesSchema, default: () => ({}) },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.passwordHash = undefined;
        ret.tokenVersion = undefined;
        ret.tempPasswordExpiresAt = undefined;
        ret.__v = undefined;
        return ret;
      },
    },
  }
);

userSchema.index({ role: 1 });
userSchema.index({ teamId: 1 });

export const User = model<IUser>('User', userSchema);
