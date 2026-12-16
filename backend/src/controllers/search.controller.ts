import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { ok } from '../utils/respond';
import { globalSearch } from '../services/search.service';

export const search = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const q = String(req.query.q || '').trim();
  const results = await globalSearch(req.user!.id, q, Number(req.query.limit) || 8);
  return ok(res, results);
});
