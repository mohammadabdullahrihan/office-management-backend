import { z } from 'zod';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const createAttendanceCorrectionSchema = z
  .object({
    date: z.string().regex(isoDateRegex, 'date must be in YYYY-MM-DD format'),
    type: z.enum(['office', 'field']).default('office'),
    requestedCheckIn: z.coerce.date().optional(),
    requestedCheckOut: z.coerce.date().optional(),
    reason: z.string().min(2, 'Reason is required'),
  })
  .refine((data) => data.requestedCheckIn !== undefined || data.requestedCheckOut !== undefined, {
    message: 'At least one of requestedCheckIn or requestedCheckOut must be provided',
  });

export const reviewAttendanceCorrectionSchema = z.object({
  status: z.enum(['approved', 'rejected']),
});

export type CreateAttendanceCorrectionInput = z.infer<typeof createAttendanceCorrectionSchema>;
export type ReviewAttendanceCorrectionInput = z.infer<typeof reviewAttendanceCorrectionSchema>;
