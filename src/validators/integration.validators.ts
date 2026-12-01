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
