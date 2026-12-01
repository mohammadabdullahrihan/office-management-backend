import { Schema, model, Document, Types } from 'mongoose';

export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';
export type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly';

export interface IRecurrence {
  frequency: RecurrenceFrequency;
  interval: number;
  endDate?: Date | null;
  // Next time services/reminders.ts's checkRecurringTasks should generate a
  // fresh instance from this template — advanced by frequency×interval each
  // time it fires.
  nextRunAt: Date;
}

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
  /** Optional link to a Property (see models/Property.ts) — visits logged
   * against this task inherit it automatically (see visits.controller.ts). */
  propertyId?: Types.ObjectId | null;
  /** Optional link to a CRM apartment (see models/CrmApartmentRecord.ts), P6-9. A task has a
   * `propertyId` or an `apartmentRecordId`, never both. Visits inherit it like `propertyId`. */
  apartmentRecordId?: Types.ObjectId | null;
  /**
   * Only ever set on a "template" task — the one the user actually
   * configured a repeat schedule on. A task generated FROM a template never
   * gets its own `recurrence`, which is what stops a generated instance from
   * ever being treated as a further template itself (no infinite chains).
   */
  recurrence?: IRecurrence | null;
  /** Set only on a generated instance, pointing back at its template. Absent
   * on the template itself and on any non-recurring task. */
  recurringParentId?: Types.ObjectId | null;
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
  /**
   * Dedup marker for the SLA-escalation check (see
   * src/services/reminders.ts's `checkOverdueEscalation`) — set the first
   * (and only) time a task gets escalated to every admin for having been
   * overdue past `ESCALATION_AFTER_DAYS`. Distinct from
   * `overdueReminderSentAt` (which fires once, immediately on becoming
   * overdue, to assignees/creator) — escalation fires later, and always to
   * every admin regardless of the creator's role.
   */
  escalatedAt?: Date | null;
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

const recurrenceSchema = new Schema<IRecurrence>(
  {
    frequency: { type: String, enum: ['daily', 'weekly', 'monthly'], required: true },
    interval: { type: Number, required: true, min: 1, default: 1 },
    endDate: { type: Date, default: null },
    nextRunAt: { type: Date, required: true },
  },
  { _id: false }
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
    propertyId: { type: Schema.Types.ObjectId, ref: 'Property', default: null },
    apartmentRecordId: { type: Schema.Types.ObjectId, ref: 'CrmApartmentRecord', default: null },
    recurrence: { type: recurrenceSchema, default: null },
    recurringParentId: { type: Schema.Types.ObjectId, ref: 'Task', default: null },
    checklist: { type: [checklistItemSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approachingReminderSentAt: { type: Date, default: null },
    overdueReminderSentAt: { type: Date, default: null },
    escalatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

taskSchema.index({ status: 1 });
taskSchema.index({ assignedTo: 1 });
taskSchema.index({ createdBy: 1 });
taskSchema.index({ apartmentRecordId: 1 });
taskSchema.index({ status: 1, priority: 1 });
taskSchema.index({ status: 1, deadline: 1 }); // deadline reminders, overdue counts

export const Task = model<ITask>('Task', taskSchema);
