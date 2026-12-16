import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { User, IUser } from '../models/User';
import { Session } from '../models/Session';
import { env } from '../config/env';
import { HttpError, badRequest, conflict, unauthorized } from '../utils/httpError';
import { generateRefreshSecret, hashToken, signAccessToken } from '../utils/tokens';
import { sendPasswordResetEmail } from './email.service';
import { logger } from '../utils/logger';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  role: 'user' | 'admin';
  preferences: IUser['preferences'];
  createdAt: Date;
}

export function toPublicUser(user: any): PublicUser {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    avatar: user.avatar,
    role: user.role,
    preferences: user.preferences,
    createdAt: user.createdAt,
  };
}

function refreshExpiry(): Date {
  return new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

async function createSession(userId: string, meta: { userAgent?: string; ip?: string }, familyId?: string) {
  const raw = generateRefreshSecret();
  const session = await Session.create({
    userId,
    tokenHash: hashToken(raw),
    familyId: familyId || crypto.randomUUID(),
    userAgent: meta.userAgent?.slice(0, 400),
    ip: meta.ip?.slice(0, 64),
    expiresAt: refreshExpiry(),
  });
  return { raw, session };
}

function accessTokenFor(user: { _id: mongoose.Types.ObjectId; role: 'user' | 'admin' }, sessionId: string) {
  return signAccessToken({
    sub: String(user._id),
    role: user.role,
    sessionId,
    type: 'access',
  });
}

export async function registerUser(
  input: { name: string; email: string; password: string },
  meta: { userAgent?: string; ip?: string },
) {
  const existing = await User.findOne({ email: input.email });
  if (existing) throw conflict('An account with this email already exists');

  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await User.create({ name: input.name, email: input.email, passwordHash });

  const { raw, session } = await createSession(String(user._id), meta);
  return {
    user: toPublicUser(user),
    accessToken: accessTokenFor(user, String(session._id)),
    refreshToken: raw,
  };
}

export async function loginUser(
  input: { email: string; password: string },
  meta: { userAgent?: string; ip?: string },
) {
  const user = await User.findOne({ email: input.email }).select('+passwordHash');
  if (!user) throw unauthorized('Invalid email or password');

  const matches = await bcrypt.compare(input.password, user.passwordHash);
  if (!matches) throw unauthorized('Invalid email or password');

  user.lastLoginAt = new Date();
  await user.save();

  const { raw, session } = await createSession(String(user._id), meta);
  return {
    user: toPublicUser(user),
    accessToken: accessTokenFor(user, String(session._id)),
    refreshToken: raw,
  };
}

export async function rotateRefreshToken(
  rawToken: string | undefined,
  meta: { userAgent?: string; ip?: string },
) {
  if (!rawToken) throw unauthorized('Refresh token missing');

  const session = await Session.findOne({ tokenHash: hashToken(rawToken) });
  if (!session) throw unauthorized('Session is no longer valid');

  // Reuse detection: a rotated token being replayed revokes the entire family.
  if (session.revokedAt) {
    await Session.updateMany(
      { familyId: session.familyId, revokedAt: null },
      { revokedAt: new Date() },
    );
    logger.warn(`Refresh token reuse detected for family ${session.familyId}`);
    throw unauthorized('Session was revoked. Please sign in again.');
  }

  if (session.expiresAt.getTime() < Date.now()) {
    throw unauthorized('Session expired. Please sign in again.');
  }

  const user = await User.findById(session.userId);
  if (!user) throw unauthorized('Account no longer exists');

  const { raw, session: newSession } = await createSession(
    String(user._id),
    meta,
    session.familyId,
  );

  session.revokedAt = new Date();
  session.replacedByTokenHash = hashToken(raw);
  await session.save();

  return {
    user: toPublicUser(user),
    accessToken: accessTokenFor(user, String(newSession._id)),
    refreshToken: raw,
  };
}

export async function revokeRefreshToken(rawToken: string | undefined) {
  if (!rawToken) return;
  await Session.updateOne(
    { tokenHash: hashToken(rawToken), revokedAt: null },
    { revokedAt: new Date() },
  );
}

export async function revokeAllSessions(userId: string, exceptSessionId?: string) {
  const filter: Record<string, unknown> = { userId, revokedAt: null };
  if (exceptSessionId) filter._id = { $ne: exceptSessionId };
  await Session.updateMany(filter, { revokedAt: new Date() });
}

export async function getUserById(userId: string) {
  const user = await User.findById(userId);
  if (!user) throw unauthorized('Account no longer exists');
  return toPublicUser(user);
}

export async function updateProfile(
  userId: string,
  input: { name?: string; email?: string; avatar?: string | null },
) {
  const user = await User.findById(userId);
  if (!user) throw unauthorized('Account no longer exists');

  if (input.email && input.email !== user.email) {
    const existing = await User.findOne({ email: input.email, _id: { $ne: user._id } });
    if (existing) throw conflict('That email is already in use');
    user.email = input.email;
  }
  if (input.name !== undefined) user.name = input.name;
  if (input.avatar !== undefined) user.avatar = input.avatar || undefined;
  await user.save();
  return toPublicUser(user);
}

export async function updatePreferences(userId: string, prefs: Partial<IUser['preferences']>) {
  const user = await User.findById(userId);
  if (!user) throw unauthorized('Account no longer exists');
  user.preferences = {
    ...((user.preferences as any)?.toObject?.() ?? user.preferences),
    ...prefs,
  } as any;
  await user.save();
  return toPublicUser(user);
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  currentSessionId?: string,
) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw unauthorized('Account no longer exists');

  const matches = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!matches) throw badRequest('Current password is incorrect', { field: 'currentPassword' });
  if (currentPassword === newPassword) {
    throw badRequest('New password must be different from the current password');
  }

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  await user.save();
  await revokeAllSessions(userId, currentSessionId);
}

