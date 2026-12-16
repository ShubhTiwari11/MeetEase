import { Types } from 'mongoose';
import { MeetingInvitation } from '../models/MeetingInvitation';
import { Meeting } from '../models/Meeting';
import { User } from '../models/User';
import { env } from '../config/env';
import { badRequest, conflict, forbidden, notFound } from '../utils/httpError';
import { generateUrlToken, hashToken } from '../utils/tokens';
import { sendInvitationEmail, type MailResult } from './email.service';
import { isSummaryShareToken } from './summaryShare.service';
import { createNotification } from './notification.service';
import { emitToMeeting } from '../sockets/registry';
import { logger } from '../utils/logger';

const DAY = 24 * 60 * 60 * 1000;

function publicInvitation(invitation: any) {
  return {
    id: String(invitation._id),
    meetingId: String(invitation.meetingId),
    email: invitation.email,
    invitedUser: invitation.invitedUser ? String(invitation.invitedUser) : undefined,
    permission: invitation.permission,
    status:
      invitation.status === 'pending' && invitation.expiresAt < new Date()
        ? 'expired'
        : invitation.status,
    expiresAt: invitation.expiresAt,
    createdAt: invitation.createdAt,
    acceptedAt: invitation.acceptedAt,
  };
}

export async function createInvitation(input: {
  meeting: any;
  inviter: { id: string; name: string };
  email?: string;
  userId?: string;
  permission: 'viewer' | 'editor';
  expiresInDays?: number;
}) {
  const { meeting, inviter } = input;

  let invitedUser: any = null;
  if (input.userId) {
    if (input.userId === String(meeting.ownerId)) {
      throw conflict('The meeting owner already has full access');
    }
    invitedUser = await User.findById(input.userId).select('_id name email');
    if (!invitedUser) throw notFound('User not found');
  } else if (input.email) {
    invitedUser = await User.findOne({ email: input.email }).select('_id name email');
    if (invitedUser && String(invitedUser._id) === String(meeting.ownerId)) {
      throw conflict('The meeting owner already has full access');
    }
  }

  const targetUserId = invitedUser ? String(invitedUser._id) : null;
  const alreadyParticipant = targetUserId
    ? meeting.participants.some((p: any) => String(p.user) === targetUserId)
    : false;
  if (alreadyParticipant) throw conflict('That person already has access to this meeting');

  const email = input.email || invitedUser?.email;
  if (!email && !targetUserId) throw badRequest('Provide an email or user to invite');

  // Revoke any still-pending duplicate invitation so only one active link exists.
  await MeetingInvitation.updateMany(
    {
      meetingId: meeting._id,
      status: 'pending',
      $or: [
        ...(targetUserId ? [{ invitedUser: targetUserId }] : []),
        ...(email ? [{ email }] : []),
      ],
    },
    { status: 'revoked' },
  );

  const token = generateUrlToken();
  const expiresInDays = input.expiresInDays || 7;
  const invitation = await MeetingInvitation.create({
    meetingId: meeting._id,
    invitedUser: targetedId(invitedUser),
    email,
    permission: input.permission,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + expiresInDays * DAY),
    status: 'pending',
    createdBy: inviter.id,
    lastSentAt: new Date(),
  });

  const inviteUrl = `${env.FRONTEND_URL}/invite/${token}`;
  let emailResult: MailResult | undefined;
  if (email) {
    emailResult = await sendInvitationEmail({
      to: email,
      inviterName: inviter.name,
      meetingTitle: meeting.title,
      permission: input.permission,
      url: inviteUrl,
      expiresAt: invitation.expiresAt,
    });
  }

  if (invitedUser) {
    await createNotification({
      userId: String(invitedUser._id),
      type: 'meeting_invitation',
      title: 'Meeting invitation',
      message: `${inviter.name} invited you to "${meeting.title}" as ${input.permission}.`,
      meetingId: String(meeting._id),
      data: { inviteUrl, permission: input.permission },
    }).catch((err) => logger.warn('Invitation notification failed', err));
  }

  return {
    invitation: publicInvitation(invitation),
    inviteUrl,
    emailSent: emailResult?.sent ?? false,
    emailStatus: emailResult?.status ?? 'not_requested',
    expiresAt: invitation.expiresAt,
  };
}

function targetedId(user: any) {
  return user?._id ? new Types.ObjectId(String(user._id)) : undefined;
}

export async function listInvitations(meetingId: string) {
  const invitations = await MeetingInvitation.find({ meetingId })
    .sort({ createdAt: -1 })
    .populate('invitedUser', 'name email avatar')
    .lean();
  return invitations.map((i) => ({
    ...publicInvitation(i),
    invitedUser: i.invitedUser,
  }));
}

export async function revokeInvitation(meetingId: string, invitationId: string) {
  const invitation = await MeetingInvitation.findOne({
    _id: invitationId,
    meetingId,
    status: { $in: ['pending', 'expired'] },
  });
  if (!invitation) throw notFound('Invitation not found or already accepted');
  invitation.status = 'revoked';
  await invitation.save();
  return publicInvitation(invitation);
}

