import mongoose, { Schema } from 'mongoose';

export interface ISpeaker {
  _id: mongoose.Types.ObjectId;
  meetingId: mongoose.Types.ObjectId;
  speakerId: string;
  displayName: string;
  color: string;
  isUnknown: boolean;
  totalSpeakingMs: number;
  segmentCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const speakerSchema = new Schema<ISpeaker>(
  {
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
    speakerId: { type: String, required: true },
    displayName: { type: String, required: true, maxlength: 80 },
    color: {
      type: String,
      default: '#8B5CF6',
    },
    isUnknown: { type: Boolean, default: false },
    totalSpeakingMs: { type: Number, default: 0 },
    segmentCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);

speakerSchema.index({ meetingId: 1, speakerId: 1 }, { unique: true });

export const SPEAKER_COLORS = [
  '#8B5CF6',
  '#38BDF8',
  '#22C55E',
  '#F59E0B',
  '#F472B6',
  '#A78BFA',
  '#2DD4BF',
  '#FB7185',
];

export const Speaker =
  (mongoose.models.Speaker as mongoose.Model<ISpeaker>) ||
  mongoose.model<ISpeaker>('Speaker', speakerSchema);
