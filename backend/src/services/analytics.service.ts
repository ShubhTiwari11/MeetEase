import { Types } from 'mongoose';
import { Meeting } from '../models/Meeting';
import { MeetingSummary } from '../models/MeetingSummary';
import { ActionItem } from '../models/ActionItem';
import { Notification } from '../models/Notification';
import { TranscriptSegment } from '../models/TranscriptSegment';
import { Speaker } from '../models/Speaker';

const DAY = 24 * 60 * 60 * 1000;

export function calculateMeetingStats(speakers: any[], meetingStats?: { wordCount?: number; segmentCount?: number }) {
  const totalMs = speakers.reduce((acc, s) => acc + (s.totalSpeakingMs || 0), 0);
  const items = speakers
    .map((s) => ({
      speakerId: s.speakerId,
      displayName: s.displayName,
      color: s.color,
      isUnknown: s.isUnknown,
      speakingMs: s.totalSpeakingMs || 0,
      segmentCount: s.segmentCount || 0,
      share: totalMs > 0 ? Math.round(((s.totalSpeakingMs || 0) / totalMs) * 100) : 0,
    }))
    .sort((a, b) => b.speakingMs - a.speakingMs);
  return {
    speakers: items,
    totals: {
      speakerCount: items.length,
      speakingMs: totalMs,
      wordCount: meetingStats?.wordCount || 0,
      segmentCount: meetingStats?.segmentCount || 0,
    },
    note: 'Participation is computed from attributed transcript speaking time and is an estimate, not a performance rating.',
  };
}

