import mongoose, { Schema } from 'mongoose';

export interface IDiscussionPoint {
  topic: string;
  details: string;
  timestamp?: number;
}
export interface IDecision {
  text: string;
  timestamp?: number;
}
export interface IQuote {
  text: string;
  speaker?: string;
  timestamp?: number;
}

export interface IMeetingSummary {
  _id: mongoose.Types.ObjectId;
  meetingId: mongoose.Types.ObjectId;
  executiveSummary: string;
  overview: string;
  discussionPoints: IDiscussionPoint[];
  keyTakeaways: string[];
  decisions: IDecision[];
  problems: string[];
  unresolvedQuestions: string[];
  quotes: IQuote[];
  nextSteps: string[];
  followUpRecommendations: string[];
  topics: string[];
  speakers: string[];
  provider: string;
  model: string;
  status: 'processing' | 'ready' | 'failed';
  error?: string;
  chunkCount: number;
  sourceSegmentCount: number;
  generatedAt?: Date;
  editedAt?: Date;
  version: number;
  deletedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const discussionPointSchema = new Schema<IDiscussionPoint>(
  {
    topic: { type: String, required: true },
    details: { type: String, required: true },
    timestamp: { type: Number },
  },
  { _id: false },
);

const decisionSchema = new Schema<IDecision>(
  { text: { type: String, required: true }, timestamp: { type: Number } },
  { _id: false },
);

const quoteSchema = new Schema<IQuote>(
  {
    text: { type: String, required: true },
    speaker: { type: String },
    timestamp: { type: Number },
  },
  { _id: false },
);

const summarySchema = new Schema<IMeetingSummary>(
  {
    meetingId: {
      type: Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      unique: true,
      index: true,
    },
    executiveSummary: { type: String, default: '' },
    overview: { type: String, default: '' },
    discussionPoints: { type: [discussionPointSchema], default: [] },
    keyTakeaways: { type: [String], default: [] },
    decisions: { type: [decisionSchema], default: [] },
    problems: { type: [String], default: [] },
    unresolvedQuestions: { type: [String], default: [] },
    quotes: { type: [quoteSchema], default: [] },
    nextSteps: { type: [String], default: [] },
    followUpRecommendations: { type: [String], default: [] },
    topics: { type: [String], default: [] },
    speakers: { type: [String], default: [] },
    provider: { type: String, default: 'heuristic' },
    model: { type: String, default: 'local' },
    status: {
      type: String,
      enum: ['processing', 'ready', 'failed'],
      default: 'processing',
    },
    error: { type: String },
    chunkCount: { type: Number, default: 1 },
    sourceSegmentCount: { type: Number, default: 0 },
    generatedAt: { type: Date },
    editedAt: { type: Date },
    version: { type: Number, default: 1 },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true },
);

/**
 * A soft-deleted summary is hidden from reads but kept for the undo window.
 * Use `.setOptions({ includeDeleted: true })` for restore/purge paths.
 */
function excludeDeleted(this: mongoose.Query<unknown, IMeetingSummary>) {
  if (!this.getOptions().includeDeleted) this.where({ deletedAt: null });
}
summarySchema.pre('find', excludeDeleted);
summarySchema.pre('findOne', excludeDeleted);
summarySchema.pre('countDocuments', excludeDeleted);

export const MeetingSummary =
  (mongoose.models.MeetingSummary as mongoose.Model<IMeetingSummary>) ||
  mongoose.model<IMeetingSummary>('MeetingSummary', summarySchema);
