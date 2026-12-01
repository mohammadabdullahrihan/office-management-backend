import { Schema, model, Document, Types } from 'mongoose';

export interface IVisit extends Document {
  _id: Types.ObjectId;
  taskId: Types.ObjectId;
  userId: Types.ObjectId;
  lat: number;
  lng: number;
  address?: string;
  note?: string;
  imageUrl?: string;
  timestamp: Date;
  /** Copied from the parent Task's own `propertyId` at creation time (see
   * visits.controller.ts's createVisit) — not independently settable, so a
   * property's visit count always matches "visits under one of its tasks". */
  propertyId?: Types.ObjectId | null;
  /** Same, for a task linked to a CRM apartment (P6-9). */
  apartmentRecordId?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const visitSchema = new Schema<IVisit>(
  {
    taskId: { type: Schema.Types.ObjectId, ref: 'Task', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    address: { type: String, trim: true },
    note: { type: String, trim: true },
    imageUrl: { type: String },
    timestamp: { type: Date, default: Date.now },
    propertyId: { type: Schema.Types.ObjectId, ref: 'Property', default: null },
    apartmentRecordId: { type: Schema.Types.ObjectId, ref: 'CrmApartmentRecord', default: null },
  },
  { timestamps: true }
);

visitSchema.index({ taskId: 1, timestamp: -1 });
visitSchema.index({ userId: 1, timestamp: -1 });
visitSchema.index({ apartmentRecordId: 1 });

export const Visit = model<IVisit>('Visit', visitSchema);