export async function getDashboard(userId: string) {
  const uid = new Types.ObjectId(userId);
  const accessFilter = {
    $or: [{ ownerId: uid }, { 'participants.user': uid }],
    deletedAt: null,
  };
  const ownedFilter = { ownerId: uid, deletedAt: null };
  const taskScope = { $or: [{ ownerId: uid }, { assigneeUserId: uid }], deletedAt: null };
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * DAY);

  const [
    totalMeetings,
    ownedMeetings,
    recordings,
    taskCounts,
    overdue,
    dueToday,
    recentMeetings,
    upcomingDeadlines,
    summaries,
    unread,
    activeMeetings,
  ] = await Promise.all([
    Meeting.countDocuments(accessFilter),
    Meeting.countDocuments(ownedFilter),
    Meeting.aggregate([
      { $match: ownedFilter },
      { $group: { _id: null, totalMs: { $sum: '$durationMs' }, completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } } } },
    ]),
    ActionItem.aggregate([
      { $match: taskScope },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
        },
      },
    ]),
    ActionItem.countDocuments({
      ...taskScope,
      status: { $in: ['todo', 'in_progress'] },
      deadline: { $lt: now },
    }),
    ActionItem.countDocuments({
      ...taskScope,
      status: { $in: ['todo', 'in_progress'] },
      deadline: {
        $gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()),
        $lt: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
      },
    }),
    Meeting.find(accessFilter)
      .sort({ updatedAt: -1 })
      .limit(5)
      .populate('ownerId', 'name avatar')
      .populate('participants.user', 'name avatar')
      .lean(),
    ActionItem.find({
      ...taskScope,
      status: { $in: ['todo', 'in_progress'] },
      deadline: { $gte: now, $lte: new Date(now.getTime() + 14 * DAY) },
    })
      .sort({ deadline: 1 })
      .limit(6)
      .populate('meetingId', 'title')
      .lean(),
    MeetingSummary.find({ meetingId: { $in: await ownedMeetingIds(uid) } })
      .sort({ generatedAt: -1 })
      .limit(4)
      .populate('meetingId', 'title startedAt createdAt')
      .lean(),
    Notification.countDocuments({ userId, readAt: null }),
    Meeting.countDocuments({ ...accessFilter, status: 'recording' }),
  ]);

  const meetingIds = recentMeetings.map((m) => m._id);
  const [recentSummaries, pendingCounts] = await Promise.all([
    MeetingSummary.find({ meetingId: { $in: meetingIds } })
      .select('meetingId executiveSummary decisions unresolvedQuestions provider')
      .lean(),
    ActionItem.aggregate([
      {
        $match: {
          meetingId: { $in: meetingIds },
          status: { $in: ['todo', 'in_progress'] },
          deletedAt: null,
        },
      },
      { $group: { _id: '$meetingId', count: { $sum: 1 } } },
    ]),
  ]);
  const summaryMap = new Map(recentSummaries.map((s) => [String(s.meetingId), s]));
  const pendingMap = new Map(pendingCounts.map((p) => [String(p._id), p.count]));

  // Daily activity for the last 7 days (owner meetings).
  const activityRows = await Meeting.aggregate([
    {
      $match: {
        ownerId: uid,
        deletedAt: null,
        $or: [
          { startedAt: { $gte: weekAgo } },
          { startedAt: { $exists: false }, createdAt: { $gte: weekAgo } },
        ],
      },
    },
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m-%d', date: { $ifNull: ['$startedAt', '$createdAt'] } },
        },
        meetings: { $sum: 1 },
        durationMs: { $sum: '$durationMs' },
      },
    },
    { $sort: { _id: 1 } },
  ]);
  const activityMap = new Map(activityRows.map((r) => [r._id, r]));
  const weeklyActivity = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (6 - i));
    const key = date.toISOString().slice(0, 10);
    const row = activityMap.get(key);
    return {
      date: key,
      label: date.toLocaleDateString('en-US', { weekday: 'short' }),
      meetings: row?.meetings || 0,
      minutes: Math.round((row?.durationMs || 0) / 60000),
    };
  });

  const durationBucketsRows = await Meeting.aggregate([
    { $match: { ...ownedFilter, durationMs: { $gt: 0 } } },
    {
      $bucket: {
        groupBy: '$durationMs',
        boundaries: [1, 15 * 60000, 30 * 60000, 60 * 60000],
        default: '60+',
        output: { count: { $sum: 1 } },
      },
    },
  ]);
  const bucketLabel: Record<string, string> = {
    '1': '< 15m',
    '900000': '15–30m',
    '1800000': '30–60m',
    '3600000': '60m+',
    '60+': '60m+',
  };
  const durationBuckets = durationBucketsRows.map((r: any) => ({
    name: bucketLabel[String(r._id)] || '60m+',
    count: r.count,
  }));

  const ownedSummaries = await MeetingSummary.find({
    meetingId: { $in: await ownedMeetingIds(uid) },
  })
    .select('topics decisions unresolvedQuestions provider executiveSummary generatedAt meetingId')
    .lean();

  const topicCounts = new Map<string, number>();
  for (const summary of ownedSummaries) {
    for (const topic of summary.topics || []) {
      const key = topic.toLowerCase();
      topicCounts.set(key, (topicCounts.get(key) || 0) + 1);
    }
  }
  const topTopics = [...topicCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([topic, count]) => ({ topic: topic.replace(/\b\w/g, (c) => c.toUpperCase()), count }));

  const taskStatusMap: Record<string, number> = {};
  for (const row of taskCounts) taskStatusMap[row._id] = row.count;
  const totalTasks = Object.values(taskStatusMap).reduce((a, b) => a + b, 0);
  const completedTasks = taskStatusMap.done || 0;
  const pendingTasks = (taskStatusMap.todo || 0) + (taskStatusMap.in_progress || 0);

  return {
    stats: {
      totalMeetings,
      ownedMeetings,
      completedMeetings: recordings[0]?.completed || 0,
      recordingHours: Number(((recordings[0]?.totalMs || 0) / 3_600_000).toFixed(1)),
      totalActionItems: totalTasks,
      pendingTasks,
      completedTasks,
      overdueTasks: overdue,
      dueTodayTasks: dueToday,
      activeMeetings,
      unreadNotifications: unread,
      totalDecisions: ownedSummaries.reduce((acc, s) => acc + (s.decisions?.length || 0), 0),
      openQuestions: ownedSummaries.reduce((acc, s) => acc + (s.unresolvedQuestions?.length || 0), 0),
    },
    recentMeetings: recentMeetings.map((m) => {
      const summary = summaryMap.get(String(m._id));
      return {
        ...m,
        summaryPreview: summary?.executiveSummary?.slice(0, 200) || null,
        summaryProvider: summary?.provider || null,
        pendingTaskCount: pendingMap.get(String(m._id)) || 0,
      };
    }),
    upcomingDeadlines,
    weeklyActivity,
    durationBuckets: durationBuckets.length
      ? durationBuckets
      : [
          { name: '< 15m', count: 0 },
          { name: '15–30m', count: 0 },
          { name: '30–60m', count: 0 },
          { name: '60m+', count: 0 },
        ],
    recentInsights: summaries.map((s: any) => ({
      meetingId: s.meetingId?._id || s.meetingId,
      meetingTitle: s.meetingId?.title || 'Meeting',
      date: s.meetingId?.startedAt || s.generatedAt,
      executiveSummary: s.executiveSummary,
      provider: s.provider,
      decisionCount: s.decisions?.length || 0,
      openQuestionCount: s.unresolvedQuestions?.length || 0,
    })),
    topTopics,
    ai: {
      summariesGenerated: ownedSummaries.length,
      meetingsWithoutSummary: Math.max(0, ownedMeetings - ownedSummaries.length),
    },
  };
}

