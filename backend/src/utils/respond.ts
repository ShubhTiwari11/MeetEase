import { Response } from 'express';
import { ApiMeta, ApiSuccess } from '../types';

export function ok<T>(res: Response, data: T, meta?: ApiMeta) {
  const body: ApiSuccess<T> = { success: true, data };
  if (meta) body.meta = meta;
  return res.json(body);
}

export function created<T>(res: Response, data: T, meta?: ApiMeta) {
  const body: ApiSuccess<T> = { success: true, data };
  if (meta) body.meta = meta;
  return res.status(201).json(body);
}

export function noContent(res: Response) {
  return res.status(204).send();
}
