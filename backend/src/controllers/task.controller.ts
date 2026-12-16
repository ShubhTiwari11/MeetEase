import { Types } from 'mongoose';
import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { created, ok } from '../utils/respond';
import { badRequest, forbidden, notFound } from '../utils/httpError';
import { ActionItem } from '../models/ActionItem';
import { Meeting } from '../models/Meeting';
import { Notification } from '../models/Notification';
import { User } from '../models/User';
import { resolveMeetingAccess } from '../services/access.service';
import { findDuplicateTaskSuggestions } from '../services/ai/ai.service';
import { createNotification } from '../services/notification.service';
import { emitToMeeting } from '../sockets/registry';
import { getPagination, paginationMeta } from '../utils/pagination';
import { escapeRegex } from '../utils/text';

const PRIORITY_RANK: Record<string, number> = { urgent: 4, high: 3, medium: 2, low: 1 };

function deadlineRange(bucket?: string): Record<string, Date> | null {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (bucket) {
    case 'overdue':
      return { $lt: now };
    case 'today':
      return { $gte: startOfDay, $lt: new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000) };
    case 'week':
      return { $gte: startOfDay, $lt: new Date(startOfDay.getTime() + 7 * 24 * 60 * 60 * 1000) };
    case 'month':
      return { $gte: startOfDay, $lt: new Date(startOfDay.getTime() + 30 * 24 * 60 * 60 * 1000) };
    default:
      return null;
  }
}

export const list = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const pagination = getPagination(req, 25, 100);
  const query = req.query as any;
  const userId = req.user!.id;
  const filter: Record<string, any> = {
    $or: [{ ownerId: new Types.ObjectId(userId) }, { assigneeUserId: new Types.ObjectId(userId) }],
  };

  if (query.status && query.status !== 'all') {
    if (query.status === 'open') filter.status = { $in: ['todo', 'in_progress'] };
    else filter.status = query.status;
  }
  if (query.priority && query.priority !== 'all') filter.priority = query.priority;
  if (query.meetingId) {
    if (!/^[a-f\d]{24}$/i.test(query.meetingId)) throw badRequest('Invalid meeting id');
    filter.meetingId = new Types.ObjectId(query.meetingId);
  }
  if (query.assignee) {
    if (query.assignee === 'me') filter.assigneeUserId = new Types.ObjectId(userId);
    else if (query.assignee === 'unassigned') {
      filter.assigneeUserId = { $exists: false };
      filter.assigneeName = { $exists: false };
    } else if (/^[a-f\d]{24}$/i.test(query.assignee)) {
      filter.assigneeUserId = new Types.ObjectId(query.assignee);
    } else {
      filter.assigneeName = new RegExp(escapeRegex(query.assignee), 'i');
    }
  }
  if (query.deadline && query.deadline !== 'all') {
    if (query.deadline === 'none') {
      filter.deadline = null;
    } else {
      const range = deadlineRange(query.deadline);
      if (range) filter.deadline = range;
    }
  }
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), 'i');
    filter.$and = [{ $or: [{ title: rx }, { description: rx }, { assigneeName: rx }] }];
  }

  const sort: Record<string, 1 | -1> =
    query.sort === 'deadline'
      ? { deadline: 1, updatedAt: -1 }
      : query.sort === 'title'
        ? { title: 1 }
        : query.sort === 'priority'
          ? { priority: 1, updatedAt: -1 }
          : { updatedAt: -1 };

  const [tasks, total] = await Promise.all([
    ActionItem.find(filter)
      .sort(sort)
      .skip(pagination.skip)
      .limit(pagination.limit)
      .populate('meetingId', 'title status')
      .populate('assigneeUserId', 'name email avatar')
      .lean(),
    ActionItem.countDocuments(filter),
  ]);

  const items = [...tasks];
  if (query.sort === 'priority') {
    items.sort((a, b) => (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0));
  }

  return ok(res, { tasks: items }, paginationMeta(total, pagination));
});