async function ownedMeetingIds(uid: Types.ObjectId) {
  const meetings = await Meeting.find({ ownerId: uid, deletedAt: null }).select('_id').limit(1000).lean();
  return meetings.map((m) => m._id);
}

export async function getMeetingAnalytics(meetingId: string) {
  const [segments, speakers, meeting] = await Promise.all([
    TranscriptSegment.find({ meetingId, isFinal: true })
      .select('speakerId text startTime endTime source')
      .sort({ startTime: 1 })
      .limit(5000)
      .lean(),
    Speaker.find({ meetingId }).lean(),
    Meeting.findById(meetingId).select('durationMs stats title').lean(),
  ]);

  const nameMap = new Map(speakers.map((s) => [s.speakerId, s.displayName]));
  const colorMap = new Map(speakers.map((s) => [s.speakerId, s.color]));
  const perSpeaker = new Map<
    string,
    { speakingMs: number; segments: number; words: number }
  >();
  const sources: Record<string, number> = {};

  for (const segment of segments) {
    const entry = perSpeaker.get(segment.speakerId) || { speakingMs: 0, segments: 0, words: 0 };
    entry.speakingMs += Math.max(0, (segment.endTime - segment.startTime) * 1000);
    entry.segments += 1;
    entry.words += segment.text.trim() ? segment.text.trim().split(/\s+/).length : 0;
    perSpeaker.set(segment.speakerId, entry);
    sources[segment.source] = (sources[segment.source] || 0) + 1;
  }

  const totalMs = [...perSpeaker.values()].reduce((acc, v) => acc + v.speakingMs, 0);
  const participation = [...perSpeaker.entries()]
    .map(([speakerId, data]) => ({
      speakerId,
      displayName: nameMap.get(speakerId) || speakerId,
      color: colorMap.get(speakerId) || '#8B5CF6',
      speakingMs: Math.round(data.speakingMs),
      speakingMinutes: Number((data.speakingMs / 60000).toFixed(1)),
      segments: data.segments,
      words: data.words,
      share: totalMs ? Math.round((data.speakingMs / totalMs) * 100) : 0,
    }))
    .sort((a, b) => b.speakingMs - a.speakingMs);

  // 5-minute timeline buckets
  const bucketSize = 300;
  const maxSeconds = segments.length ? segments[segments.length - 1].endTime : 0;
  const timeline = Array.from({ length: Math.max(1, Math.ceil(maxSeconds / bucketSize)) }, (_, i) => {
    const start = i * bucketSize;
    const bucketSegments = segments.filter((s) => s.startTime >= start && s.startTime < start + bucketSize);
    const words = bucketSegments.reduce(
      (acc, s) => acc + (s.text.trim() ? s.text.trim().split(/\s+/).length : 0),
      0,
    );
    return {
      minute: Math.round(start / 60),
      label: `${Math.round(start / 60)}m`,
      segments: bucketSegments.length,
      words,
    };
  });

  return {
    meeting: { id: meetingId, title: meeting?.title, durationMs: meeting?.durationMs || 0 },
    participation,
    timeline,
    sources: Object.entries(sources).map(([source, count]) => ({ source, count })),
    totals: {
      segments: segments.length,
      words: segments.reduce(
        (acc, s) => acc + (s.text.trim() ? s.text.trim().split(/\s+/).length : 0),
        0,
      ),
      speakers: perSpeaker.size,
      speakingMs: Math.round(totalMs),
      transcriptionCoverage: meeting?.durationMs
        ? Math.min(100, Math.round((maxSeconds * 1000 * 100) / meeting.durationMs))
        : null,
    },
    note: 'Speaking time is estimated from transcript segment boundaries. Unknown speakers are grouped separately.',
  };
}

