import { z } from 'zod';

export const createTaskSchema = z.object({
  title: z.string().min(2, 'Title must be at least 2 characters'),
  description: z.string().optional(),
  status: z.enum(['todo', 'in_progress', 'review', 'done']).default('todo'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  deadline: z.coerce.date().nullable().optional(),
  assignedTo: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  attachments: z.array(z.string()).default([]),
});

export const updateTaskSchema = z.object({
  title: z.string().min(2).optional(),
  description: z.string().optional(),
  status: z.enum(['todo', 'in_progress', 'review', 'done']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  deadline: z.coerce.date().nullable().optional(),
  assignedTo: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  attachments: z.array(z.string()).optional(),
});

export const createCommentSchema = z.object({
  text: z.string().min(1, 'Comment text is required'),
  mentions: z.array(z.string()).default([]),
});

export const createVisitSchema = z.object({
  lat: z.number(),
  lng: z.number(),
  address: z.string().optional(),
  note: z.string().optional(),
  imageUrl: z.string().optional(),
  timestamp: z.coerce.date().optional(),
});

export const updateVisitSchema = z
  .object({
    lat: z.number().optional(),
    lng: z.number().optional(),
    address: z.string().optional(),
    note: z.string().optional(),
    imageUrl: z.string().nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const addChecklistItemSchema = z.object({
  text: z.string().min(1, 'Checklist item text is required'),
});

export const updateChecklistItemSchema = z
  .object({
    done: z.boolean().optional(),
    text: z.string().min(1, 'Checklist item text cannot be empty').optional(),
  })
  .refine((data) => data.done !== undefined || data.text !== undefined, {
    message: 'At least one of "done" or "text" must be provided',
  });

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type CreateVisitInput = z.infer<typeof createVisitSchema>;
export type UpdateVisitInput = z.infer<typeof updateVisitSchema>;
export type AddChecklistItemInput = z.infer<typeof addChecklistItemSchema>;
export type UpdateChecklistItemInput = z.infer<typeof updateChecklistItemSchema>;