export const summary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const userId = new Types.ObjectId(req.user!.id);
  const now = new Date();
  const filter = { $or: [{ ownerId: userId }, { assigneeUserId: userId }] };
  const [total, pending, completed, overdue, dueSoon] = await Promise.all([
    ActionItem.countDocuments(filter),
    ActionItem.countDocuments({ ...filter, status: { $in: ['todo', 'in_progress'] } }),
    ActionItem.countDocuments({ ...filter, status: 'done' }),
    ActionItem.countDocuments({
      ...filter,
      status: { $in: ['todo', 'in_progress'] },
      deadline: { $lt: now },
    }),
    ActionItem.countDocuments({
      ...filter,
      status: { $in: ['todo', 'in_progress'] },
      deadline: { $gte: now, $lt: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000) },
    }),
  ]);
  return ok(res, { total, pending, completed, overdue, dueSoon });
});

async function assertTaskWriteAccess(task: any, userId: string) {
  if (String(task.ownerId) === userId) return;
  if (String(task.assigneeUserId) === userId) return;
  if (String(task.createdBy) === userId) return;
  if (task.meetingId) {
    const access = await resolveMeetingAccess(String(task.meetingId), userId);
    if (access && access.role !== 'viewer') return;
  }
  throw forbidden('You do not have permission to edit this task');
}

export const create = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  let meeting: any = null;
  if (req.body.meetingId) {
    const access = await resolveMeetingAccess(req.body.meetingId, userId);
    if (!access) throw notFound('Meeting not found');
    if (access.role === 'viewer') throw forbidden('You have view-only access to this meeting');
    meeting = access.meeting;
  }

  if (req.body.assigneeUserId) {
    const assignee = await User.findById(req.body.assigneeUserId).select('_id name');
    if (!assignee) throw badRequest('Assignee not found');
    req.body.assigneeName = req.body.assigneeName || assignee.name;
  }

  const duplicates = await findDuplicateTaskSuggestions(userId, req.body.title);

  const task = await ActionItem.create({
    ...req.body,
    ownerId: meeting ? meeting.ownerId : userId,
    createdBy: userId,
    source: 'manual',
    status: req.body.status || 'todo',
    priority: req.body.priority || 'medium',
    deadline: req.body.deadline ? new Date(req.body.deadline) : null,
    completedAt: req.body.status === 'done' ? new Date() : undefined,
  });

  if (task.assigneeUserId && String(task.assigneeUserId) !== userId) {
    await createNotification({
      userId: String(task.assigneeUserId),
      type: 'task_assigned',
      title: 'New action item assigned to you',
      message: task.title,
      meetingId: task.meetingId ? String(task.meetingId) : undefined,
      taskId: String(task._id),
    }).catch(() => undefined);
  }
  if (task.meetingId) {
    emitToMeeting(String(task.meetingId), 'action-item:created', { task });
  }

  return created(res, {
    task,
    duplicates: duplicates.map((d) => ({
      id: String(d._id),
      title: d.title,
      status: d.status,
      similarity: d.similarity,
    })),
  });
});

