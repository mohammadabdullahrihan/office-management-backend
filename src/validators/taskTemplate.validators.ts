import { z } from 'zod';

export const createTaskTemplateSchema = z.object({
  name: z.string().min(2, 'Template name must be at least 2 characters'),
  title: z.string().min(2, 'Title must be at least 2 characters'),
  description: z.string().optional(),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  tags: z.array(z.string()).default([]),
  checklist: z.array(z.object({ text: z.string().min(1) })).default([]),
});

export const updateTaskTemplateSchema = z.object({
  name: z.string().min(2).optional(),
  title: z.string().min(2).optional(),
  description: z.string().optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  tags: z.array(z.string()).optional(),
  checklist: z.array(z.object({ text: z.string().min(1) })).optional(),
});

export type CreateTaskTemplateInput = z.infer<typeof createTaskTemplateSchema>;
export type UpdateTaskTemplateInput = z.infer<typeof updateTaskTemplateSchema>;
