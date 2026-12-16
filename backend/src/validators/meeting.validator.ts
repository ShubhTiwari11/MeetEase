import { z } from 'zod';

export const createMeetingSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(4000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  folderId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional(),
  status: z.enum(['scheduled']).optional(),
});

export const updateMeetingSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    folderId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional(),
    isFavourite: z.boolean().optional(),
    status: z.enum(['archived', 'completed', 'scheduled']).optional(),
  })
  .strict();

export const listMeetingsSchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(['scheduled', 'recording', 'processing', 'completed', 'archived', 'all']).optional(),
  scope: z.enum(['mine', 'shared', 'all']).optional(),
  folderId: z.string().optional(),
  tag: z.string().trim().max(40).optional(),
  participant: z.string().optional(),
  favourite: z.enum(['true', 'false']).optional(),
  deleted: z.enum(['true', 'false']).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  minDuration: z.coerce.number().nonnegative().optional(),
  maxDuration: z.coerce.number().nonnegative().optional(),
  sort: z.enum(['recent', 'oldest', 'title', 'duration', 'smart']).optional(),
  page: z.coerce.number().optional(),
  limit: z.coerce.number().optional(),
});

export const bulkDeleteMeetingsSchema = z.object({
  ids: z.array(z.string().regex(/^[a-f\d]{24}$/i, 'Invalid meeting id')).min(1).max(100),
});

export const folderSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

export const inviteSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().optional(),
    userId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    permission: z.enum(['viewer', 'editor']).default('viewer'),
    expiresInDays: z.coerce.number().int().min(1).max(30).default(7),
  })
  .refine((v) => Boolean(v.email || v.userId), {
    message: 'Provide an email address or an existing user',
    path: ['email'],
  });

export const shareSummarySchema = z.object({
  email: z.string().trim().toLowerCase().email().optional(),
  expiresInDays: z.coerce.number().int().min(1).max(30).default(14),
});

export const meetingVisibilitySchema = z.object({
  visibility: z.enum(['private', 'workspace']),
});

export type CreateMeetingInput = z.infer<typeof createMeetingSchema>;
export type UpdateMeetingInput = z.infer<typeof updateMeetingSchema>;