export const update = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const task = await ActionItem.findById(req.params.id);
  if (!task) throw notFound('Task not found');
  await assertTaskWriteAccess(task, req.user!.id);

  if (req.body.assigneeUserId) {
    const assignee = await User.findById(req.body.assigneeUserId).select('_id name');
    if (!assignee) throw badRequest('Assignee not found');
    req.body.assigneeName = req.body.assigneeName || assignee.name;
  }

  const previousStatus = task.status;
  const previousAssignee = task.assigneeUserId ? String(task.assigneeUserId) : null;
  const assigneeNameProvided = Object.prototype.hasOwnProperty.call(req.body, 'assigneeName');

  const allowed = [
    'title',
    'description',
    'assigneeName',
    'assigneeUserId',
    'deadline',
    'deadlineText',
    'priority',
    'status',
    'dependencies',
    'context',
  ] as const;
  for (const field of allowed) {
    if (req.body[field] !== undefined) {
      if (field === 'deadline') {
        task.deadline = req.body.deadline ? new Date(req.body.deadline) : null;
      } else {
        (task as any)[field] = req.body[field];
      }
    }
  }

  // Manual assignee correction: an empty string clears both the display name
  // and the linked user; a changed name re-links to a matching account (or
  // unlinks the stale one) so ownership never points at the previous person.
  if (assigneeNameProvided) {
    const trimmed = String(req.body.assigneeName ?? '').trim();
    if (!trimmed) {
      task.assigneeName = undefined;
      task.assigneeUserId = undefined;
    } else {
      task.assigneeName = trimmed;
      if (!req.body.assigneeUserId) {
        const matchedUser = await User.findOne({
          name: new RegExp(`^${escapeRegex(trimmed)}$`, 'i'),
        })
          .select('_id')
          .lean();
        task.assigneeUserId = matchedUser?._id as any;
      }
    }
  }

  if (task.status === 'done' && previousStatus !== 'done') task.completedAt = new Date();
  if (task.status !== 'done') task.completedAt = undefined;

  await task.save();

  if (
    task.assigneeUserId &&
    String(task.assigneeUserId) !== previousAssignee &&
    String(task.assigneeUserId) !== req.user!.id
  ) {
    await createNotification({
      userId: String(task.assigneeUserId),
      type: 'task_assigned',
      title: 'Action item assigned to you',
      message: task.title,
      meetingId: task.meetingId ? String(task.meetingId) : undefined,
      taskId: String(task._id),
    }).catch(() => undefined);
  }
  if (task.status === 'done' && previousStatus !== 'done' && String(task.ownerId) !== req.user!.id) {
    await createNotification({
      userId: String(task.ownerId),
      type: 'task_completed',
      title: 'Action item completed',
      message: `"${task.title}" was marked complete.`,
      meetingId: task.meetingId ? String(task.meetingId) : undefined,
      taskId: String(task._id),
    }).catch(() => undefined);
  }
  if (task.meetingId) {
    emitToMeeting(String(task.meetingId), 'action-item:updated', { task });
  }

  return ok(res, { task });
});

export const remove = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const task = await ActionItem.findById(req.params.id);
  if (!task) throw notFound('Task not found');
  await assertTaskWriteAccess(task, req.user!.id);

  // Soft delete: keep the row for the undo window. Clearing dedupeKey frees
  // the unique (meetingId, dedupeKey) index so extraction can recreate it.
  task.deletedAt = new Date();
  task.dedupeKey = undefined;
  await task.save();

  // Deleted work must vanish from notifications too.
  await Notification.deleteMany({ taskId: task._id }).catch(() => undefined);

  if (task.meetingId) {
    emitToMeeting(String(task.meetingId), 'action-item:deleted', { taskId: String(task._id) });
  }
  return ok(res, { task, message: 'Task deleted' });
});

export const restore = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const task = await ActionItem.findOne({
    _id: req.params.id,
    deletedAt: { $ne: null },
  }).setOptions({ includeDeleted: true });
  if (!task) throw notFound('Deleted task not found');
  await assertTaskWriteAccess(task, req.user!.id);

  task.deletedAt = null;
  await task.save();

  if (task.meetingId) {
    emitToMeeting(String(task.meetingId), 'action-item:created', { task });
  }
  return ok(res, { task, message: 'Task restored' });
});

export const duplicates = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const task = await ActionItem.findById(req.params.id);
  if (!task) throw notFound('Task not found');
  await assertTaskWriteAccess(task, req.user!.id);
  const suggestions = await findDuplicateTaskSuggestions(
    String(task.ownerId),
    task.title,
    String(task._id),
  );
  return ok(res, { duplicates: suggestions });
});

export const suggestDuplicates = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 3) return ok(res, { duplicates: [] });
    const suggestions = await findDuplicateTaskSuggestions(req.user!.id, q);
    await Meeting.find({ _id: { $in: suggestions.map((s) => s.meetingId).filter((id) => id != null) } })
      .select('title')
      .lean();
    return ok(res, { duplicates: suggestions });
  },
);
