import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { created, ok } from '../utils/respond';
import { clearRefreshCookie, REFRESH_COOKIE, setRefreshCookie } from '../utils/cookies';
import * as authService from '../services/auth.service';
import { verifyAccessToken } from '../utils/tokens';
import { env } from '../config/env';
import { HttpError } from '../utils/httpError';

const meta = (req: AuthenticatedRequest) => ({
  userAgent: req.headers['user-agent'],
  ip: req.ip,
});

export const register = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.registerUser(req.body, meta(req));
  setRefreshCookie(res, result.refreshToken);
  return created(res, { user: result.user, accessToken: result.accessToken });
});

export const login = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.loginUser(req.body, meta(req));
  setRefreshCookie(res, result.refreshToken);
  return ok(res, { user: result.user, accessToken: result.accessToken });
});

export const refresh = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.rotateRefreshToken(req.cookies?.[REFRESH_COOKIE], meta(req));
  setRefreshCookie(res, result.refreshToken);
  return ok(res, { user: result.user, accessToken: result.accessToken });
});

export const logout = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await authService.revokeRefreshToken(req.cookies?.[REFRESH_COOKIE]);
  clearRefreshCookie(res);
  return ok(res, { message: 'Signed out' });
});

export const me = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const user = await authService.getUserById(req.user!.id);
  return ok(res, { user });
});

export const updateMe = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const user = await authService.updateProfile(req.user!.id, req.body);
  return ok(res, { user });
});

export const updatePreferences = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const user = await authService.updatePreferences(req.user!.id, req.body);
    return ok(res, { user });
  },
);

export const changePassword = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const sessionId = req.headers.authorization
    ? verifyAccessToken(req.headers.authorization.replace('Bearer ', '')).sessionId
    : undefined;
  await authService.changePassword(
    req.user!.id,
    req.body.currentPassword,
    req.body.newPassword,
    sessionId,
  );
  return ok(res, { message: 'Password updated. Other sessions were signed out.' });
});

export const forgotPassword = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  if (env.isProduction && !env.emailConfigured) {
    throw new HttpError(503, 'Password reset email is not configured. Contact the app administrator.', 'EMAIL_NOT_CONFIGURED');
  }
  const result = await authService.forgotPassword(req.body.email);
  return ok(res, {
    message: 'If an account exists for that email, check your inbox for a reset link.',
    ...(result.devResetToken ? { devResetToken: result.devResetToken, resetUrl: result.resetUrl } : {}),
  });
});

export const resetPassword = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await authService.resetPassword(req.body.token, req.body.password);
  clearRefreshCookie(res);
  return ok(res, { message: 'Password reset. You can now sign in.' });
});

export const sessions = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const sessionId = req.headers.authorization
    ? verifyAccessToken(req.headers.authorization.replace('Bearer ', '')).sessionId
    : undefined;
  const items = await authService.listSessions(req.user!.id, sessionId);
  return ok(res, { sessions: items });
});

export const revokeSession = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await authService.revokeSession(req.user!.id, req.params.sessionId as string);
  return ok(res, { message: 'Session revoked' });
});

export const revokeOtherSessions = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const sessionId = req.headers.authorization
      ? verifyAccessToken(req.headers.authorization.replace('Bearer ', '')).sessionId
      : undefined;
    await authService.revokeAllSessions(req.user!.id, sessionId);
    return ok(res, { message: 'Other sessions signed out' });
  },
);
