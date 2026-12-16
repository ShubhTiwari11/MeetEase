import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { ok } from '../utils/respond';
import { acceptInvitation, getInvitationPreview } from '../services/invitation.service';
import { User } from '../models/User';
import { unauthorized } from '../utils/httpError';

export const preview = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const user = await User.findById(req.user!.id).select('name email');
  if (!user) throw unauthorized('Account no longer exists');
  const data = await getInvitationPreview(req.params.token, {
    id: String(user._id),
    email: user.email,
    name: user.name,
  });
  return ok(res, data);
});

export const accept = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const user = await User.findById(req.user!.id).select('name email');
  if (!user) throw unauthorized('Account no longer exists');
  const data = await acceptInvitation(req.params.token, {
    id: String(user._id),
    email: user.email,
    name: user.name,
  });
  return ok(res, data);
});
