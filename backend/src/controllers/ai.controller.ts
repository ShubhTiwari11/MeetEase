import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { ok } from '../utils/respond';
import { aiStatus, askMeetingQuestion, compareMeetings } from '../services/ai/ai.service';
import { sttStatus } from '../providers/stt';
import { resolveMeetingAccess } from '../services/access.service';
import { forbidden } from '../utils/httpError';

export const status = asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  return ok(res, {
    ai: aiStatus(),
    speech: sttStatus(),
  });
});

export const crossMeetingChat = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const result = await askMeetingQuestion({
      userId: req.user!.id,
      message: req.body.message,
      scope: 'cross-meeting',
      history: req.body.history,
    });
    return ok(res, result);
  },
);

export const compare = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const ids: string[] = Array.isArray(req.body.meetingIds) ? req.body.meetingIds : [];
  if (ids.length !== 2) {
    return res.status(400).json({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'Provide exactly two meeting ids' },
    });
  }
  for (const id of ids) {
    const access = await resolveMeetingAccess(id, req.user!.id);
    if (!access) throw forbidden('You do not have access to one of those meetings');
  }
  const result = await compareMeetings(ids);
  return ok(res, result);
});
