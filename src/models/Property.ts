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
  /** Set when the row was pushed from another system. Only 'crm' exists today (Princeton CRM). */
  source?: 'crm' | null;
  /** The id of the record in the source system. Unique together with `source`. */
  externalId?: string | null;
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
    source: { type: String, enum: ['crm'], default: null },
    externalId: { type: String, trim: true, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

propertySchema.index({ status: 1 });
// One office row per CRM record; rows created in the office have no externalId and are not constrained.
propertySchema.index(
  { source: 1, externalId: 1 },
  { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } }
);
propertySchema.index({ title: 'text', address: 'text' });

export const Property = model<IProperty>('Property', propertySchema);
