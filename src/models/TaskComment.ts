import { Schema, model, Document, Types } from 'mongoose';

export interface ITaskComment extends Document {
  _id: Types.ObjectId;
  taskId: Types.ObjectId;
  userId: Types.ObjectId;
  text: string;
  mentions: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const taskCommentSchema = new Schema<ITaskComment>(
  {
    taskId: { type: Schema.Types.ObjectId, ref: 'Task', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true },
    mentions: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);

taskCommentSchema.index({ taskId: 1, createdAt: -1 });

export const TaskComment = model<ITaskComment>('TaskComment', taskCommentSchema);
