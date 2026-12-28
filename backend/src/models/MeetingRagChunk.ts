import mongoose, { Schema } from 'mongoose';

/**
 * Persisted transcript chunk + embedding for LangChain.js RAG.
 * Keeping vectors in MongoDB avoids adding a separate vector database while
 * still allowing deterministic re-indexing whenever the transcript changes.
 */
export interface IMeetingRagChunk {
  _id: mongoose.Types.ObjectId;
  meetingId: mongoose.Types.ObjectId;
  chunkIndex: number;
  segmentId: string;
  speaker: string;
  startTime: number;
  endTime: number;
  text: string;
  quote: string;
  embedding: number[];
  embeddingModel: string;
  dimensions: number;
  transcriptHash: string;
  createdAt: Date;
  updatedAt: Date;
}

const ragChunkSchema = new Schema<IMeetingRagChunk>(
  {
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
    chunkIndex: { type: Number, required: true, min: 0 },
    segmentId: { type: String, required: true },
    speaker: { type: String, required: true, default: 'Speaker' },
    startTime: { type: Number, required: true, min: 0 },
    endTime: { type: Number, required: true, min: 0 },
    text: { type: String, required: true, maxlength: 20_000 },
    quote: { type: String, required: true, maxlength: 20_000 },
    embedding: { type: [Number], required: true, default: [] },
    embeddingModel: { type: String, required: true },
    dimensions: { type: Number, required: true, min: 1 },
    transcriptHash: { type: String, required: true },
  },
  { timestamps: true },
);

ragChunkSchema.index({ meetingId: 1, transcriptHash: 1, embeddingModel: 1, chunkIndex: 1 });

export const MeetingRagChunk =
  (mongoose.models.MeetingRagChunk as mongoose.Model<IMeetingRagChunk>) ||
  mongoose.model<IMeetingRagChunk>('MeetingRagChunk', ragChunkSchema);
