import { NextFunction, Response } from 'express';
import { AuthenticatedRequest, MeetingRole } from '../types';
import { forbidden, notFound } from '../utils/httpError';
import { Meeting } from '../models/Meeting';

const hierarchy: Record<MeetingRole, number> = { viewer: 1, editor: 2, owner: 3 };

export function roleAtLeast(role: MeetingRole, required: MeetingRole): boolean {
  return hierarchy[role] >= hierarchy[required];
}

/**
 * Loads :id meeting and resolves the caller's role. Handles soft-deleted
 * meetings (owners only) through ?includeDeleted=true on relevant routes.
 */
export async function loadMeeting(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw forbidden();
    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) throw notFound('Meeting not found');

    let role: MeetingRole | null = null;
    if (String(meeting.ownerId) === req.user.id) role = 'owner';
    else {
      const participant = meeting.participants.find((p) => String(p.user) === req.user!.id);
      if (participant) role = participant.role;
    }

    if (!role) throw notFound('Meeting not found');
    if (meeting.deletedAt && role !== 'owner' && req.query.includeDeleted !== 'true') {
      throw notFound('Meeting not found');
    }

    req.meeting = meeting;
    req.meetingRole = role;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireMeetingRole(required: MeetingRole) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    if (!req.meetingRole || !roleAtLeast(req.meetingRole, required)) {
      return next(
        forbidden(
          required === 'owner'
            ? 'Only the meeting owner can perform this action'
            : 'You have view-only access to this meeting',
        ),
      );
    }
    next();
  };
}
