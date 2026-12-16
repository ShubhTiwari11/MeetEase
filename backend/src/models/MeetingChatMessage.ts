import mongoose, { Schema } from 'mongoose';

export interface IChatCitation {
  segmentId?: string;
  timestamp?: number;
  speaker?: string;
  quote?: string;
  meetingId?: string;
  meetingTitle?: string;
}

export interface IMeetingChatMessage {
  _id: mongoose.Types.ObjectId;
  meetingId?: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  scope: 'meeting' | 'cross-meeting';
  role: 'user' | 'assistant';
  content: string;
  citations: IChatCitation[];
  provider?: string;
  model?: string;
  createdAt: Date;
  updatedAt: Date;
}

const citationSchema = new Schema<IChatCitation>(
  {
    segmentId: { type: String },
    timestamp: { type: Number },
    speaker: { type: String },
    quote: { type: String },
    meetingId: { type: String },
    meetingTitle: { type: String },
  },
  { _id: false },
);

const chatSchema = new Schema<IMeetingChatMessage>(
  {
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    scope: { type: String, enum: ['meeting', 'cross-meeting'], default: 'meeting' },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 20_000 },
    citations: { type: [citationSchema], default: [] },
    provider: { type: String },
    model: { type: String },
  },
  { timestamps: true },
);

chatSchema.index({ meetingId: 1, userId: 1, createdAt: 1 });

export const MeetingChatMessage =
  (mongoose.models.MeetingChatMessage as mongoose.Model<IMeetingChatMessage>) ||
  mongoose.model<IMeetingChatMessage>('MeetingChatMessage', chatSchema);
