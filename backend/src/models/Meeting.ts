import mongoose, { Schema } from 'mongoose';

export type MeetingStatus =
  | 'scheduled'
  | 'recording'
  | 'processing'
  | 'completed'
  | 'archived';

export interface IMeetingParticipant {
  user: mongoose.Types.ObjectId;
  role: 'editor' | 'viewer';
  joinedAt: Date;
  invitedBy?: mongoose.Types.ObjectId;
}

export interface IMeetingRecording {
  status: 'none' | 'recording' | 'uploaded' | 'processing' | 'failed';
  storageKey?: string;
  mimeType?: string;
  sizeBytes?: number;
  durationMs?: number;
  channels: string[];
  uploadedAt?: Date;
  error?: string;
}

export interface IMeeting {
  _id: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  title: string;
  description?: string;
  status: MeetingStatus;
  visibility: 'private' | 'workspace';
  startedAt?: Date;
  endedAt?: Date;
  durationMs: number;
  participants: IMeetingParticipant[];
  tags: string[];
  folderId?: mongoose.Types.ObjectId;
  isFavourite: boolean;
  deletedAt?: Date;
  recording: IMeetingRecording;
  ai: {
    summaryStatus: 'none' | 'processing' | 'ready' | 'failed';
    summaryError?: string;
    summaryGeneratedAt?: Date;
    insightsGeneratedAt?: Date;
    titleGenerated: boolean;
  };
  stats: {
    segmentCount: number;
    speakerCount: number;
    wordCount: number;
  };
  lastActivityAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const participantSchema = new Schema<IMeetingParticipant>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['editor', 'viewer'], required: true },
    joinedAt: { type: Date, default: Date.now },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false },
);

const recordingSchema = new Schema<IMeetingRecording>(
  {
    status: {
      type: String,
      enum: ['none', 'recording', 'uploaded', 'processing', 'failed'],
      default: 'none',
    },
    storageKey: { type: String },
    mimeType: { type: String },
    sizeBytes: { type: Number },
    durationMs: { type: Number },
    channels: { type: [String], default: [] },
    uploadedAt: { type: Date },
    error: { type: String },
  },
  { _id: false },
);

const aiSchema = new Schema(
  {
    summaryStatus: {
      type: String,
      enum: ['none', 'processing', 'ready', 'failed'],
      default: 'none',
    },
    summaryError: { type: String },
    summaryGeneratedAt: { type: Date },
    insightsGeneratedAt: { type: Date },
    titleGenerated: { type: Boolean, default: false },
  },
  { _id: false },
);

const statsSchema = new Schema(
  {
    segmentCount: { type: Number, default: 0 },
    speakerCount: { type: Number, default: 0 },
    wordCount: { type: Number, default: 0 },
  },
  { _id: false },
);

const meetingSchema = new Schema<IMeeting>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 4000 },
    status: {
      type: String,
      enum: ['scheduled', 'recording', 'processing', 'completed', 'archived'],
      default: 'scheduled',
      index: true,
    },
    visibility: { type: String, enum: ['private', 'workspace'], default: 'private' },
    startedAt: { type: Date },
    endedAt: { type: Date },
    durationMs: { type: Number, default: 0 },
    participants: { type: [participantSchema], default: [] },
    tags: { type: [String], default: [], index: true },
    folderId: { type: Schema.Types.ObjectId, ref: 'Folder' },
    isFavourite: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null, index: true },
    recording: { type: recordingSchema, default: () => ({ status: 'none', channels: [] }) },
    ai: { type: aiSchema, default: () => ({ summaryStatus: 'none', titleGenerated: false }) },
    stats: {
      type: statsSchema,
      default: () => ({ segmentCount: 0, speakerCount: 0, wordCount: 0 }),
    },
    lastActivityAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

meetingSchema.index({ ownerId: 1, deletedAt: 1, updatedAt: -1 });
meetingSchema.index({ 'participants.user': 1, status: 1, updatedAt: -1 });
meetingSchema.index({ title: 'text', description: 'text', tags: 'text' });
meetingSchema.index({ status: 1, startedAt: -1 });

export const Meeting =
  (mongoose.models.Meeting as mongoose.Model<IMeeting>) ||
  mongoose.model<IMeeting>('Meeting', meetingSchema);
