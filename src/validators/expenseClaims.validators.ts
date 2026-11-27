import { z } from 'zod';

export const createExpenseClaimSchema = z.object({
  visitId: z.string().optional(),
  taskId: z.string().optional(),
  category: z.enum(['mileage', 'transport', 'other']).default('other'),
  distanceKm: z.number().nonnegative().optional(),
  amount: z.number().positive('Amount must be greater than 0'),
  description: z.string().optional(),
  receiptUrl: z.string().optional(),
  date: z.coerce.date(),
});

export const reviewExpenseClaimSchema = z.object({
  status: z.enum(['approved', 'rejected']),
});

export type CreateExpenseClaimInput = z.infer<typeof createExpenseClaimSchema>;
export type ReviewExpenseClaimInput = z.infer<typeof reviewExpenseClaimSchema>;
