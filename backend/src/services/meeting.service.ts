import mongoose, { Types } from 'mongoose';
import { Meeting } from '../models/Meeting';
import { Folder } from '../models/Folder';
import { MeetingSummary } from '../models/MeetingSummary';
import { ActionItem } from '../models/ActionItem';
import { MeetingChatMessage } from '../models/MeetingChatMessage';
import { MeetingRagChunk } from '../models/MeetingRagChunk';
import { MeetingInvitation } from '../models/MeetingInvitation';
import { Notification } from '../models/Notification';
import { Speaker } from '../models/Speaker';
import { TranscriptSegment } from '../models/TranscriptSegment';
import { User } from '../models/User';
import { badRequest, conflict, forbidden, notFound } from '../utils/httpError';
import { escapeRegex } from '../utils/text';
import { getPagination, paginationMeta, Pagination } from '../utils/pagination';
import { fallbackSpeakerName } from '../utils/speaker';
import { emitToMeeting } from '../sockets/registry';
import { deleteMeetingFiles, deleteStorageFile, fileExists, persistUpload } from './storage.service';
import { env } from '../config/env';
import { queuePostMeetingJobs, queueSummary } from '../jobs/meeting.jobs';
import { MeetingRole } from '../types';
import { calculateMeetingStats } from './analytics.service';

export interface ListFilters {
  q?: string;
  status?: string;
  scope?: 'mine' | 'shared' | 'all';
  folderId?: string;
  tag?: string;
  participant?: string;
  favourite?: 'true' | 'false';
  deleted?: 'true' | 'false';
  dateFrom?: string;
  dateTo?: string;
  minDuration?: number;
  maxDuration?: number;
  sort?: 'recent' | 'oldest' | 'title' | 'duration' | 'smart';
  page?: number;
  limit?: number;
}

export async function createMeeting(
  ownerId: string,
  input: { title?: string; description?: string; tags?: string[]; folderId?: string | null },
) {
  if (input.folderId) {
    const folder = await Folder.findOne({ _id: input.folderId, ownerId });
    if (!folder) throw badRequest('Folder not found');
  }
  const meeting = await Meeting.create({
    ownerId,
    title: input.title?.trim() || 'Untitled meeting',
    description: input.description?.trim(),
    tags: dedupeTags(input.tags || []),
    folderId: input.folderId || undefined,
    status: 'scheduled',
    lastActivityAt: new Date(),
  });
  return meeting;
}

function dedupeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const clean = tag.trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

