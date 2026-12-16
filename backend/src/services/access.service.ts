import { Meeting } from '../models/Meeting';
import { MeetingRole } from '../types';

export async function resolveMeetingAccess(
  meetingId: string,
  userId: string,
  options: { includeDeleted?: boolean } = {},
): Promise<{ meeting: any; role: MeetingRole } | null> {
  if (!/^[a-f\d]{24}$/i.test(meetingId)) return null;
  const meeting = await Meeting.findById(meetingId);
  if (!meeting) return null;

  let role: MeetingRole | null = null;
  if (String(meeting.ownerId) === userId) role = 'owner';
  else {
    const participant = meeting.participants.find((p) => String(p.user) === userId);
    if (participant) role = participant.role;
  }
  if (!role) return null;
  if (meeting.deletedAt && !options.includeDeleted && role !== 'owner') return null;
  return { meeting, role };
}

export async function accessibleMeetingIds(userId: string): Promise<string[]> {
  const meetings = await Meeting.find({
    $or: [{ ownerId: userId }, { 'participants.user': userId }],
    deletedAt: null,
  })
    .select('_id')
    .limit(1000)
    .lean();
  return meetings.map((m) => String(m._id));
}
