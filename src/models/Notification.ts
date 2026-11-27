import { Schema, model, Document, Types } from 'mongoose';

export type NotificationType =
  | 'task_assigned'
  | 'task_updated'
  | 'comment_mention'
  | 'deadline_reminder'
  | 'checkin_reminder'
  | 'leave_status'
  | 'task_escalated'
  | 'attendance_correction_status'
  | 'expense_status'
  | 'general';

export interface INotification extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  body: string;
  type: NotificationType;
  readStatus: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true },
    body: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: [
        'task_assigned',
        'task_updated',
        'comment_mention',
        'deadline_reminder',
        'checkin_reminder',
        'leave_status',
        'task_escalated',
        'attendance_correction_status',
        'expense_status',
        'general',
      ],
      default: 'general',
    },
    readStatus: { type: Boolean, default: false },
  },
  { timestamps: true }
);

notificationSchema.index({ userId: 1, readStatus: 1, createdAt: -1 });

export const Notification = model<INotification>('Notification', notificationSchema);
