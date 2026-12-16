import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { HttpError } from './httpError';
import { RefreshPayload, TokenPayload } from '../types';

export function signAccessToken(payload: TokenPayload): string {
  return jwt.sign(payload, env.ACCESS_TOKEN_SECRET, {
    expiresIn: env.ACCESS_TOKEN_TTL as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, env.ACCESS_TOKEN_SECRET) as TokenPayload;
    if (decoded.type !== 'access' || !decoded.sub) {
      throw new Error('invalid token type');
    }
    return decoded;
  } catch {
    throw new HttpError(401, 'Session expired. Please sign in again.', 'TOKEN_INVALID');
  }
}

/** Optional verification for socket handshakes / soft checks. */
export function tryVerifyAccessToken(token: string): TokenPayload | null {
  try {
    return verifyAccessToken(token);
  } catch {
    return null;
  }
}

export function verifyRefreshJwt(token: string): RefreshPayload {
  return jwt.verify(token, env.REFRESH_TOKEN_SECRET) as RefreshPayload;
}

export function generateRefreshSecret(): string {
  return crypto.randomBytes(48).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateUrlToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
