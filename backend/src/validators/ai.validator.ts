import { z } from 'zod';

export const chatSchema = z.object({
  message: z.string().trim().min(1, 'Ask a question').max(2000),
  scope: z.enum(['meeting', 'cross-meeting']).default('meeting'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4000),
      }),
    )
    .max(12)
    .optional(),
});

export const editTranscriptSchema = z.object({
  text: z.string().trim().min(1).max(20_000).optional(),
  speakerId: z.string().trim().min(1).max(80).optional(),
});

export const speakerRenameSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
});

export const updateSummarySchema = z.object({
  executiveSummary: z.string().max(8000).optional(),
  overview: z.string().max(8000).optional(),
  discussionPoints: z
    .array(
      z.object({
        topic: z.string().max(200),
        details: z.string().max(2000),
        timestamp: z.number().optional(),
      }),
    )
    .max(50)
    .optional(),
  keyTakeaways: z.array(z.string().max(500)).max(30).optional(),
  decisions: z
    .array(z.object({ text: z.string().max(1000), timestamp: z.number().optional() }))
    .max(30)
    .optional(),
  problems: z.array(z.string().max(1000)).max(30).optional(),
  unresolvedQuestions: z.array(z.string().max(1000)).max(30).optional(),
  quotes: z
    .array(
      z.object({
        text: z.string().max(1000),
        speaker: z.string().max(120).optional(),
        timestamp: z.number().optional(),
      }),
    )
    .max(20)
    .optional(),
  nextSteps: z.array(z.string().max(1000)).max(30).optional(),
  followUpRecommendations: z.array(z.string().max(1000)).max(30).optional(),
  topics: z.array(z.string().max(100)).max(30).optional(),
});

export const generateSummarySchema = z.object({
  regenerate: z.boolean().optional(),
  language: z.string().max(12).optional(),
});

export const exportFormatSchema = z.object({
  format: z.enum(['txt', 'srt', 'vtt', 'json', 'md']).default('txt'),
});

export const inviteAcceptSchema = z.object({});

export const crossSearchSchema = z.object({
  q: z.string().trim().min(2).max(200),
  limit: z.coerce.number().min(1).max(50).optional(),
});

export const digestSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
});

export const agendaSchema = z.object({
  context: z.string().max(2000).optional(),
});