export async function listMeetings(userId: string, filters: ListFilters, pagination: Pagination) {
  const and: Record<string, unknown>[] = [];

  if (filters.deleted === 'true') {
    and.push({ ownerId: userId });
    and.push({ deletedAt: { $ne: null } });
  } else {
    if (filters.scope === 'mine') and.push({ ownerId: userId });
    else if (filters.scope === 'shared') and.push({ 'participants.user': userId });
    else and.push({ $or: [{ ownerId: userId }, { 'participants.user': userId }] });
    and.push({ deletedAt: null });
  }

  if (filters.status && filters.status !== 'all') and.push({ status: filters.status });
  if (filters.favourite === 'true') and.push({ isFavourite: true });
  if (filters.favourite === 'false') and.push({ isFavourite: false });
  if (filters.folderId) {
    and.push({ folderId: filters.folderId === 'none' ? null : filters.folderId });
  }
  if (filters.tag) and.push({ tags: filters.tag });
  if (filters.participant && /^[a-f\d]{24}$/i.test(filters.participant)) {
    and.push({ 'participants.user': filters.participant });
  }
  if (filters.q) {
    const rx = new RegExp(escapeRegex(filters.q.trim()), 'i');
    and.push({ $or: [{ title: rx }, { description: rx }, { tags: rx }] });
  }

  const from = filters.dateFrom ? new Date(filters.dateFrom) : null;
  const to = filters.dateTo ? new Date(filters.dateTo) : null;
  if (from && !Number.isNaN(from.getTime())) and.push({ createdAt: { $gte: from } });
  if (to && !Number.isNaN(to.getTime())) {
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    and.push({ createdAt: { $lte: end } });
  }
  if (filters.minDuration !== undefined || filters.maxDuration !== undefined) {
    const range: Record<string, number> = {};
    if (filters.minDuration !== undefined) range.$gte = filters.minDuration * 60_000;
    if (filters.maxDuration !== undefined) range.$lte = filters.maxDuration * 60_000;
    and.push({ durationMs: range });
  }

  const filter = and.length ? { $and: and } : {};

  const sortMap: Record<string, Record<string, 1 | -1>> = {
    recent: { updatedAt: -1 },
    oldest: { createdAt: 1 },
    title: { title: 1 },
    duration: { durationMs: -1 },
    smart: { isFavourite: -1, updatedAt: -1 },
  };
  const sort = sortMap[filters.sort || 'recent'] || sortMap.recent;

  const [items, total] = await Promise.all([
    Meeting.find(filter)
      .sort(sort)
      .skip(pagination.skip)
      .limit(pagination.limit)
      .populate('ownerId', 'name email avatar')
      .populate('participants.user', 'name email avatar')
      .lean(),
    Meeting.countDocuments(filter),
  ]);

  const ids = items.map((m) => m._id);
  const [summaries, taskCounts] = await Promise.all([
    MeetingSummary.find({ meetingId: { $in: ids } })
      .select('meetingId executiveSummary provider generatedAt decisions unresolvedQuestions')
      .lean(),
    ActionItem.aggregate([
      { $match: { meetingId: { $in: ids }, status: { $ne: 'cancelled' } } },
      {
        $group: {
          _id: '$meetingId',
          total: { $sum: 1 },
          pending: { $sum: { $cond: [{ $ne: ['$status', 'done'] }, 1, 0] } },
        },
      },
    ]),
  ]);
  const summaryMap = new Map(summaries.map((s) => [String(s.meetingId), s]));
  const taskMap = new Map(taskCounts.map((t) => [String(t._id), t]));

  return {
    items: items.map((m) => {
      const summary = summaryMap.get(String(m._id));
      const tasks = taskMap.get(String(m._id));
      return {
        ...m,
        myRole:
          String((m.ownerId as any)?._id || m.ownerId) === userId
            ? 'owner'
            : m.participants.find((p: any) => String(p.user?._id || p.user) === userId)?.role ||
              'viewer',
        summaryPreview: summary?.executiveSummary?.slice(0, 220) || null,
        summaryProvider: summary?.provider || null,
        decisionCount: summary?.decisions?.length || 0,
        openQuestionCount: summary?.unresolvedQuestions?.length || 0,
        taskCount: tasks?.total || 0,
        pendingTaskCount: tasks?.pending || 0,
      };
    }),
    pagination: paginationMeta(total, pagination),
  };
}

export async function getMeetingDetail(meetingId: string, viewerRole: MeetingRole) {
  const meeting = await Meeting.findById(meetingId)
    .populate('ownerId', 'name email avatar')
    .populate('participants.user', 'name email avatar')
    .populate('folderId', 'name color')
    .lean();
  if (!meeting) throw notFound('Meeting not found');

  const [summary, speakers, tasks, chatCount, participantCount] = await Promise.all([
    MeetingSummary.findOne({ meetingId }).lean(),
    Speaker.find({ meetingId }).sort({ createdAt: 1 }).lean(),
    ActionItem.find({ meetingId }).sort({ createdAt: -1 }).limit(200).lean(),
    MeetingChatMessage.countDocuments({ meetingId, role: 'assistant' }),
    Promise.resolve(meeting.participants.length + 1),
  ]);

  const canEdit = viewerRole === 'owner' || viewerRole === 'editor';
  const isOwner = viewerRole === 'owner';
  const recording = meeting.recording;
  const key = recording?.storageKey;
  const hasRecording = Boolean(key && (!env.isRender || await fileExists(key)));
  if (recording && key && !hasRecording) {
    recording.storageKey = undefined;
    recording.status = 'failed';
    recording.error = 'This audio file is no longer available on the hosting instance.';
  }

  return {
    meeting: {
      ...meeting,
      participantsCount: participantCount,
      hasRecording,
      summaryStatus: meeting.ai?.summaryStatus || 'none',
    },
    role: viewerRole,
    capabilities: {
      canEdit,
      canRecord: canEdit && meeting.status === 'scheduled',
      canShare: isOwner,
      canDelete: isOwner,
      canManageTasks: canEdit,
      canChat: true,
      canViewRecording: hasRecording,
    },
    summary,
    speakers,
    tasks,
    chatCount,
    stats: calculateMeetingStats(speakers, meeting.stats),
  };
}

