import fs from 'node:fs';
import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { created, noContent, ok } from '../utils/respond';
import { badRequest, forbidden, notFound } from '../utils/httpError';
import * as meetings from '../services/meeting.service';
import * as analytics from '../services/analytics.service';
import * as transcriptService from '../services/transcript.service';
import * as sharing from '../services/invitation.service';
import * as summaryShare from '../services/summaryShare.service';
import * as ai from '../services/ai/ai.service';
import { MeetingSummary } from '../models/MeetingSummary';
import { ActionItem } from '../models/ActionItem';
import { TranscriptSegment } from '../models/TranscriptSegment';
import { Speaker } from '../models/Speaker';
import { MeetingChatMessage } from '../models/MeetingChatMessage';
import { upload } from '../middleware/upload';
import { removeTempFile, resolveStoragePath, deleteStorageFile } from '../services/storage.service';
import {
  buildTranscriptExport,
  safeFileName,
  summaryToDocx,
  summaryToMarkdown,
  summaryToPdf,
  TranscriptFormat,
  SummaryFormat,
} from '../services/export.service';
import { getPagination } from '../utils/pagination';
import { formatTimestamp } from '../utils/text';
import { fallbackSpeakerName } from '../utils/speaker';
import { queueSummary, queueTaskExtraction } from '../jobs/meeting.jobs';
import { emitToMeeting } from '../sockets/registry';

export const create = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meeting = await meetings.createMeeting(req.user!.id, req.body);
  return created(res, { meeting });
});

export const list = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const pagination = getPagination(req, 20, 100);
  const result = await meetings.listMeetings(req.user!.id, req.query as any, pagination);
  return ok(res, { meetings: result.items }, result.pagination);
});

export const detail = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const bundle = await meetings.getMeetingDetail(String(req.meeting!._id), req.meetingRole!);
  return ok(res, bundle);
});

export const update = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meeting = await meetings.updateMeeting(req.meeting, req.meetingRole!, req.body);
  return ok(res, { meeting });
});

export const remove = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meeting = await meetings.softDeleteMeeting(req.meeting);
  return ok(res, { meeting, message: 'Meeting moved to trash' });
});

export const restore = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meeting = await meetings.restoreMeeting(req.meeting);
  return ok(res, { meeting });
});

export const bulkRemove = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const deleted = await meetings.bulkSoftDeleteMeetings(req.user!.id, req.body.ids);
  return ok(res, {
    deleted,
    count: deleted.length,
    message: `${deleted.length} meeting${deleted.length === 1 ? '' : 's'} deleted`,
  });
});

export const permanentRemove = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await meetings.permanentlyDeleteMeeting(req.meeting);
  return noContent(res);
});

export const start = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meeting = await meetings.startMeeting(req.meeting, req.user!.id);
  return ok(res, { meeting });
});

export const stop = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meeting = await meetings.stopMeeting(req.meeting, req.user!.id, {
    durationMs: req.body?.durationMs,
    channels: req.body?.channels,
  });
  const summaryStatus =
    (meeting.stats?.segmentCount || 0) > 0 ? 'processing' : 'unavailable';
  return ok(res, { meeting, summaryStatus });
});

export const uploadRecordingHandler = [
  upload.single('audio'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: { code: 'NO_FILE', message: 'No audio recording was provided' },
      });
    }
    let channels: string[] = [];
    if (typeof req.body.channels === 'string') {
      try {
        const parsed = JSON.parse(req.body.channels);
        if (Array.isArray(parsed)) channels = parsed.filter((c) => typeof c === 'string');
      } catch {
        channels = req.body.channels.split(',').map((c: string) => c.trim());
      }
    }
    try {
      const meeting = await meetings.uploadRecording(req.meeting, req.file, {
        durationMs: Number(req.body.durationMs) || undefined,
        channels,
      });
      emitToMeeting(String(meeting._id), 'meeting:updated', {
        meetingId: String(meeting._id),
        recordingStatus: meeting.recording.status,
      });
      return created(res, {
        recording: {
          status: meeting.recording.status,
          mimeType: meeting.recording.mimeType,
          sizeBytes: meeting.recording.sizeBytes,
          durationMs: meeting.recording.durationMs,
          channels: meeting.recording.channels,
          uploadedAt: meeting.recording.uploadedAt,
        },
      });
    } catch (err) {
      await removeTempFile(req.file.path);
      throw err;
    }
  }),
];

