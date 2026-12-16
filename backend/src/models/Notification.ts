import mongoose, { Schema } from 'mongoose';

export type NotificationType =
  | 'meeting_invitation'
  | 'meeting_shared'
  | 'task_assigned'
  | 'deadline_reminder'
  | 'task_completed'
  | 'ai_processing_complete'
  | 'invitation_expiring'
  | 'summary_shared'
  | 'system';

export interface INotification {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  meetingId?: mongoose.Types.ObjectId;
  taskId?: mongoose.Types.ObjectId;
  data?: Record<string, unknown>;
  readAt?: Date | null;
  emailSentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: {
      type: String,
      enum: [
        'meeting_invitation',
        'meeting_shared',
        'task_assigned',
        'deadline_reminder',
        'task_completed',
        'ai_processing_complete',
        'invitation_expiring',
        'summary_shared',
        'system',
      ],
      required: true,
    },
    title: { type: String, required: true, maxlength: 200 },
    message: { type: String, required: true, maxlength: 1000 },
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting' },
    taskId: { type: Schema.Types.ObjectId, ref: 'ActionItem' },
    data: { type: Schema.Types.Mixed },
    readAt: { type: Date, default: null },
    emailSentAt: { type: Date },
  },
  { timestamps: true },
);

notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });

export const Notification =
  (mongoose.models.Notification as mongoose.Model<INotification>) ||
  mongoose.model<INotification>('Notification', notificationSchema);
