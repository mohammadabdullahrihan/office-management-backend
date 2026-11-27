import { Schema, model, Document, Types } from 'mongoose';

export type PropertyStatus = 'available' | 'reserved' | 'sold' | 'rented';

export interface IProperty extends Document {
  _id: Types.ObjectId;
  title: string;
  address: string;
  lat?: number | null;
  lng?: number | null;
  status: PropertyStatus;
  notes?: string;
  // Lightweight contact info — a client/owner/agent to reach about this
  // property. Deliberately not a separate Contact/Lead entity (that's a
  // bigger CRM feature, out of scope here); just enough to know who to call.
  contactName?: string;
  contactPhone?: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const propertySchema = new Schema<IProperty>(
  {
    title: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    status: { type: String, enum: ['available', 'reserved', 'sold', 'rented'], default: 'available' },
    notes: { type: String, trim: true },
    contactName: { type: String, trim: true },
    contactPhone: { type: String, trim: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

propertySchema.index({ status: 1 });
propertySchema.index({ title: 'text', address: 'text' });

export const Property = model<IProperty>('Property', propertySchema);
