import { Schema, model, Document, Types } from 'mongoose';

/**
 * One apartment listing of the Princeton CRM, pushed in by the CRM
 * (POST /api/integrations/crm/apartment-records). Read-only in this app.
 *   apartment = CRM "All Apartment"  (model Apartment, every sub-list except VIP)
 *   vip       = CRM "VIP Apartment"  (model ApartmentVIP)
 * Owners, clients, buyers and visits are deliberately not synced (owner decision 2026-12-01).
 */
export const APARTMENT_KINDS = ['apartment', 'vip'] as const;
export type ApartmentKind = (typeof APARTMENT_KINDS)[number];

export interface ICrmApartmentRecord extends Document {
  _id: Types.ObjectId;
  kind: ApartmentKind;
  /** The CRM document id. */
  externalId: string;
  subCategory?: string;
  location?: string;
  /** Neighbourhood parsed from `location`, used for the area filter. */
  area?: string;
  size?: string;
  sizeSqft?: number | null;
  floor?: string;
  unit?: string;
  duration?: string;
  price?: string;
  /** `price` parsed into taka ("45 Lac" -> 4500000); null when it can't be read reliably. */
  priceValue?: number | null;
  facilities?: string;
  developer?: string;
  ownerName?: string;
  contactPhone?: string;
  name?: string;
  budget?: string;
  status?: string;
  reference?: string;
  remarks?: string;
  /** The CRM's own date on the record. */
  date?: Date | null;
  /** Any other non-empty CRM field, so nothing from the CRM is lost. */
  extra?: Record<string, string>;
  /** Soft-deleted in the CRM: hidden here but kept. */
  removed: boolean;
  syncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const crmApartmentRecordSchema = new Schema<ICrmApartmentRecord>(
  {
    kind: { type: String, enum: APARTMENT_KINDS, required: true },
    externalId: { type: String, required: true, trim: true },
    subCategory: { type: String, trim: true },
    location: { type: String, trim: true },
    area: { type: String, trim: true },
    size: { type: String, trim: true },
    sizeSqft: { type: Number, default: null },
    floor: { type: String, trim: true },
    unit: { type: String, trim: true },
    duration: { type: String, trim: true },
    price: { type: String, trim: true },
    priceValue: { type: Number, default: null },
    facilities: { type: String, trim: true },
    developer: { type: String, trim: true },
    ownerName: { type: String, trim: true },
    contactPhone: { type: String, trim: true },
    name: { type: String, trim: true },
    budget: { type: String, trim: true },
    status: { type: String, trim: true },
    reference: { type: String, trim: true },
    remarks: { type: String, trim: true },
    date: { type: Date, default: null },
    extra: { type: Schema.Types.Mixed, default: undefined },
    removed: { type: Boolean, default: false },
    syncedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

// One row per CRM record.
crmApartmentRecordSchema.index({ kind: 1, externalId: 1 }, { unique: true });
crmApartmentRecordSchema.index({ kind: 1, removed: 1, priceValue: 1 });
crmApartmentRecordSchema.index({ kind: 1, removed: 1, area: 1 });
crmApartmentRecordSchema.index({ syncedAt: -1 });

export const CrmApartmentRecord = model<ICrmApartmentRecord>('CrmApartmentRecord', crmApartmentRecordSchema);
