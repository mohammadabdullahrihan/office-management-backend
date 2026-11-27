import { Schema, model, Document, Types } from 'mongoose';

export type Role = 'admin' | 'moderator' | 'employee';
export type UserStatus = 'active' | 'inactive';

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
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['admin', 'moderator', 'employee'], default: 'employee', required: true },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', default: null },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    avatarUrl: { type: String },
    tokenVersion: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.passwordHash = undefined;
        ret.tokenVersion = undefined;
        ret.__v = undefined;
        return ret;
      },
    },
  }
);

userSchema.index({ role: 1 });
userSchema.index({ teamId: 1 });

export const User = model<IUser>('User', userSchema);
