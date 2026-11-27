import { z } from 'zod';

const locationSchema = z.object({
  lat: z.number(),
  lng: z.number(),
});

export const checkInSchema = z.object({
  type: z.enum(['office', 'field']).default('office'),
  location: locationSchema.optional(),
  // Optional selfie — see Attendance.ts's `selfieUrl` doc comment. Uploaded
  // separately via POST /api/uploads first; only the resulting URL is sent here.
  selfieUrl: z.string().optional(),
});

export const checkOutSchema = z.object({
  location: locationSchema.optional(),
});

export const createLeaveRequestSchema = z.object({
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  reason: z.string().min(2, 'Reason is required'),
  type: z.enum(['casual', 'sick', 'earned', 'unpaid']).default('casual'),
});

export const reviewLeaveRequestSchema = z.object({
  status: z.enum(['approved', 'rejected']),
});

export type CheckInInput = z.infer<typeof checkInSchema>;
export type CheckOutInput = z.infer<typeof checkOutSchema>;
export type CreateLeaveRequestInput = z.infer<typeof createLeaveRequestSchema>;
export type ReviewLeaveRequestInput = z.infer<typeof reviewLeaveRequestSchema>;
