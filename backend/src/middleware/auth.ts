import { NextFunction, Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { unauthorized } from '../utils/httpError';
import { tryVerifyAccessToken } from '../utils/tokens';
import { User } from '../models/User';

function extractToken(req: AuthenticatedRequest): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

/** Requires a valid access token and an existing user. */
export async function requireAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractToken(req);
    if (!token) throw unauthorized();
    const payload = tryVerifyAccessToken(token);
    if (!payload) throw unauthorized('Session expired. Please sign in again.');

    const user = await User.findById(payload.sub).select('_id name email role');
    if (!user) throw unauthorized('Account no longer exists');

    req.user = { id: String(user._id), role: user.role };
    next();
  } catch (err) {
    next(err);
  }
}

/** Attaches the user if a valid token exists, but never blocks the request. */
export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractToken(req);
  if (!token) return next();
  const payload = tryVerifyAccessToken(token);
  if (payload) {
    const user = await User.findById(payload.sub).select('_id role');
    if (user) req.user = { id: String(user._id), role: user.role };
  }
  next();
}

export function requireAdmin(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): void {
  if (req.user?.role !== 'admin') return next(unauthorized('Admin access required'));
  next();
}
