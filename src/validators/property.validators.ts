import { z } from 'zod';

export const createPropertySchema = z.object({
  title: z.string().min(2, 'Title must be at least 2 characters'),
  address: z.string().min(2, 'Address is required'),
  lat: z.number().optional(),
  lng: z.number().optional(),
  status: z.enum(['available', 'reserved', 'sold', 'rented']).default('available'),
  notes: z.string().optional(),
  contactName: z.string().optional(),
  contactPhone: z.string().optional(),
});

export const updatePropertySchema = z.object({
  title: z.string().min(2).optional(),
  address: z.string().min(2).optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  status: z.enum(['available', 'reserved', 'sold', 'rented']).optional(),
  notes: z.string().optional(),
  contactName: z.string().optional(),
  contactPhone: z.string().optional(),
});

// One row of a bulk-import payload — mirrors user.validators.ts's
// importUserRowSchema shape/spirit. `status` isn't part of the import
// contract (every imported property starts 'available', same as a plain
// createPropertySchema default) — matches importUserRowSchema also
// excluding fields that have a sensible default.
export const importPropertyRowSchema = z.object({
  title: z.string().min(2, 'Title must be at least 2 characters'),
  address: z.string().min(2, 'Address is required'),
  contactName: z.string().optional(),
  contactPhone: z.string().optional(),
});

export type CreatePropertyInput = z.infer<typeof createPropertySchema>;
export type UpdatePropertyInput = z.infer<typeof updatePropertySchema>;
export type ImportPropertyRow = z.infer<typeof importPropertyRowSchema>;