export async function updateMeeting(
  meeting: any,
  role: MeetingRole,
  input: Record<string, any>,
) {
  if (input.status && role !== 'owner') {
    throw forbidden('Only the owner can change the meeting status');
  }
  if (input.folderId) {
    const folder = await Folder.findOne({ _id: input.folderId, ownerId: String(meeting.ownerId) });
    if (!folder) throw badRequest('Folder not found');
  }

  if (input.title !== undefined) meeting.title = input.title.trim();
  if (input.description !== undefined) meeting.description = input.description?.trim() || undefined;
  if (input.tags !== undefined) meeting.tags = dedupeTags(input.tags);
  if (input.folderId !== undefined) meeting.folderId = input.folderId || undefined;
  if (input.isFavourite !== undefined) meeting.isFavourite = input.isFavourite;
  if (input.status !== undefined) {
    if (input.status === 'archived') meeting.status = 'archived';
    else if (input.status === 'completed') meeting.status = 'completed';
    else if (input.status === 'scheduled') meeting.status = meeting.startedAt ? 'completed' : 'scheduled';
  }
  meeting.lastActivityAt = new Date();
  await meeting.save();
  emitToMeeting(String(meeting._id), 'meeting:updated', {
    meetingId: String(meeting._id),
    title: meeting.title,
    status: meeting.status,
    isFavourite: meeting.isFavourite,
    tags: meeting.tags,
  });
  return meeting;
}

export async function startMeeting(meeting: any, actorId: string) {
  if (meeting.deletedAt) throw badRequest('Restore this meeting before recording');
  if (meeting.status === 'recording') {
    throw conflict('This meeting is already recording');
  }
  if (meeting.status === 'completed' || meeting.status === 'processing') {
    throw conflict('This meeting has ended. Start a new meeting to record again.');
  }
  if (meeting.status === 'archived') throw conflict('Unarchive this meeting before recording');

  const now = new Date();
  meeting.status = 'recording';
  meeting.startedAt = now;
  meeting.endedAt = undefined;
  meeting.durationMs = 0;
  meeting.recording = {
    status: 'recording',
    channels: [],
    ...(meeting.recording?.storageKey ? { storageKey: meeting.recording.storageKey } : {}),
  };
  meeting.lastActivityAt = now;
  await meeting.save();

  emitToMeeting(String(meeting._id), 'meeting:started', {
    meetingId: String(meeting._id),
    startedAt: now,
    startedBy: actorId,
  });
  return meeting;
}

export async function stopMeeting(
  meeting: any,
  actorId: string,
  input: { durationMs?: number; channels?: string[] },
) {
  if (meeting.status === 'completed') return meeting;
  if (meeting.status !== 'recording' && meeting.status !== 'processing') {
    throw badRequest('This meeting is not currently recording');
  }

  const now = new Date();
  const serverElapsed = meeting.startedAt ? now.getTime() - meeting.startedAt.getTime() : 0;
  let duration = Math.max(0, Number(input.durationMs) || 0);
  if (!duration) duration = serverElapsed;
  // Guard against impossible client-reported durations (12h cap, server elapsed + 10m).
  duration = Math.min(duration, 12 * 60 * 60 * 1000, Math.max(serverElapsed + 10 * 60_000, 60_000));

  meeting.status = 'completed';
  meeting.endedAt = now;
  meeting.durationMs = Math.round(duration);
  meeting.lastActivityAt = now;
  if (Array.isArray(input.channels)) {
    meeting.recording.channels = input.channels.filter((c) => ['mic', 'system'].includes(c));
  }
  if (meeting.recording.status === 'recording') meeting.recording.status = 'none';
  await meeting.save();

  emitToMeeting(String(meeting._id), 'meeting:ended', {
    meetingId: String(meeting._id),
    endedAt: now,
    durationMs: meeting.durationMs,
  });

  queuePostMeetingJobs(String(meeting._id), actorId).catch(() => undefined);
  return meeting;
}

export async function uploadRecording(
  meeting: any,
  file: Express.Multer.File,
  input: { durationMs?: number; channels?: string[] },
) {
  const oldKey = meeting.recording?.storageKey;
  const stored = await persistUpload(
    file.path,
    String(meeting._id),
    file.mimetype,
    file.originalname,
  );
  if (oldKey && oldKey !== stored.storageKey) {
    await deleteStorageFile(oldKey);
  }
  meeting.recording = {
    status: 'uploaded',
    storageKey: stored.storageKey,
    mimeType: file.mimetype,
    sizeBytes: stored.sizeBytes,
    durationMs: Math.max(0, Number(input.durationMs) || meeting.durationMs || 0),
    channels: ((input.channels || meeting.recording?.channels || []) as string[]).filter(
      (c: string) => ['mic', 'system'].includes(c),
    ),
    uploadedAt: new Date(),
  };
  meeting.lastActivityAt = new Date();
  await meeting.save();

  if (meeting.stats?.segmentCount > 0 && meeting.ai?.summaryStatus === 'none') {
    queueSummary(String(meeting._id)).catch(() => undefined);
  }
  return meeting;
}

