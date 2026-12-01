import { Schema, model, Document, Types } from 'mongoose';

/**
 * One row of the Princeton CRM's "Executive Data" (a contact directory: serial no., name, phone, reference,
 * address), pushed in by the CRM (POST /api/integrations/crm/executives). Read-only in this app: no route
 * creates, edits or deletes a row. It holds personal phone numbers, so only admin and moderator can read it.
 */
export interface ICrmExecutive extends Document {
  _id: Types.ObjectId;
  /** The CRM document id. */
  externalId: string;
  /** The CRM's serial number as written ("01"). */
  sl?: string;
  /** `sl` as a number, for ordering the directory the way the CRM shows it. */
  slNo?: number | null;
  name?: string;
  phone?: string;
  /** Who referred or owns the contact ("MD PDL"). */
  reference?: string;
  address?: string;
  /** The CRM's own created date. */
  crmCreatedAt?: Date | null;
  /** Any other non-empty CRM field as text, so nothing is lost. */
  extra?: Record<string, string>;
  /** Deleted in the CRM: hidden here but kept. */
  removed: boolean;
  syncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const crmExecutiveSchema = new Schema<ICrmExecutive>(
  {
    externalId: { type: String, required: true, unique: true, trim: true },
    sl: { type: String, trim: true },
    slNo: { type: Number, default: null },
    name: { type: String, trim: true },
    phone: { type: String, trim: true },
    reference: { type: String, trim: true },
    address: { type: String, trim: true },
    crmCreatedAt: { type: Date, default: null },
    extra: { type: Schema.Types.Mixed, default: undefined },
    removed: { type: Boolean, default: false },
    syncedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

crmExecutiveSchema.index({ removed: 1, slNo: 1 });
crmExecutiveSchema.index({ removed: 1, reference: 1 });
crmExecutiveSchema.index({ syncedAt: -1 });

export const CrmExecutive = model<ICrmExecutive>('CrmExecutive', crmExecutiveSchema);
