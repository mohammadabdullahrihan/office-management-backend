import { Schema, model, Document, Types } from 'mongoose';

/**
 * One money record of the Princeton CRM, pushed in by the CRM
 * (POST /api/integrations/crm/finance-records). Read-only in this app: the CRM is the system
 * of record, and this app never edits, creates or deletes these.
 *   income  = CRM ProjectIncome   (money received for a project)
 *   expense = CRM ProjectExpense  (money spent)
 *   invoice = CRM Invoice         (billed to a client; `paidAmount` is what has been paid)
 *   payment = CRM Payment         (a payment received against an invoice)
 *   quote   = CRM Quote           (an offer, not yet money)
 */
export const FINANCE_KINDS = ['income', 'expense', 'invoice', 'payment', 'quote'] as const;
export type FinanceKind = (typeof FINANCE_KINDS)[number];

export interface ICrmFinanceRecord extends Document {
  _id: Types.ObjectId;
  kind: FinanceKind;
  externalId: string;
  date?: Date | null;
  dueDate?: Date | null;
  amount: number;
  /** Invoices: how much of `amount` has been paid. */
  paidAmount: number;
  discount: number;
  currency: string;
  /** What it is for: remarks, description or the CRM's own title. */
  title?: string;
  category?: string;
  method?: string;
  /** Invoices: unpaid | partially | paid. Quotes: draft/sent etc. as the CRM stores it. */
  status?: string;
  /** Client or counter-party name. */
  party?: string;
  /** Invoice / payment / quote number as shown in the CRM. */
  number?: string;
  reference?: string;
  projectName?: string;
  notes?: string;
  extra?: Record<string, string>;
  removed: boolean;
  syncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const crmFinanceRecordSchema = new Schema<ICrmFinanceRecord>(
  {
    kind: { type: String, enum: FINANCE_KINDS, required: true },
    externalId: { type: String, required: true, trim: true },
    date: { type: Date, default: null },
    dueDate: { type: Date, default: null },
    amount: { type: Number, required: true, default: 0 },
    paidAmount: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    currency: { type: String, default: 'BDT', trim: true },
    title: { type: String, trim: true },
    category: { type: String, trim: true },
    method: { type: String, trim: true },
    status: { type: String, trim: true },
    party: { type: String, trim: true },
    number: { type: String, trim: true },
    reference: { type: String, trim: true },
    projectName: { type: String, trim: true },
    notes: { type: String, trim: true },
    extra: { type: Schema.Types.Mixed, default: undefined },
    removed: { type: Boolean, default: false },
    syncedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

crmFinanceRecordSchema.index({ kind: 1, externalId: 1 }, { unique: true });
crmFinanceRecordSchema.index({ kind: 1, removed: 1, date: -1 });
crmFinanceRecordSchema.index({ syncedAt: -1 });

export const CrmFinanceRecord = model<ICrmFinanceRecord>('CrmFinanceRecord', crmFinanceRecordSchema);