export async function softDeleteMeeting(meeting: any) {
  meeting.deletedAt = new Date();
  meeting.lastActivityAt = new Date();
  await meeting.save();
  // Removals must not linger in notifications while the meeting is deleted.
  await Notification.deleteMany({ meetingId: meeting._id }).catch(() => undefined);
  emitToMeeting(String(meeting._id), 'meeting:updated', {
    meetingId: String(meeting._id),
    deleted: true,
  });
  return meeting;
}

export async function bulkSoftDeleteMeetings(userId: string, ids: string[]) {
  const meetings = await Meeting.find({
    _id: { $in: ids },
    ownerId: userId,
    deletedAt: null,
  }).limit(100);

  const now = new Date();
  for (const meeting of meetings) {
    meeting.deletedAt = now;
    meeting.lastActivityAt = now;
    await meeting.save();
    await Notification.deleteMany({ meetingId: meeting._id }).catch(() => undefined);
    emitToMeeting(String(meeting._id), 'meeting:updated', {
      meetingId: String(meeting._id),
      deleted: true,
    });
  }
  return meetings.map((meeting) => String(meeting._id));
}

export async function deleteMeetingSummary(meeting: any) {
  const summary = await MeetingSummary.findOne({ meetingId: meeting._id });
  if (!summary) throw notFound('Summary not found');

  summary.deletedAt = new Date();
  await summary.save();

  await Meeting.updateOne(
    { _id: meeting._id },
    {
      $set: {
        'ai.summaryStatus': 'none',
        'ai.summaryError': null,
        lastActivityAt: new Date(),
      },
    },
  );
  emitToMeeting(String(meeting._id), 'meeting:summary-deleted', {
    meetingId: String(meeting._id),
  });
  return summary;
}

export async function restoreMeetingSummary(meeting: any) {
  const summary = await MeetingSummary.findOne({
    meetingId: meeting._id,
    deletedAt: { $ne: null },
  }).setOptions({ includeDeleted: true });
  if (!summary) throw notFound('Deleted summary not found');

  summary.deletedAt = null;
  await summary.save();

  const summaryStatus =
    summary.status === 'ready' ? 'ready' : summary.status === 'failed' ? 'failed' : 'processing';
  await Meeting.updateOne(
    { _id: meeting._id },
    { $set: { 'ai.summaryStatus': summaryStatus, lastActivityAt: new Date() } },
  );
  emitToMeeting(String(meeting._id), 'meeting:summary-ready', {
    meetingId: String(meeting._id),
    summaryId: String(summary._id),
  });
  return summary;
}

/**
 * Permanently removes soft-deleted content once the undo window has elapsed.
 * Meetings cascade through speakers, transcript, summary, tasks, chat,
 * invitations and notifications via `permanentlyDeleteMeeting`.
 */
const TRASH_RETENTION_MS = 24 * 60 * 60 * 1000;

export async function purgeDeletedContent() {
  const cutoff = new Date(Date.now() - TRASH_RETENTION_MS);
  const [tasks, summaries, meetings] = await Promise.all([
    ActionItem.deleteMany({ deletedAt: { $lt: cutoff } }),
    MeetingSummary.deleteMany({ deletedAt: { $lt: cutoff } }),
    Meeting.find({ deletedAt: { $lt: cutoff } }).limit(200),
  ]);

  for (const meeting of meetings) {
    await permanentlyDeleteMeeting(meeting);
  }
  return {
    tasks: tasks.deletedCount || 0,
    summaries: summaries.deletedCount || 0,
    meetings: meetings.length,
  };
}

export async function restoreMeeting(meeting: any) {
  meeting.deletedAt = undefined;
  meeting.lastActivityAt = new Date();
  await meeting.save();
  return meeting;
}

export async function permanentlyDeleteMeeting(meeting: any) {
  const meetingId = String(meeting._id);
  await Promise.all([
    deleteMeetingFiles(meetingId),
    TranscriptSegment.deleteMany({ meetingId }),
    Speaker.deleteMany({ meetingId }),
    MeetingSummary.deleteMany({ meetingId }),
    ActionItem.deleteMany({ meetingId }),
    MeetingInvitation.deleteMany({ meetingId }),
    MeetingChatMessage.deleteMany({ meetingId }),
    MeetingRagChunk.deleteMany({ meetingId }),
    Notification.deleteMany({ meetingId }),
  ]);
  await Meeting.deleteOne({ _id: meeting._id });
  emitToMeeting(meetingId, 'meeting:deleted', { meetingId });
}

