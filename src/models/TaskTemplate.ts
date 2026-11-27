import { Schema, model, Document, Types } from 'mongoose';
import { TaskPriority } from './Task';

export interface ITaskTemplateChecklistItem {
  text: string;
}

export interface ITaskTemplate extends Document {
  _id: Types.ObjectId;
  name: string;
  title: string;
  description?: string;
  priority: TaskPriority;
  tags: string[];
  checklist: ITaskTemplateChecklistItem[];
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const templateChecklistItemSchema = new Schema<ITaskTemplateChecklistItem>(
  { text: { type: String, required: true, trim: true } },
  { _id: false }
);

const taskTemplateSchema = new Schema<ITaskTemplate>(
  {
    // Distinct from `title` — `name` is the label shown in the "start from
    // template" picker (e.g. "Foundation survey checklist"), while `title`
    // is what gets copied into the new task's own title field. They're
    // usually the same, but letting them differ means a template can be
    // named more descriptively than the task title it produces.
    name: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    tags: [{ type: String, trim: true }],
    checklist: { type: [templateChecklistItemSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

export const TaskTemplate = model<ITaskTemplate>('TaskTemplate', taskTemplateSchema);
