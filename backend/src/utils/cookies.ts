import { CookieOptions, Response } from 'express';
import { env } from '../config/env';

export const REFRESH_COOKIE = 'mm_refresh';

const base: CookieOptions = {
  httpOnly: true,
  sameSite: env.isProduction ? 'strict' : 'lax',
  secure: env.cookieSecure,
  path: '/',
};

export function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    ...base,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, base);
}
