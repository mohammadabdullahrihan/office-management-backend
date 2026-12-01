import { z } from 'zod';

export const CRM_SYNC_MAX_ITEMS = 200;

/** One CRM record to upsert into `properties`, keyed by the CRM's own id. */
export const crmPropertyItemSchema = z.object({
  externalId: z.string().trim().min(1).max(64),
  title: z.string().trim().min(2, 'Title must be at least 2 characters').max(200),
  address: z.string().trim().min(2, 'Address is required').max(300),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  // Optional on purpose: office staff own the status once a row exists. Sent only when the CRM knows better.
  status: z.enum(['available', 'reserved', 'sold', 'rented']).optional(),
  notes: z.string().max(2000).optional(),
  contactName: z.string().trim().max(120).optional(),
  contactPhone: z.string().trim().max(40).optional(),
});

export const syncCrmPropertiesSchema = z.object({
  items: z.array(crmPropertyItemSchema).min(1).max(CRM_SYNC_MAX_ITEMS),
});

export type CrmPropertyItem = z.infer<typeof crmPropertyItemSchema>;
export type SyncCrmPropertiesInput = z.infer<typeof syncCrmPropertiesSchema>;

// ---------------------------------------------------------------------------
// Apartment records and finance records (P6-4, P6-5)
// ---------------------------------------------------------------------------
import { APARTMENT_KINDS } from '../models/CrmApartmentRecord';
import { FINANCE_KINDS } from '../models/CrmFinanceRecord';

export const CRM_RECORDS_MAX_ITEMS = 200;

const text = (max: number) => z.string().trim().max(max).optional();

/** Any other CRM field, as text. Bounded so one record cannot grow without limit. */
const extraSchema = z.record(z.string().max(60), z.string().max(500)).refine((o) => Object.keys(o).length <= 40, {
  message: 'extra may hold at most 40 fields',
});

const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), { message: 'Must be an ISO date' })
  .nullable()
  .optional();

export const crmApartmentRecordItemSchema = z.object({
  kind: z.enum(APARTMENT_KINDS),
  externalId: z.string().trim().min(1).max(64),
  subCategory: text(60),
  location: text(300),
  size: text(80),
  floor: text(80),
  unit: text(60),
  duration: text(80),
  price: text(80),
  facilities: text(300),
  developer: text(120),
  ownerName: text(120),
  contactPhone: text(40),
  name: text(120),
  budget: text(80),
  status: text(60),
  reference: text(300),
  remarks: text(1000),
  date: isoDate,
  extra: extraSchema.optional(),
  removed: z.boolean().optional(),
});

export const syncCrmApartmentRecordsSchema = z.object({
  items: z.array(crmApartmentRecordItemSchema).min(1).max(CRM_RECORDS_MAX_ITEMS),
});

export const crmFinanceRecordItemSchema = z.object({
  kind: z.enum(FINANCE_KINDS),
  externalId: z.string().trim().min(1).max(64),
  date: isoDate,
  dueDate: isoDate,
  amount: z.number().finite(),
  paidAmount: z.number().finite().optional(),
  discount: z.number().finite().optional(),
  currency: z.string().trim().max(8).optional(),
  title: text(500),
  category: text(120),
  method: text(80),
  status: text(60),
  party: text(200),
  number: text(40),
  reference: text(300),
  projectName: text(200),
  notes: text(2000),
  extra: extraSchema.optional(),
  removed: z.boolean().optional(),
});

export const syncCrmFinanceRecordsSchema = z.object({
  items: z.array(crmFinanceRecordItemSchema).min(1).max(CRM_RECORDS_MAX_ITEMS),
});

export type CrmApartmentRecordItem = z.infer<typeof crmApartmentRecordItemSchema>;
export type CrmFinanceRecordItem = z.infer<typeof crmFinanceRecordItemSchema>;
export type SyncCrmApartmentRecordsInput = z.infer<typeof syncCrmApartmentRecordsSchema>;
export type SyncCrmFinanceRecordsInput = z.infer<typeof syncCrmFinanceRecordsSchema>;

// ---------------------------------------------------------------------------
// Executive data (P6-7)
// ---------------------------------------------------------------------------
export const crmExecutiveItemSchema = z.object({
  externalId: z.string().trim().min(1).max(64),
  sl: text(40),
  name: text(200),
  phone: text(60),
  reference: text(300),
  address: text(500),
  date: isoDate,
  extra: extraSchema.optional(),
  removed: z.boolean().optional(),
});

export const syncCrmExecutivesSchema = z.object({
  items: z.array(crmExecutiveItemSchema).min(1).max(CRM_RECORDS_MAX_ITEMS),
});

export type CrmExecutiveItem = z.infer<typeof crmExecutiveItemSchema>;
export type SyncCrmExecutivesInput = z.infer<typeof syncCrmExecutivesSchema>;

