import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { noContent, ok } from '../utils/respond';
import { Notification } from '../models/Notification';
import { getPagination, paginationMeta } from '../utils/pagination';
import { notFound } from '../utils/httpError';

export const list = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const pagination = getPagination(req, 30, 100);
  const filter: Record<string, unknown> = { userId: req.user!.id };
  if (req.query.unread === 'true') filter.readAt = null;
  if (req.query.type && req.query.type !== 'all') filter.type = req.query.type;

  const [items, total, unread] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .populate('meetingId', 'title status')
      .lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId: req.user!.id, readAt: null }),
  ]);

  return ok(res, { notifications: items, unread }, paginationMeta(total, pagination));
});

export const unreadCount = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const unread = await Notification.countDocuments({ userId: req.user!.id, readAt: null });
  return ok(res, { unread });
});

export const markRead = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.id, userId: req.user!.id },
    { readAt: new Date() },
    { returnDocument: 'after' },
  );
  if (!notification) throw notFound('Notification not found');
  return ok(res, { notification });
});

export const markAllRead = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await Notification.updateMany(
    { userId: req.user!.id, readAt: null },
    { readAt: new Date() },
  );
  return ok(res, { updated: result.modifiedCount });
});

export const remove = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await Notification.deleteOne({ _id: req.params.id, userId: req.user!.id });
  if (result.deletedCount === 0) throw notFound('Notification not found');
  return noContent(res);
});

export const clearRead = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await Notification.deleteMany({ userId: req.user!.id, readAt: { $ne: null } });
  return ok(res, { deleted: result.deletedCount });
});
