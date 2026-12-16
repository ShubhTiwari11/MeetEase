import { Request } from 'express';
import { HydratedDocument, Types } from 'mongoose';
import { IUser } from '../models/User';

export type MeetingRole = 'owner' | 'editor' | 'viewer';

export interface AuthUser {
  id: string;
  role: 'user' | 'admin';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  meeting?: HydratedDocument<any>;
  meetingRole?: MeetingRole;
  requestId?: string;
}

export interface ApiMeta {
  page?: number;
  limit?: number;
  total?: number;
  totalPages?: number;
  hasMore?: boolean;
  [key: string]: unknown;
}

export type ApiSuccess<T> = { success: true; data: T; meta?: ApiMeta };
export type ApiError = {
  success: false;
  error: { code: string; message: string; details?: unknown };
};

export type TokenPayload = {
  sub: string;
  type: 'access';
  role: 'user' | 'admin';
  sessionId: string;
};

export type RefreshPayload = {
  sub: string;
  type: 'refresh';
  sessionId: string;
  familyId: string;
  jti: string;
};

export type UserDocument = HydratedDocument<IUser>;
export type ObjectIdLike = Types.ObjectId | string;