export async function getWeeklyDigest(userId: string, from: Date, to: Date) {
  const uid = new Types.ObjectId(userId);
  const meetings = await Meeting.find({
    ownerId: uid,
    deletedAt: null,
    $or: [
      { startedAt: { $gte: from, $lte: to } },
      { startedAt: { $exists: false }, createdAt: { $gte: from, $lte: to } },
    ],
  })
    .sort({ startedAt: -1 })
    .lean();

  const ids = meetings.map((m) => m._id);
  const [summaries, tasks, dueTasks] = await Promise.all([
    MeetingSummary.find({ meetingId: { $in: ids } }).lean(),
    ActionItem.find({
      $or: [{ ownerId: uid }, { assigneeUserId: uid }],
      createdAt: { $gte: from, $lte: to },
    }).lean(),
    ActionItem.find({
      $or: [{ ownerId: uid }, { assigneeUserId: uid }],
      status: { $in: ['todo', 'in_progress'] },
      deadline: { $gte: new Date(), $lte: new Date(Date.now() + 7 * DAY) },
    })
      .select('title deadline assigneeName priority')
      .sort({ deadline: 1 })
      .limit(10)
      .lean(),
  ]);

  const topicCounts = new Map<string, number>();
  let decisions = 0;
  let openQuestions = 0;
  for (const summary of summaries) {
    decisions += summary.decisions?.length || 0;
    openQuestions += summary.unresolvedQuestions?.length || 0;
    for (const topic of summary.topics || []) {
      const key = topic.toLowerCase();
      topicCounts.set(key, (topicCounts.get(key) || 0) + 1);
    }
  }

  return {
    range: { from, to },
    totals: {
      meetings: meetings.length,
      recordingMinutes: Math.round(meetings.reduce((acc, m) => acc + (m.durationMs || 0), 0) / 60000),
      decisions,
      openQuestions,
      tasksCreated: tasks.length,
      tasksCompleted: tasks.filter((t) => t.status === 'done').length,
      summaries: summaries.length,
    },
    meetings: meetings.slice(0, 10).map((m) => {
      const summary = summaries.find((s) => String(s.meetingId) === String(m._id));
      return {
        id: String(m._id),
        title: m.title,
        date: m.startedAt || m.createdAt,
        durationMinutes: Math.round((m.durationMs || 0) / 60000),
        executiveSummary: summary?.executiveSummary?.slice(0, 300) || null,
      };
    }),
    topTopics: [...topicCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([topic, count]) => ({ topic: topic.replace(/\b\w/g, (c) => c.toUpperCase()), count })),
    upcomingDeadlines: dueTasks,
    note: 'Digest contains only stored meeting, summary and task data. Effectiveness metrics are not included here.',
  };
}
