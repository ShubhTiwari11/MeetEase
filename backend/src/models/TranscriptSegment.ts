import mongoose, { Schema } from 'mongoose';

export type TranscriptSource = 'mic' | 'system' | 'browser-speech' | 'upload' | 'mock';

export interface ITranscriptSegment {
  _id: mongoose.Types.ObjectId;
  meetingId: mongoose.Types.ObjectId;
  speakerId: string;
  text: string;
  startTime: number;
  endTime: number;
  confidence: number | null;
  source: TranscriptSource;
  isFinal: boolean;
  segmentKey: string;
  sequence: number;
  editedAt?: Date;
  editedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const transcriptSchema = new Schema<ITranscriptSegment>(
  {
    meetingId: {
      type: Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    speakerId: { type: String, required: true, default: 'unknown' },
    text: { type: String, required: true, trim: true, maxlength: 20_000 },
    startTime: { type: Number, required: true, min: 0 },
    endTime: { type: Number, required: true, min: 0 },
    confidence: { type: Number, default: null, min: 0, max: 1 },
    source: {
      type: String,
      enum: ['mic', 'system', 'browser-speech', 'upload', 'mock'],
      default: 'mic',
    },
    isFinal: { type: Boolean, default: true },
    segmentKey: { type: String, required: true },
    sequence: { type: Number, required: true },
    editedAt: { type: Date },
    editedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

transcriptSchema.index({ meetingId: 1, segmentKey: 1 }, { unique: true });
transcriptSchema.index({ meetingId: 1, startTime: 1 });
transcriptSchema.index({ meetingId: 1, isFinal: 1, sequence: 1 });
transcriptSchema.index({ meetingId: 1, text: 'text' });

export const TranscriptSegment =
  (mongoose.models.TranscriptSegment as mongoose.Model<ITranscriptSegment>) ||
  mongoose.model<ITranscriptSegment>('TranscriptSegment', transcriptSchema);
