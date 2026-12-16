import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { created, noContent, ok } from '../utils/respond';
import * as meetingService from '../services/meeting.service';

export const list = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const folders = await meetingService.listFolders(req.user!.id);
  return ok(res, { folders });
});

export const create = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const folder = await meetingService.createFolder(req.user!.id, req.body);
  return created(res, { folder });
});

export const update = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const folder = await meetingService.updateFolder(req.user!.id, req.params.id, req.body);
  return ok(res, { folder });
});

export const remove = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await meetingService.deleteFolder(req.user!.id, req.params.id);
  return noContent(res);
});