export const downloadRecording = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const key = req.meeting.recording?.storageKey;
  if (!key) throw notFound('This meeting does not have a stored recording');
  const absolute = resolveStoragePath(key);
  if (!fs.existsSync(absolute)) throw notFound('Recording file is no longer available');
  const ext = key.split('.').pop() || 'webm';
  const fileName = `${safeFileName(req.meeting.title)}-recording.${ext}`;
  res.setHeader('Content-Type', req.meeting.recording.mimeType || 'audio/webm');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  const stat = fs.statSync(absolute);
  res.setHeader('Content-Length', stat.size);
  fs.createReadStream(absolute).pipe(res);
});

export const deleteRecording = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meeting = req.meeting;
  if (meeting.recording?.storageKey) {
    await deleteStorageFile(meeting.recording.storageKey);
  }
  meeting.recording = { status: 'none', channels: meeting.recording?.channels || [] };
  await meeting.save();
  return ok(res, { message: 'Recording deleted. Transcript and AI outputs were kept.' });
});

/* --------------------------- Transcript --------------------------- */

export const getTranscript = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meetingId = String(req.meeting!._id);
  const [segments, speakers] = await Promise.all([
    transcriptService.getSegments(meetingId, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      speakerId: typeof req.query.speakerId === 'string' ? req.query.speakerId : undefined,
      limit: Number(req.query.limit) || 5000,
    }),
    Speaker.find({ meetingId }).sort({ createdAt: 1 }).lean(),
  ]);
  const names = new Map(speakers.map((s) => [s.speakerId, s.displayName]));
  const colors = new Map(speakers.map((s) => [s.speakerId, s.color]));
  return ok(res, {
    segments: segments.map((s) => ({
      ...s,
      speakerName: names.get(s.speakerId) || fallbackSpeakerName(s.speakerId),
      speakerColor: colors.get(s.speakerId) || '#8B5CF6',
    })),
    speakers,
    stats: req.meeting.stats,
  });
});

export const editTranscriptSegment = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const segment = await TranscriptSegment.findById(req.params.segmentId);
    if (!segment) throw notFound('Transcript segment not found');
    const access = await import('../services/access.service').then(({ resolveMeetingAccess }) =>
      resolveMeetingAccess(String(segment.meetingId), req.user!.id),
    );
    if (!access) throw notFound('Transcript segment not found');
    if (access.role === 'viewer') throw forbidden('You have view-only access');

    const updated = await transcriptService.updateSegment(
      String(segment.meetingId),
      String(segment._id),
      req.user!.id,
      req.body,
    );
    emitToMeeting(String(segment.meetingId), 'transcript:updated', {
      segmentId: String(updated._id),
      text: updated.text,
      speakerId: updated.speakerId,
    });
    return ok(res, { segment: updated });
  },
);

export const deleteTranscriptSegment = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const segment = await TranscriptSegment.findById(req.params.segmentId);
    if (!segment) throw notFound('Transcript segment not found');
    const access = await import('../services/access.service').then(({ resolveMeetingAccess }) =>
      resolveMeetingAccess(String(segment.meetingId), req.user!.id),
    );
    if (!access) throw notFound('Transcript segment not found');
    if (access.role === 'viewer') throw forbidden('You have view-only access');

    await transcriptService.deleteSegment(String(segment.meetingId), String(segment._id));
    emitToMeeting(String(segment.meetingId), 'transcript:deleted', {
      segmentId: String(segment._id),
    });
    return noContent(res);
  },
);

