import { NextFunction, Response } from 'express';
import { ZodError, ZodSchema } from 'zod';
import { HttpError } from '../utils/httpError';

type Source = 'body' | 'query' | 'params';

export function validate(schema: ZodSchema, source: Source = 'body') {
  return (req: any, _res: Response, next: NextFunction) => {
    try {
      const parsed = schema.parse(req[source]);
      req[source] = parsed;
      if (source === 'body') req.validatedBody = parsed;
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        const details = err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        }));
        return next(new HttpError(422, 'Please check the highlighted fields.', 'VALIDATION_ERROR', details));
      }
      next(err);
    }
  };
}
