import mongoose, { Schema } from 'mongoose';

export interface IMeetingInvitation {
  _id: mongoose.Types.ObjectId;
  meetingId: mongoose.Types.ObjectId;
  invitedUser?: mongoose.Types.ObjectId;
  email?: string;
  permission: 'viewer' | 'editor';
  tokenHash: string;
  expiresAt: Date;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  createdBy: mongoose.Types.ObjectId;
  acceptedAt?: Date;
  lastSentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const invitationSchema = new Schema<IMeetingInvitation>(
  {
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
    invitedUser: { type: Schema.Types.ObjectId, ref: 'User' },
    email: { type: String, lowercase: true, trim: true },
    permission: { type: String, enum: ['viewer', 'editor'], required: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    expiresAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'revoked', 'expired'],
      default: 'pending',
      index: true,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    acceptedAt: { type: Date },
    lastSentAt: { type: Date },
  },
  { timestamps: true },
);

invitationSchema.index({ meetingId: 1, status: 1 });
invitationSchema.index({ email: 1, status: 1 });

export const MeetingInvitation =
  (mongoose.models.MeetingInvitation as mongoose.Model<IMeetingInvitation>) ||
  mongoose.model<IMeetingInvitation>('MeetingInvitation', invitationSchema);
