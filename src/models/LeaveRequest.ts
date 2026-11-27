import { Schema, model, Document, Types } from 'mongoose';

export type LeaveStatus = 'pending' | 'approved' | 'rejected';
export type LeaveType = 'casual' | 'sick' | 'earned' | 'unpaid';

export interface ILeaveRequest extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  startDate: Date;
  endDate: Date;
  reason: string;
  status: LeaveStatus;
  // Defaults 'casual' for backward compatibility — every row created before
  // this field existed reads as a casual-leave request, which is the most
  // common case and keeps their leave-balance math from silently changing.
  type: LeaveType;
  reviewedBy?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const leaveRequestSchema = new Schema<ILeaveRequest>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    reason: { type: String, required: true, trim: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    type: { type: String, enum: ['casual', 'sick', 'earned', 'unpaid'], default: 'casual' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

leaveRequestSchema.index({ userId: 1, status: 1 });
leaveRequestSchema.index({ status: 1, createdAt: -1 }); // pending approvals list / dashboard count

export const LeaveRequest = model<ILeaveRequest>('LeaveRequest', leaveRequestSchema);
