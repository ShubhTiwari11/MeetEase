import { Meeting } from '../models/Meeting';
import { MeetingInvitation } from '../models/MeetingInvitation';
import { ActionItem } from '../models/ActionItem';
import { Notification } from '../models/Notification';
import { User } from '../models/User';
import { env } from '../config/env';
import { deleteStorageFile } from '../services/storage.service';
import { createNotification } from '../services/notification.service';
import { purgeDeletedContent } from '../services/meeting.service';
import { logger } from '../utils/logger';
import { jobStats } from './runner';

const DAY = 24 * 60 * 60 * 1000;

export async function expireInvitations() {
  const now = new Date();
  const expired = await MeetingInvitation.find({
    status: 'pending',
    expiresAt: { $lt: now },
  }).limit(100);

  for (const invitation of expired) {
    invitation.status = 'expired';
    await invitation.save();
    const meeting = await Meeting.findById(invitation.meetingId).select('title ownerId');
    if (meeting) {
      await createNotification({
        userId: String(meeting.ownerId),
        type: 'invitation_expiring',
        title: 'Invitation expired',
        message: `An invitation to "${meeting.title}" expired without being accepted.`,
        meetingId: String(meeting._id),
      }).catch(() => undefined);
    }
  }
  return expired.length;
}

export async function sendDeadlineReminders() {
  const now = new Date();
  const soon = new Date(now.getTime() + DAY);
  const tasks = await ActionItem.find({
    status: { $in: ['todo', 'in_progress'] },
    deadline: { $gte: now, $lte: soon },
    assigneeUserId: { $exists: true, $ne: null },
  }).limit(100);

  let sent = 0;
  for (const task of tasks) {
    const existing = await Notification.findOne({
      userId: task.assigneeUserId,
      taskId: task._id,
      type: 'deadline_reminder',
      createdAt: { $gte: new Date(now.getTime() - 20 * 60 * 60 * 1000) },
    });
    if (existing) continue;

    const meeting = task.meetingId
      ? await Meeting.findById(task.meetingId).select('title')
      : null;
    await createNotification({
      userId: String(task.assigneeUserId),
      type: 'deadline_reminder',
      title: 'Task due soon',
      message: `"${task.title}" is due ${task.deadline?.toDateString()}.`,
      meetingId: task.meetingId ? String(task.meetingId) : undefined,
      taskId: String(task._id),
      data: { meetingTitle: meeting?.title, deadline: task.deadline },
    });
    sent++;
  }
  return sent;
}

/** Removes audio files past the retention window but keeps transcript + AI data. */
export async function applyAudioRetention() {
  if (!env.AUDIO_RETENTION_DAYS) return 0;
  const cutoff = new Date(Date.now() - env.AUDIO_RETENTION_DAYS * DAY);
  const meetings = await Meeting.find({
    'recording.storageKey': { $exists: true },
    'recording.uploadedAt': { $lt: cutoff },
  }).limit(200);

  for (const meeting of meetings) {
    if (meeting.recording.storageKey) {
      await deleteStorageFile(meeting.recording.storageKey);
    }
    meeting.recording.storageKey = undefined;
    meeting.recording.status = 'none';
    meeting.recording.error = 'Audio removed by retention policy';
    await meeting.save();
  }
  return meetings.length;
}

export async function recoverStuckSummaries() {
  const jobs = jobStats();
  if (jobs.queued || jobs.running) return 0;
  const cutoff = new Date(Date.now() - 20 * 60 * 1000);
  const result = await Meeting.updateMany(
    {
      'ai.summaryStatus': 'processing',
      updatedAt: { $lt: cutoff },
    },
    {
      $set: {
        'ai.summaryStatus': 'failed',
        'ai.summaryError': 'Summary generation timed out. Try regenerating.',
      },
    },
  );
  return result.modifiedCount;
}

export async function runScheduledJobs() {
  try {
    const [expired, reminders, retained, purged, recovered] = await Promise.all([
      expireInvitations(),
      sendDeadlineReminders(),
      applyAudioRetention(),
      purgeDeletedContent(),
      recoverStuckSummaries(),
    ]);
    if (expired || reminders || retained || purged.tasks || purged.summaries || purged.meetings) {
      logger.info(
        `Scheduler: ${expired} invitations expired, ${reminders} reminders sent, ${retained} audio files retained-purged, ` +
          `${purged.meetings} meetings/${purged.summaries} summaries/${purged.tasks} tasks purged`,
      );
    }
    if (recovered) logger.info(`Marked ${recovered} interrupted summaries as retryable.`);
  } catch (err) {
    logger.error('Scheduled job cycle failed', err);
  }
}

export function startScheduler(): NodeJS.Timeout | null {
  if (env.isTest) return null;
  const timer = setInterval(() => void runScheduledJobs(), 30 * 60 * 1000);
  timer.unref();
  setTimeout(() => void runScheduledJobs(), 8000).unref();
  return timer;
}

export async function unreadNotificationCount(userId: string) {
  return Notification.countDocuments({ userId, readAt: null });
}

export async function findUserByEmail(email: string) {
  return User.findOne({ email }).select('_id name email').lean();
}
