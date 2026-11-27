import { Schema, model, Document, Types } from 'mongoose';

export interface IActivityLog extends Document {
  _id: Types.ObjectId;
  actorId: Types.ObjectId;
  action: string;
  target: string;
  meta?: Record<string, unknown>;
  timestamp: Date;
}

const activityLogSchema = new Schema<IActivityLog>({
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  action: { type: String, required: true, trim: true },
  target: { type: String, required: true, trim: true },
  meta: { type: Schema.Types.Mixed, default: {} },
  timestamp: { type: Date, default: Date.now },
});

activityLogSchema.index({ actorId: 1, timestamp: -1 });
activityLogSchema.index({ target: 1, timestamp: -1 });
activityLogSchema.index({ timestamp: -1 }); // admin audit log, newest first
activityLogSchema.index({ action: 1, timestamp: -1 }); // audit log action filter

export const ActivityLog = model<IActivityLog>('ActivityLog', activityLogSchema);