export async function forgotPassword(email: string) {
  const user = await User.findOne({ email });
  // Always return success to avoid account enumeration.
  if (!user) return { devResetToken: undefined as string | undefined };

  const token = crypto.randomBytes(32).toString('base64url');
  user.passwordResetTokenHash = hashToken(token);
  user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
  await user.save();

  const resetUrl = `${env.FRONTEND_URL}/reset-password?token=${token}`;
  const result = await sendPasswordResetEmail(user.email, user.name, resetUrl);
  if (!result.sent && !env.isProduction) {
    logger.info(`Password reset link (dev): ${resetUrl}`);
  }

  return {
    devResetToken: !env.isProduction && env.ENABLE_DEV_TOKENS ? token : undefined,
    resetUrl: !env.isProduction && env.ENABLE_DEV_TOKENS ? resetUrl : undefined,
  };
}

export async function resetPassword(token: string, newPassword: string) {
  const user = await User.findOne({
    passwordResetTokenHash: hashToken(token),
    passwordResetExpiresAt: { $gt: new Date() },
  }).select('+passwordHash +passwordResetTokenHash +passwordResetExpiresAt');

  if (!user) throw badRequest('This reset link is invalid or has expired');

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpiresAt = undefined;
  await user.save();
  await revokeAllSessions(String(user._id));
}

export async function listSessions(userId: string, currentSessionId?: string) {
  const sessions = await Session.find({ userId, revokedAt: null, expiresAt: { $gt: new Date() } })
    .sort({ createdAt: -1 })
    .limit(50);
  return sessions.map((s) => ({
    id: String(s._id),
    userAgent: s.userAgent,
    ip: s.ip,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    current: String(s._id) === currentSessionId,
  }));
}

export async function revokeSession(userId: string, sessionId: string) {
  if (!/^[a-f\d]{24}$/i.test(sessionId)) throw new HttpError(400, 'Invalid session id');
  const result = await Session.updateOne(
    { _id: sessionId, userId, revokedAt: null },
    { revokedAt: new Date() },
  );
  if (result.matchedCount === 0) throw new HttpError(404, 'Session not found');
}