/* ---------------------------- Folders ---------------------------- */

export async function listFolders(ownerId: string) {
  const folders = await Folder.find({ ownerId }).sort({ name: 1 }).lean();
  const counts = await Meeting.aggregate([
    { $match: { ownerId: new Types.ObjectId(ownerId), deletedAt: null, folderId: { $ne: null } } },
    { $group: { _id: '$folderId', count: { $sum: 1 } } },
  ]);
  const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
  return folders.map((f) => ({ ...f, meetingCount: countMap.get(String(f._id)) || 0 }));
}

export async function createFolder(ownerId: string, input: { name: string; color?: string }) {
  const exists = await Folder.findOne({ ownerId, name: input.name.trim() });
  if (exists) throw conflict('A folder with that name already exists');
  return Folder.create({ ownerId, name: input.name.trim(), color: input.color || '#8B5CF6' });
}

export async function updateFolder(ownerId: string, folderId: string, input: { name?: string; color?: string }) {
  const folder = await Folder.findOne({ _id: folderId, ownerId });
  if (!folder) throw notFound('Folder not found');
  if (input.name) folder.name = input.name.trim();
  if (input.color) folder.color = input.color;
  await folder.save();
  return folder;
}

export async function deleteFolder(ownerId: string, folderId: string) {
  const folder = await Folder.findOne({ _id: folderId, ownerId });
  if (!folder) throw notFound('Folder not found');
  await Meeting.updateMany({ ownerId, folderId }, { $unset: { folderId: 1 } });
  await Folder.deleteOne({ _id: folder._id });
}

/* ------------------------- Join context -------------------------- */

export async function getMeetingContext(meetingId: string) {
  const meeting = await Meeting.findById(meetingId)
    .select('title status startedAt endedAt durationMs ownerId ai stats')
    .lean();
  if (!meeting) throw notFound('Meeting not found');

  const [summary, tasks, segments, speakers, owner] = await Promise.all([
    MeetingSummary.findOne({ meetingId }).lean(),
    ActionItem.find({ meetingId, status: { $ne: 'cancelled' } })
      .select('title assigneeName deadlineText priority status sourceTimestamp')
      .limit(50)
      .lean(),
    TranscriptSegment.find({ meetingId, isFinal: true })
      .sort({ startTime: -1 })
      .limit(40)
      .lean(),
    Speaker.find({ meetingId }).lean(),
    User.findById(meeting.ownerId).select('name avatar').lean(),
  ]);

  const speakerNames = new Map(speakers.map((s) => [s.speakerId, s.displayName]));
  const recent = segments
    .map((s) => ({
      id: String(s._id),
      speakerId: s.speakerId,
      speakerName: speakerNames.get(s.speakerId) || fallbackSpeakerName(s.speakerId),
      text: s.text,
      startTime: s.startTime,
      endTime: s.endTime,
      source: s.source,
    }))
    .sort((a, b) => a.startTime - b.startTime);

  return {
    meeting: {
      id: String(meeting._id),
      title: meeting.title,
      status: meeting.status,
      startedAt: meeting.startedAt,
      endedAt: meeting.endedAt,
      durationMs: meeting.durationMs,
      host: owner,
      stats: meeting.stats,
      summaryStatus: meeting.ai?.summaryStatus || 'none',
    },
    summary,
    tasks,
    recentSegments: recent,
    speakers,
    live: meeting.status === 'recording',
    generatedAt: new Date(),
  };
}

export function parsePagination(query: any, defaultLimit = 20): Pagination {
  return getPagination({ query } as any, defaultLimit, 100);
}

export async function assertMeetingAccess(meetingId: string, userId: string) {
  const meeting = await Meeting.findById(meetingId);
  if (!meeting) throw notFound('Meeting not found');
  if (String(meeting.ownerId) === userId) return meeting;
  const participant = meeting.participants.find((p) => String(p.user) === userId);
  if (!participant) throw notFound('Meeting not found');
  return meeting;
}

export async function removeMeetingFromFolder(meeting: any) {
  meeting.folderId = undefined;
  await meeting.save();
}

export function meetingObjectId(id: string) {
  return new mongoose.Types.ObjectId(id);
}