export async function getInvitationPreview(token: string, user: { id: string; email: string; name: string }) {
  if (isSummaryShareToken(token)) throw notFound('This invitation link is invalid');
  const invitation = await MeetingInvitation.findOne({ tokenHash: hashToken(token) });
  if (!invitation) throw notFound('This invitation link is invalid');
  if (invitation.status === 'revoked') throw forbidden('This invitation has been revoked');
  if (invitation.expiresAt.getTime() < Date.now() || invitation.status === 'expired') {
    throw new (await import('../utils/httpError')).HttpError(
      410,
      'This invitation has expired',
      'INVITATION_EXPIRED',
    );
  }

  const meeting = await Meeting.findById(invitation.meetingId)
    .select('title description status startedAt ownerId')
    .lean();
  if (!meeting) throw notFound('The meeting no longer exists');

  const owner = await User.findById(meeting.ownerId).select('name email avatar').lean();
  const alreadyParticipant =
    String(meeting.ownerId) === user.id ||
    (await Meeting.countDocuments({ _id: meeting._id, 'participants.user': user.id })) > 0;

  const emailMatches = !invitation.email || invitation.email === user.email;
  const userMatches = !invitation.invitedUser || String(invitation.invitedUser) === user.id;
  const canAccept = emailMatches && userMatches;

  return {
    meeting: {
      id: String(meeting._id),
      title: meeting.title,
      description: meeting.description,
      status: meeting.status,
      startedAt: meeting.startedAt,
      host: owner,
    },
    permission: invitation.permission,
    expiresAt: invitation.expiresAt,
    alreadyParticipant,
    canAccept,
    emailRestricted: Boolean(invitation.email),
    reason: canAccept
      ? null
      : 'This invitation was issued to a different email address. Ask the host to invite you directly.',
  };
}

export async function acceptInvitation(token: string, user: { id: string; email: string; name: string }) {
  if (isSummaryShareToken(token)) throw notFound('This invitation link is invalid');
  const invitation = await MeetingInvitation.findOne({ tokenHash: hashToken(token) });
  if (!invitation) throw notFound('This invitation link is invalid');
  if (invitation.status === 'accepted') {
    const meeting = await Meeting.findById(invitation.meetingId).select('_id');
    if (!meeting) throw notFound('The meeting no longer exists');
    return { meetingId: String(meeting._id), alreadyAccepted: true };
  }
  if (invitation.status !== 'pending') throw forbidden('This invitation is no longer active');
  if (invitation.expiresAt.getTime() < Date.now()) {
    invitation.status = 'expired';
    await invitation.save();
    throw forbidden('This invitation has expired');
  }
  if (invitation.invitedUser && String(invitation.invitedUser) !== user.id) {
    throw forbidden('This invitation belongs to a different account');
  }
  if (invitation.email && invitation.email !== user.email) {
    throw forbidden(
      'This invitation was sent to a different email address. Sign in with that address or ask the host for a new link.',
    );
  }

  const meeting = await Meeting.findById(invitation.meetingId);
  if (!meeting) throw notFound('The meeting no longer exists');
  if (meeting.deletedAt) throw notFound('The meeting no longer exists');
  if (String(meeting.ownerId) === user.id) {
    return { meetingId: String(meeting._id), alreadyAccepted: true };
  }

  if (!meeting.participants.some((p) => String(p.user) === user.id)) {
    meeting.participants.push({
      user: new Types.ObjectId(user.id),
      role: invitation.permission,
      joinedAt: new Date(),
      invitedBy: invitation.createdBy,
    });
    await meeting.save();
  }

  invitation.status = 'accepted';
  invitation.acceptedAt = new Date();
  await invitation.save();

  await createNotification({
    userId: String(meeting.ownerId),
    type: 'meeting_shared',
    title: 'Invitation accepted',
    message: `${user.name} accepted your invitation to "${meeting.title}".`,
    meetingId: String(meeting._id),
  }).catch(() => undefined);

  emitToMeeting(String(meeting._id), 'participant:joined', {
    meetingId: String(meeting._id),
    participant: { id: user.id, name: user.name, role: invitation.permission },
  });

  return { meetingId: String(meeting._id), permission: invitation.permission, alreadyAccepted: false };
}

export async function listParticipants(meeting: any) {
  const owner = await User.findById(meeting.ownerId).select('name email avatar').lean();
  const users = await User.find({ _id: { $in: meeting.participants.map((p: any) => p.user) } })
    .select('name email avatar')
    .lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const participants = [
    {
      id: String(owner?._id || meeting.ownerId),
      name: owner?.name || 'Owner',
      email: owner?.email,
      avatar: owner?.avatar,
      role: 'owner' as const,
      joinedAt: meeting.createdAt,
    },
    ...meeting.participants.map((p: any) => {
      const user = userMap.get(String(p.user));
      return {
        id: String(p.user),
        name: user?.name || 'Participant',
        email: user?.email,
        avatar: user?.avatar,
        role: p.role,
        joinedAt: p.joinedAt,
      };
    }),
  ];

  return { participants, invitations: await listInvitations(String(meeting._id)) };
}

export async function removeParticipant(meeting: any, userId: string) {
  if (String(meeting.ownerId) === userId) throw forbidden('The owner cannot be removed');
  const before = meeting.participants.length;
  meeting.participants = meeting.participants.filter((p: any) => String(p.user) !== userId);
  if (meeting.participants.length === before) throw notFound('Participant not found');
  await meeting.save();
  await MeetingInvitation.updateMany(
    { meetingId: meeting._id, invitedUser: userId, status: 'pending' },
    { status: 'revoked' },
  );
  emitToMeeting(String(meeting._id), 'participant:left', {
    meetingId: String(meeting._id),
    userId,
  });
  return meeting;
}

export async function updateParticipantRole(meeting: any, userId: string, role: 'viewer' | 'editor') {
  const participant = meeting.participants.find((p: any) => String(p.user) === userId);
  if (!participant) throw notFound('Participant not found');
  participant.role = role;
  await meeting.save();
  return meeting;
}
