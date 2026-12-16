import { Meeting } from '../models/Meeting';
import { MeetingInvitation } from '../models/MeetingInvitation';
import { MeetingSummary } from '../models/MeetingSummary';
import { ActionItem } from '../models/ActionItem';
import { env } from '../config/env';
import { HttpError, badRequest, forbidden, notFound } from '../utils/httpError';
import { generateUrlToken, hashToken } from '../utils/tokens';
import { sendSummaryEmail } from './email.service';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Summary-share tokens are deliberately distinguishable from meeting
 * invitation tokens. A summary token can only be redeemed through the public
 * summary endpoint and can never be accepted as a meeting invitation, so it
 * never unlocks the transcript, recording, participants or internal details.
 */
export const SUMMARY_TOKEN_PREFIX = 'sm_';

export function isSummaryShareToken(token: string): boolean {
  return token.startsWith(SUMMARY_TOKEN_PREFIX);
}

function activeInvitation(invitation: any) {
  if (invitation.status === 'revoked') {
    throw forbidden('This summary link has been revoked');
  }
  if (invitation.status === 'expired' || invitation.expiresAt.getTime() < Date.now()) {
    throw new HttpError(410, 'This summary link has expired', 'SUMMARY_LINK_EXPIRED');
  }
  if (invitation.status !== 'pending') {
    throw notFound('This summary link is invalid');
  }
}

/** Creates an expiring, revocable link that exposes only summary content. */
export async function createSummaryShare(input: {
  meeting: any;
  inviter: { id: string; name: string };
  email?: string;
  expiresInDays?: number;
}) {
  const summary = await MeetingSummary.findOne({ meetingId: input.meeting._id })
    .select('status')
    .lean();
  if (!summary || summary.status !== 'ready') {
    throw badRequest('Generate a summary before sharing it');
  }

  const token = `${SUMMARY_TOKEN_PREFIX}${generateUrlToken()}`;
  const expiresInDays = input.expiresInDays || 14;
  const expiresAt = new Date(Date.now() + expiresInDays * DAY);

  const invitation = await MeetingInvitation.create({
    meetingId: input.meeting._id,
    email: input.email,
    permission: 'viewer',
    tokenHash: hashToken(token),
    expiresAt,
    status: 'pending',
    createdBy: input.inviter.id,
    lastSentAt: new Date(),
  });

  const shareUrl = `${env.FRONTEND_URL}/summary/${token}`;

  const emailResult = input.email
    ? await sendSummaryEmail({
      to: input.email,
      inviterName: input.inviter.name,
      meetingTitle: input.meeting.title,
      url: shareUrl,
      expiresAt,
    })
    : undefined;

  return {
    invitationId: String(invitation._id),
    shareUrl,
    expiresAt,
    emailSent: emailResult?.sent ?? false,
    emailStatus: emailResult?.status ?? 'not_requested',
  };
}

/**
 * Public read model for a shared summary. Deliberately excludes transcript
 * segments, audio/recording metadata, participant emails, owner ids and any
 * other internal meeting or user fields.
 */
export async function getPublicSummary(token: string) {
  if (!isSummaryShareToken(token)) throw notFound('This summary link is invalid');

  const invitation = await MeetingInvitation.findOne({ tokenHash: hashToken(token) });
  if (!invitation) throw notFound('This summary link is invalid');
  activeInvitation(invitation);

  const meeting = await Meeting.findById(invitation.meetingId)
    .select('title description startedAt endedAt durationMs deletedAt')
    .lean();
  if (!meeting || meeting.deletedAt) throw notFound('The meeting no longer exists');

  const [summary, tasks] = await Promise.all([
    MeetingSummary.findOne({ meetingId: meeting._id }).lean(),
    ActionItem.find({ meetingId: meeting._id, status: { $ne: 'cancelled' } })
      .sort({ priority: 1, createdAt: 1 })
      .lean(),
  ]);

  return {
    meeting: {
      title: meeting.title,
      description: meeting.description,
      startedAt: meeting.startedAt,
      endedAt: meeting.endedAt,
      durationMs: meeting.durationMs,
    },
    summary: summary
      ? {
          executiveSummary: summary.executiveSummary,
          discussionPoints: (summary.discussionPoints || []).map((point) => ({
            topic: point.topic,
            details: point.details,
          })),
          decisions: (summary.decisions || []).map((decision) => ({ text: decision.text })),
          unresolvedQuestions: summary.unresolvedQuestions || [],
          problems: summary.problems || [],
          keyTakeaways: summary.keyTakeaways || [],
          topics: summary.topics || [],
          generatedAt: summary.generatedAt,
        }
      : null,
    tasks: tasks.map((task) => ({
      title: task.title,
      description: task.description,
      assigneeName: task.assigneeName,
      deadline: task.deadline,
      deadlineText: task.deadlineText,
      priority: task.priority,
      status: task.status,
    })),
    expiresAt: invitation.expiresAt,
  };
}
