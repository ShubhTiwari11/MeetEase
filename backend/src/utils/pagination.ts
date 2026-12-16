import { Request } from 'express';
import { HttpError } from './httpError';

export interface Pagination {
  page: number;
  limit: number;
  skip: number;
}

export function getPagination(req: Request, defaultLimit = 20, maxLimit = 100): Pagination {
  const rawPage = Number(req.query.page ?? 1);
  const rawLimit = Number(req.query.limit ?? defaultLimit);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), maxLimit) : defaultLimit;
  return { page, limit, skip: (page - 1) * limit };
}

export function paginationMeta(total: number, { page, limit }: Pagination) {
  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    hasMore: page * limit < total,
  };
}

export function assertObjectId(id: string, label = 'id'): string {
  if (!/^[a-f\d]{24}$/i.test(id)) {
    throw new HttpError(400, `Invalid ${label}`, 'INVALID_ID');
  }
  return id;
}
