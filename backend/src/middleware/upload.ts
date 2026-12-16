import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../config/env';
import { HttpError } from '../utils/httpError';

const tmpDir = path.join(env.storageDir, 'tmp');
fs.mkdirSync(tmpDir, { recursive: true });

const allowedMime = /^(audio|video)\//;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, tmpDir),
  filename: (_req, _file, cb) => cb(null, `${Date.now()}-${crypto.randomUUID()}.part`),
});

export const upload = multer({
  storage,
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!allowedMime.test(file.mimetype)) {
      return cb(new HttpError(400, 'Only audio or video recordings can be uploaded', 'INVALID_FILE'));
    }
    cb(null, true);
  },
});
