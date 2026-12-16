import mongoose, { Schema } from 'mongoose';

export interface IUserPreferences {
  theme: 'dark' | 'light' | 'system';
  emailNotifications: boolean;
  deadlineReminders: boolean;
  autoSummarize: boolean;
  autoTranscribe: boolean;
  language: string;
  timezone: string;
}

export interface IUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  avatar?: string;
  role: 'user' | 'admin';
  preferences: IUserPreferences;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: Date;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const preferencesSchema = new Schema<IUserPreferences>(
  {
    theme: { type: String, enum: ['dark', 'light', 'system'], default: 'system' },
    emailNotifications: { type: Boolean, default: false },
    deadlineReminders: { type: Boolean, default: true },
    autoSummarize: { type: Boolean, default: true },
    autoTranscribe: { type: Boolean, default: true },
    language: { type: String, default: 'en' },
    timezone: { type: String, default: 'UTC' },
  },
  { _id: false },
);

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: { type: String, required: true, select: false },
    avatar: { type: String },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    preferences: { type: preferencesSchema, default: () => ({}) },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
    lastLoginAt: { type: Date },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, any>) {
        delete ret.passwordHash;
        delete ret.passwordResetTokenHash;
        delete ret.passwordResetExpiresAt;
        delete ret.__v;
        return ret;
      },
    },
  },
);

export const User =
  (mongoose.models.User as mongoose.Model<IUser>) || mongoose.model<IUser>('User', userSchema);
