import { z } from 'zod';

export const createTaskSchema = z.object({
  meetingId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(4000).optional(),
  assigneeName: z.string().trim().max(120).optional(),
  assigneeUserId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  deadline: z.string().datetime().nullable().optional(),
  deadlineText: z.string().max(200).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  status: z.enum(['todo', 'in_progress', 'done', 'cancelled']).optional(),
  dependencies: z.array(z.string().trim().max(200)).max(10).optional(),
  context: z.string().max(2000).optional(),
  sourceTimestamp: z.number().nonnegative().optional(),
  sourceSpeaker: z.string().max(120).optional(),
});

export const updateTaskSchema = createTaskSchema.partial().strict();

export const listTasksSchema = z.object({
  status: z.enum(['todo', 'in_progress', 'done', 'cancelled', 'open', 'all']).optional(),
  assignee: z.string().max(200).optional(),
  meetingId: z.string().optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent', 'all']).optional(),
  deadline: z.enum(['overdue', 'today', 'week', 'month', 'none', 'all']).optional(),
  q: z.string().trim().max(200).optional(),
  sort: z.enum(['priority', 'deadline', 'recent', 'title']).optional(),
  page: z.coerce.number().optional(),
  limit: z.coerce.number().optional(),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
