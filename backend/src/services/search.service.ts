import { Types } from 'mongoose';
import { Meeting } from '../models/Meeting';
import { MeetingSummary } from '../models/MeetingSummary';
import { ActionItem } from '../models/ActionItem';
import { TranscriptSegment } from '../models/TranscriptSegment';
import { escapeRegex } from '../utils/text';
import { accessibleMeetingIds } from './access.service';

export async function globalSearch(userId: string, query: string, limit = 8) {
  const q = query.trim();
  if (!q) return { meetings: [], transcripts: [], tasks: [], summaries: [] };
  const rx = new RegExp(escapeRegex(q), 'i');
  const ids = await accessibleMeetingIds(userId);
  const meetingObjectIds = ids.map((id) => new Types.ObjectId(id));

  const [meetings, transcripts, tasks, summaries] = await Promise.all([
    Meeting.find({
      _id: { $in: meetingObjectIds },
      deletedAt: null,
      $or: [{ title: rx }, { description: rx }, { tags: rx }],
    })
      .select('title status startedAt durationMs createdAt tags')
      .sort({ updatedAt: -1 })
      .limit(limit)
      .lean(),
    TranscriptSegment.find({
      meetingId: { $in: meetingObjectIds },
      isFinal: true,
      text: rx,
    })
      .select('meetingId text startTime speakerId')
      .limit(limit * 2)
      .lean(),
    ActionItem.find({
      $or: [{ ownerId: userId }, { assigneeUserId: userId }],
      $and: [{ $or: [{ title: rx }, { description: rx }] }],
    })
      .select('title status priority deadlineText assigneeName meetingId')
      .limit(limit)
      .lean(),
    MeetingSummary.find({ meetingId: { $in: meetingObjectIds }, executiveSummary: rx })
      .select('meetingId executiveSummary')
      .limit(limit)
      .lean(),
  ]);

  const transcriptMeetingIds = [...new Set(transcripts.map((t) => String(t.meetingId)))];
  const titles = await Meeting.find({ _id: { $in: transcriptMeetingIds } })
    .select('title')
    .lean();
  const titleMap = new Map(titles.map((t) => [String(t._id), t.title]));

  return {
    meetings: meetings.map((m) => ({
      id: String(m._id),
      title: m.title,
      status: m.status,
      date: m.startedAt || m.createdAt,
      durationMs: m.durationMs,
    })),
    transcripts: transcripts.slice(0, limit).map((t) => ({
      id: String(t._id),
      meetingId: String(t.meetingId),
      meetingTitle: titleMap.get(String(t.meetingId)) || 'Meeting',
      text: t.text.slice(0, 280),
      startTime: t.startTime,
      speakerId: t.speakerId,
    })),
    tasks: tasks.map((t) => ({
      id: String(t._id),
      title: t.title,
      status: t.status,
      priority: t.priority,
      deadlineText: t.deadlineText,
      assigneeName: t.assigneeName,
      meetingId: t.meetingId ? String(t.meetingId) : undefined,
    })),
    summaries: summaries.map((s) => ({
      meetingId: String(s.meetingId),
      snippet: s.executiveSummary.slice(0, 280),
    })),
  };
}
