import mongoose, { Schema } from 'mongoose';

export interface IFolder {
  _id: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
  name: string;
  color: string;
  createdAt: Date;
  updatedAt: Date;
}

const folderSchema = new Schema<IFolder>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    color: { type: String, default: '#8B5CF6' },
  },
  { timestamps: true },
);

folderSchema.index({ ownerId: 1, name: 1 }, { unique: true });

export const Folder =
  (mongoose.models.Folder as mongoose.Model<IFolder>) ||
  mongoose.model<IFolder>('Folder', folderSchema);
