import { z } from 'zod';

// Kept in sync by hand with `NotificationType` (models/Notification.ts) and
// the sub-schema in models/User.ts — one optional boolean per category.
export const notificationPreferencesSchema = z
  .object({
    task_assigned: z.boolean().optional(),
    task_updated: z.boolean().optional(),
    comment_mention: z.boolean().optional(),
    deadline_reminder: z.boolean().optional(),
    checkin_reminder: z.boolean().optional(),
    leave_status: z.boolean().optional(),
    task_escalated: z.boolean().optional(),
    attendance_correction_status: z.boolean().optional(),
    expense_status: z.boolean().optional(),
    general: z.boolean().optional(),
  })
  .partial();

export const createUserSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  phone: z.string().optional(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  role: z.enum(['admin', 'moderator', 'employee', 'developer']).default('employee'),
  teamId: z.string().nullable().optional(),
  status: z.enum(['active', 'inactive']).default('active'),
  avatarUrl: z.string().optional(),
});

export const updateUserSchema = z.object({
  name: z.string().min(2).optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  password: z.string().min(6).optional(),
  role: z.enum(['admin', 'moderator', 'employee', 'developer']).optional(),
  teamId: z.string().nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  avatarUrl: z.string().optional(),
  // Self-service only in practice (see updateUser's restrictedFields list,
  // which deliberately does NOT include this — any signed-in user may PATCH
  // their own notification preferences via this same endpoint).
  notificationPreferences: notificationPreferencesSchema.optional(),
});

// One row of a bulk-import payload — mirrors createUserSchema minus
// `password` (generated server-side per row) and `status`/`avatarUrl`
// (not part of the bulk-import contract, see API_CONTRACT.md).
export const importUserRowSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  phone: z.string().optional(),
  role: z.enum(['admin', 'moderator', 'employee', 'developer'], {
    errorMap: () => ({ message: 'Role must be admin, moderator, or employee' }),
  }),
  teamId: z.string().nullable().optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type ImportUserRow = z.infer<typeof importUserRowSchema>;
