import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { ok } from '../utils/respond';
import { getPublicSummary } from '../services/summaryShare.service';

/** Unauthenticated, summary-only endpoint for public share links. */
export const summary = asyncHandler(async (req: Request, res: Response) => {
  const data = await getPublicSummary(req.params.token);
  return ok(res, data);
});
