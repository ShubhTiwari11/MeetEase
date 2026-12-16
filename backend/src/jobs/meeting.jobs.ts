import { Meeting } from '../models/Meeting';
import { env } from '../config/env';
import { enqueueJob } from './runner';
import { generateSummaryNow, extractTasksNow } from '../services/ai/ai.service';
import { logger } from '../utils/logger';

/**
 * Marks the meeting as processing immediately, then generates the summary in
 * the background so recording / navigation is never blocked.
 */
export async function queueSummary(meetingId: string, _options: { regenerate?: boolean } = {}) {
  const meeting = await Meeting.findById(meetingId).select('ai title ownerId');
  if (!meeting) throw new Error('Meeting not found');
  if (meeting.ai.summaryStatus === 'processing') {
    return { status: 'processing' as const, alreadyQueued: true };
  }

  meeting.ai.summaryStatus = 'processing';
  meeting.ai.summaryError = undefined;
  await meeting.save();

  enqueueJob(`summary:${meetingId}`, async () => {
    try {
      await generateSummaryNow(meetingId);
    } catch (err) {
      logger.error(`Summary generation failed for ${meetingId}`, err);
      throw err;
    }
  });

  return { status: 'processing' as const, alreadyQueued: false };
}

export async function queueTaskExtraction(
  meetingId: string,
  actorId: string,
  options: { regenerate?: boolean } = {},
) {
  enqueueJob(`tasks:${meetingId}`, async () => {
    try {
      await extractTasksNow(meetingId, actorId, options);
    } catch (err) {
      logger.error(`Task extraction failed for ${meetingId}`, err);
      throw err;
    }
  });
}

export async function queuePostMeetingJobs(meetingId: string, actorId: string) {
  // audio:stop already waits for final segment writes, but keep a short grace
  // period for slow storage/transcription flushes so a late first segment is
  // still analysed instead of being skipped forever.
  let meeting = await Meeting.findById(meetingId).select('stats ai ownerId').lean();
  for (let attempt = 0; attempt < 4 && meeting && (meeting.stats?.segmentCount || 0) === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    meeting = await Meeting.findById(meetingId).select('stats ai ownerId').lean();
  }
  if (!meeting || (meeting.stats?.segmentCount || 0) === 0) return;

  const ownerId = meeting.ownerId;
  const owner = await import('../models/User').then(({ User }) =>
    User.findById(ownerId).select('preferences'),
  );
  if (owner?.preferences?.autoSummarize !== false) {
    await queueSummary(meetingId);
  }
  enqueueJob(`extract-tasks:${meetingId}`, async () => {
    await extractTasksNow(meetingId, actorId);
  });
}

export function queueFollowUp(meetingId: string) {
  enqueueJob(`followup:${meetingId}`, async () => {
    // Placeholder hook for future scheduled emails; generation happens on demand.
    logger.info(`follow-up queued for ${meetingId} (${env.NODE_ENV})`);
  });
}
