import { Response } from 'express';
import { AuthenticatedRequest } from '../types';
import { asyncHandler } from '../utils/asyncHandler';
import { ok } from '../utils/respond';
import { getDashboard, getWeeklyDigest } from '../services/analytics.service';
import { enqueueJob } from '../jobs/runner';
import { generateInsightsNow } from '../services/ai/ai.service';
import { Meeting } from '../models/Meeting';
import { MeetingSummary } from '../models/MeetingSummary';
import { ActionItem } from '../models/ActionItem';
import { Types } from 'mongoose';

export const dashboard = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await getDashboard(req.user!.id);
  return ok(res, data);
});

export const digest = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  const from = req.query.from
    ? new Date(String(req.query.from))
    : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  const data = await getWeeklyDigest(req.user!.id, from, to);
  return ok(res, data);
});

/** Regenerates insights for every owned meeting that has a summary. */
export const regenerateInsights = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const meetings = await Meeting.find({
      ownerId: req.user!.id,
      deletedAt: null,
      'ai.summaryStatus': 'ready',
    })
      .select('_id')
      .limit(50)
      .lean();

    for (const meeting of meetings) {
      enqueueJob(`insights:${meeting._id}`, () => generateInsightsNow(String(meeting._id)));
    }
    return res.status(202).json({
      success: true,
      data: { queued: meetings.length, message: 'Insights regeneration queued.' },
    });
  },
);

export const workspaceOverview = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const uid = new Types.ObjectId(req.user!.id);
    const [meetings, summaries, tasks] = await Promise.all([
      Meeting.countDocuments({ ownerId: uid, deletedAt: null }),
      MeetingSummary.countDocuments({
        meetingId: {
          $in: (
            await Meeting.find({ ownerId: uid, deletedAt: null }).select('_id').limit(1000).lean()
          ).map((m) => m._id),
        },
      }),
      ActionItem.countDocuments({ ownerId: uid }),
    ]);
    return ok(res, {
      workspace: {
        meetings,
        summaries,
        tasks,
        storage: { audioRetentionDays: Number(process.env.AUDIO_RETENTION_DAYS || 30) },
      },
    });
  },
);
