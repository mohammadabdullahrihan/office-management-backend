import { z } from 'zod';

export const createUserSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  phone: z.string().optional(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  role: z.enum(['admin', 'moderator', 'employee']).default('employee'),
  teamId: z.string().nullable().optional(),
  status: z.enum(['active', 'inactive']).default('active'),
  avatarUrl: z.string().optional(),
});

export const updateUserSchema = z.object({
  name: z.string().min(2).optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  password: z.string().min(6).optional(),
  role: z.enum(['admin', 'moderator', 'employee']).optional(),
  teamId: z.string().nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  avatarUrl: z.string().optional(),
});

// One row of a bulk-import payload — mirrors createUserSchema minus
// `password` (generated server-side per row) and `status`/`avatarUrl`
// (not part of the bulk-import contract, see API_CONTRACT.md).
export const importUserRowSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  phone: z.string().optional(),
  role: z.enum(['admin', 'moderator', 'employee'], {
    errorMap: () => ({ message: 'Role must be admin, moderator, or employee' }),
  }),
  teamId: z.string().nullable().optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type ImportUserRow = z.infer<typeof importUserRowSchema>;