export const renameSpeaker = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const speaker = await transcriptService.renameSpeaker(
    String(req.meeting!._id),
    req.params.speakerId,
    req.body.displayName,
  );
  emitToMeeting(String(req.meeting!._id), 'speaker:updated', {
    speakerId: speaker.speakerId,
    displayName: speaker.displayName,
  });
  return ok(res, { speaker });
});

export const exportTranscript = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meetingId = String(req.meeting!._id);
  const format = (req.query.format as TranscriptFormat) || 'txt';
  if (!['txt', 'srt', 'vtt', 'json'].includes(format)) {
    throw badRequest('Unsupported transcript export format');
  }
  const [segments, speakers] = await Promise.all([
    transcriptService.getSegments(meetingId, { limit: 5000 }),
    Speaker.find({ meetingId }).lean(),
  ]);
  if (!segments.length) throw badRequest('There is no transcript to export yet');

  const { content, contentType, extension } = buildTranscriptExport(
    req.meeting,
    segments,
    speakers,
    format,
  );
  const fileName = `${safeFileName(req.meeting.title)}-transcript.${extension}`;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  return res.send(content);
});

/* ---------------------------- Summary ----------------------------- */

export const getSummary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meetingId = String(req.meeting!._id);
  const summary = await MeetingSummary.findOne({ meetingId }).lean();
  return ok(res, {
    summary,
    status: req.meeting.ai?.summaryStatus || 'none',
    error: req.meeting.ai?.summaryError || null,
    provider: summary?.provider || null,
  });
});

export const generateSummary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meetingId = String(req.meeting!._id);
  if ((req.meeting.stats?.segmentCount || 0) === 0) {
    throw badRequest(
      'There is no transcript to summarise yet. Record speech or import a transcript first.',
    );
  }
  const result = await queueSummary(meetingId, { regenerate: req.body?.regenerate });
  return res.status(202).json({
    success: true,
    data: {
      status: result.status,
      alreadyQueued: result.alreadyQueued,
      message: 'Summary generation started. This page updates automatically.',
    },
  });
});

export const editSummary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meetingId = String(req.meeting!._id);
  const summary = await MeetingSummary.findOne({ meetingId });
  if (!summary) throw notFound('No summary has been generated for this meeting');
  Object.assign(summary, req.body, {
    status: 'ready',
    editedAt: new Date(),
    version: (summary.version || 1) + 1,
  });
  await summary.save();
  await MeetingSummary.updateOne({ _id: summary._id }, { $set: { provider: summary.provider } });
  return ok(res, { summary });
});

export const deleteSummary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await meetings.deleteMeetingSummary(req.meeting);
  return ok(res, { message: 'Summary deleted' });
});

export const restoreSummary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const summary = await meetings.restoreMeetingSummary(req.meeting);
  return ok(res, { summary, message: 'Summary restored' });
});

export const exportSummary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const meetingId = String(req.meeting!._id);
  const format = (req.query.format as SummaryFormat) || 'md';
  const summary = await MeetingSummary.findOne({ meetingId }).lean();
  if (!summary) throw notFound('Generate a summary before exporting');

  const base = safeFileName(req.meeting.title);
  if (format === 'md' || format === 'txt') {
    const content = summaryToMarkdown(req.meeting, summary);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}-summary.${format}"`);
    return res.send(content);
  }
  if (format === 'pdf') {
    const buffer = await summaryToPdf(req.meeting, summary);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${base}-summary.pdf"`);
    return res.send(buffer);
  }
  if (format === 'docx') {
    const buffer = await summaryToDocx(req.meeting, summary);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${base}-summary.docx"`);
    return res.send(buffer);
  }
  throw badRequest('Unsupported summary export format');
});

/* -------------------------- AI actions ---------------------------- */

export const generateSummaryTasks = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const meetingId = String(req.meeting!._id);
    if ((req.meeting.stats?.segmentCount || 0) === 0) {
      throw badRequest('There is no transcript to extract action items from yet.');
    }
    const result = await ai.extractTasksNow(meetingId, req.user!.id, {
      regenerate: Boolean(req.body?.regenerate),
    });
    return ok(res, result);
  },
);

