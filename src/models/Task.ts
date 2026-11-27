import { Schema, model, Document, Types } from 'mongoose';

export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';

export interface IChecklistItem {
  _id: Types.ObjectId;
  text: string;
  done: boolean;
  createdAt: Date;
}

export interface ITask extends Document {
  _id: Types.ObjectId;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  deadline?: Date | null;
  assignedTo: Types.ObjectId[];
  tags: string[];
  attachments: string[];
  checklist: Types.DocumentArray<IChecklistItem>;
  createdBy: Types.ObjectId;
  /**
   * Dedup markers for the scheduled reminder job (see src/services/reminders.ts).
   * Each is set the first (and only) time that reminder category fires for
   * this task, so a restart or a fresh 30-minute tick never re-notifies for
   * the same task/category twice. A task can legitimately receive both once
   * (approaching, then later overdue), which is why these are two distinct
   * fields rather than one boolean.
   */
  approachingReminderSentAt?: Date | null;
  overdueReminderSentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const checklistItemSchema = new Schema<IChecklistItem>(
  {
    text: { type: String, required: true, trim: true },
    done: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const taskSchema = new Schema<ITask>(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    status: {
      type: String,
      enum: ['todo', 'in_progress', 'review', 'done'],
      default: 'todo',
      required: true,
    },
    priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    deadline: { type: Date, default: null },
    assignedTo: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    tags: [{ type: String, trim: true }],
    attachments: [{ type: String }],
    checklist: { type: [checklistItemSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approachingReminderSentAt: { type: Date, default: null },
    overdueReminderSentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

taskSchema.index({ status: 1 });
taskSchema.index({ assignedTo: 1 });
taskSchema.index({ createdBy: 1 });
taskSchema.index({ status: 1, priority: 1 });
taskSchema.index({ status: 1, deadline: 1 }); // deadline reminders, overdue counts

export const Task = model<ITask>('Task', taskSchema);
