import { Schema, model, Document, Types } from 'mongoose';

export type ExpenseCategory = 'mileage' | 'transport' | 'other';
export type ExpenseClaimStatus = 'pending' | 'approved' | 'rejected';

export interface IExpenseClaim extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  visitId?: Types.ObjectId | null;
  taskId?: Types.ObjectId | null;
  category: ExpenseCategory;
  distanceKm?: number | null;
  amount: number;
  description?: string;
  // Uploaded separately via POST /api/uploads first, same convention as
  // Attendance's selfieUrl and Visit's imageUrl — only the resulting URL is
  // sent here.
  receiptUrl?: string;
  date: Date;
  status: ExpenseClaimStatus;
  reviewedBy?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const expenseClaimSchema = new Schema<IExpenseClaim>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    visitId: { type: Schema.Types.ObjectId, ref: 'Visit', default: null },
    taskId: { type: Schema.Types.ObjectId, ref: 'Task', default: null },
    category: { type: String, enum: ['mileage', 'transport', 'other'], default: 'other', required: true },
    distanceKm: { type: Number, default: null },
    // Whatever the claimant/frontend submits — never recomputed server-side
    // from distanceKm × Settings.mileageRatePerKm, so a later rate change
    // never silently rewrites an already-submitted claim's amount.
    amount: { type: Number, required: true },
    description: { type: String, trim: true },
    receiptUrl: { type: String },
    date: { type: Date, required: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

expenseClaimSchema.index({ userId: 1, status: 1 });

export const ExpenseClaim = model<IExpenseClaim>('ExpenseClaim', expenseClaimSchema);