export const queueExtractTasks = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    await queueTaskExtraction(String(req.meeting!._id), req.user!.id, {
      regenerate: Boolean(req.body?.regenerate),
    });
    return res.status(202).json({
      success: true,
      data: { status: 'processing', message: 'Action item extraction started.' },
    });
  },
);

export const chat = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await ai.askMeetingQuestion({
    meetingId: String(req.meeting!._id),
    userId: req.user!.id,
    message: req.body.message,
    scope: 'meeting',
    history: req.body.history,
  });
  return ok(res, result);
});

export const chatHistory = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const messages = await MeetingChatMessage.find({
    meetingId: req.meeting!._id,
    userId: req.user!.id,
  })
    .sort({ createdAt: 1 })
    .limit(80)
    .lean();
  return ok(res, { messages });
});

export const insights = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await ai.generateInsightsNow(String(req.meeting!._id));
  return ok(res, result);
});

export const followUpEmail = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await ai.generateFollowUpEmail(String(req.meeting!._id));
  return ok(res, result);
});

export const agenda = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await ai.generateAgenda(String(req.meeting!._id), req.body?.context);
  return ok(res, result);
});

export const generateTitle = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const title = await ai.maybeGenerateTitle(String(req.meeting!._id), true);
  return ok(res, { title });
});

export const analyticsHandler = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await analytics.getMeetingAnalytics(String(req.meeting!._id));
  return ok(res, data);
});

export const context = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await meetings.getMeetingContext(String(req.meeting!._id));
  return ok(res, data);
});

/* --------------------------- Sharing ------------------------------ */

export const participants = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await sharing.listParticipants(req.meeting);
  return ok(res, data);
});

export const invite = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const inviter = await import('../models/User').then(({ User }) =>
    User.findById(req.user!.id).select('name'),
  );
  const result = await sharing.createInvitation({
    meeting: req.meeting,
    inviter: { id: req.user!.id, name: inviter?.name || 'A teammate' },
    email: req.body.email,
    userId: req.body.userId,
    permission: req.body.permission,
    expiresInDays: req.body.expiresInDays,
  });
  return created(res, result);
});

export const revokeInvite = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const invitation = await sharing.revokeInvitation(
    String(req.meeting!._id),
    req.params.invitationId,
  );
  return ok(res, { invitation });
});

export const removeParticipantHandler = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const meeting = await sharing.removeParticipant(req.meeting, req.params.userId);
    return ok(res, { meeting });
  },
);

export const updateParticipant = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const meeting = await sharing.updateParticipantRole(
      req.meeting,
      req.params.userId,
      req.body.permission || req.body.role,
    );
    return ok(res, { meeting });
  },
);

export const shareSummary = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const inviter = await import('../models/User').then(({ User }) =>
    User.findById(req.user!.id).select('name'),
  );
  const result = await summaryShare.createSummaryShare({
    meeting: req.meeting,
    inviter: { id: req.user!.id, name: inviter?.name || 'A teammate' },
    email: req.body.email,
    expiresInDays: req.body.expiresInDays,
  });
  return created(res, {
    invitation: {
      id: result.invitationId,
      meetingId: String(req.meeting._id),
      email: req.body.email,
      permission: 'viewer',
      status: 'pending',
      expiresAt: result.expiresAt,
    },
    shareUrl: result.shareUrl,
    // Kept for older clients. Both point at the public, summary-only page.
    summaryUrl: result.shareUrl,
    emailSent: result.emailSent,
    emailStatus: result.emailStatus,
    expiresAt: result.expiresAt,
    message: 'Summary-only share link created. It never exposes the transcript or recording.',
  });
});

/* ------------------------------ Tasks ----------------------------- */

export const meetingTasks = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const tasks = await ActionItem.find({ meetingId: req.meeting!._id })
    .sort({ createdAt: -1 })
    .lean();
  return ok(res, { tasks });
});

export { formatTimestamp };
