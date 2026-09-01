import { z } from 'zod';

export const createTeamSchema = z.object({
  name: z.string().min(2, 'Team name must be at least 2 characters'),
  moderatorId: z.string().nullable().optional(),
});

export const updateTeamSchema = z.object({
  name: z.string().min(2).optional(),
  moderatorId: z.string().nullable().optional(),
});

export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;
