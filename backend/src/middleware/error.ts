import { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { HttpError } from '../utils/httpError';
import { logger } from '../utils/logger';
import { env } from '../config/env';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Endpoint not found' },
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong on our side.';
  let details: unknown;

  if (err instanceof HttpError) {
    status = err.status;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    status = 422;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    details = err.issues;
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 422;
    code = 'VALIDATION_ERROR';
    message = 'Data validation failed';
    details = Object.fromEntries(
      Object.entries(err.errors).map(([k, v]) => [k, v.message]),
    );
  } else if (err instanceof mongoose.Error.CastError) {
    status = 400;
    code = 'INVALID_ID';
    message = `Invalid ${err.path}`;
  } else if (err instanceof MulterError) {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    code = 'UPLOAD_ERROR';
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? `File is too large. Maximum size is ${env.MAX_UPLOAD_MB}MB.`
        : err.message;
  } else if (typeof err === 'object' && err !== null && (err as any).code === 11000) {
    status = 409;
    code = 'CONFLICT';
    message = 'A record with those details already exists.';
  } else if (err instanceof Error) {
    if (/CORS/i.test(err.message)) {
      status = 403;
      code = 'CORS_BLOCKED';
      message = 'Origin is not allowed';
    }
  }

  if (status >= 500) {
    logger.error(
      `Unhandled ${req.method} request (${code})`,
      env.isProduction ? undefined : err,
    );
  }

  const body: Record<string, unknown> = {
    success: false,
    error: { code, message },
  };
  if (details) (body.error as Record<string, unknown>).details = details;
  if (!env.isProduction && status >= 500 && err instanceof Error) {
    (body.error as Record<string, unknown>).stack = err.stack;
  }

  res.status(status).json(body);
}
