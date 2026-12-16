import mongoose, { Schema } from 'mongoose';

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'cancelled';

export interface IActionItem {
  _id: mongoose.Types.ObjectId;
  meetingId?: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  title: string;
  description?: string;
  assigneeName?: string;
  assigneeUserId?: mongoose.Types.ObjectId;
  deadline?: Date | null;
  deadlineText?: string;
  priority: TaskPriority;
  status: TaskStatus;
  dependencies: string[];
  context?: string;
  sourceSpeaker?: string;
  sourceTimestamp?: number;
  source: 'ai' | 'manual';
  confidence?: number | null;
  suggested?: boolean;
  dedupeKey?: string;
  completedAt?: Date;
  deletedAt?: Date | null;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const actionItemSchema = new Schema<IActionItem>(
  {
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    description: { type: String, trim: true, maxlength: 4000 },
    assigneeName: { type: String, trim: true, maxlength: 120 },
    assigneeUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    deadline: { type: Date, default: null },
    deadlineText: { type: String, maxlength: 200 },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'urgent'],
      default: 'medium',
    },
    status: {
      type: String,
      enum: ['todo', 'in_progress', 'done', 'cancelled'],
      default: 'todo',
      index: true,
    },
    dependencies: { type: [String], default: [] },
    context: { type: String, maxlength: 2000 },
    sourceSpeaker: { type: String, maxlength: 120 },
    sourceTimestamp: { type: Number },
    source: { type: String, enum: ['ai', 'manual'], default: 'manual' },
    confidence: { type: Number, default: null, min: 0, max: 1 },
    suggested: { type: Boolean, default: false },
    dedupeKey: { type: String },
    completedAt: { type: Date },
    deletedAt: { type: Date, default: null, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

actionItemSchema.index({ ownerId: 1, status: 1, deadline: 1 });
actionItemSchema.index({ ownerId: 1, updatedAt: -1 });
actionItemSchema.index(
  { meetingId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $exists: true, $type: 'string' } } },
);

/**
 * Soft-deleted action items must disappear from every normal query. Callers
 * that need to inspect trash (undo/restore, purge) opt in with
 * `.setOptions({ includeDeleted: true })`.
 */
function excludeDeleted(this: mongoose.Query<unknown, IActionItem>) {
  if (!this.getOptions().includeDeleted) this.where({ deletedAt: null });
}
actionItemSchema.pre('find', excludeDeleted);
actionItemSchema.pre('findOne', excludeDeleted);
actionItemSchema.pre('countDocuments', excludeDeleted);

export const ActionItem =
  (mongoose.models.ActionItem as mongoose.Model<IActionItem>) ||
  mongoose.model<IActionItem>('ActionItem', actionItemSchema);
