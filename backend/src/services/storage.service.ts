import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../config/env';
import { HttpError } from '../utils/httpError';
import { logger } from '../utils/logger';

/**
 * Storage abstraction. Local disk implementation; the interface is intentionally
 * narrow so an S3/GCS driver can be added without touching controllers.
 */
export interface StoredFile {
  storageKey: string;
  sizeBytes: number;
}

const baseDir = path.resolve(env.storageDir);

function ensureBase(): void {
  fs.mkdirSync(baseDir, { recursive: true });
}

const mimeExtensions: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'video/webm': 'webm',
  'video/mp4': 'mp4',
};

function extFromMime(mime: string, originalName?: string): string {
  const known = mimeExtensions[mime.split(';')[0]];
  if (known) return known;
  const ext = originalName ? path.extname(originalName).replace('.', '').toLowerCase() : '';
  return ext && /^[a-z0-9]{1,5}$/.test(ext) ? ext : 'webm';
}

/** Moves a multer temp upload into per-meeting storage. */
export async function persistUpload(
  tempPath: string,
  meetingId: string,
  mimeType: string,
  originalName?: string,
): Promise<StoredFile> {
  ensureBase();
  const ext = extFromMime(mimeType, originalName);
  const dir = path.join(baseDir, 'recordings', meetingId);
  await fsp.mkdir(dir, { recursive: true });
  const fileName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const absolute = path.join(dir, fileName);
  try {
    await fsp.rename(tempPath, absolute);
  } catch {
    await fsp.copyFile(tempPath, absolute);
    await fsp.unlink(tempPath).catch(() => undefined);
  }
  const stat = await fsp.stat(absolute);
  return { storageKey: path.posix.join('recordings', meetingId, fileName), sizeBytes: stat.size };
}

export function resolveStoragePath(storageKey: string): string {
  const absolute = path.resolve(baseDir, storageKey);
  if (!absolute.startsWith(baseDir + path.sep)) {
    throw new HttpError(400, 'Invalid storage key', 'INVALID_STORAGE_KEY');
  }
  return absolute;
}

export async function fileExists(storageKey: string): Promise<boolean> {
  try {
    await fsp.access(resolveStoragePath(storageKey));
    return true;
  } catch {
    return false;
  }
}

export async function deleteStorageFile(storageKey: string): Promise<void> {
  try {
    await fsp.unlink(resolveStoragePath(storageKey));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('Could not delete stored file', err);
    }
  }
}

export async function deleteMeetingFiles(meetingId: string): Promise<void> {
  const dir = path.join(baseDir, 'recordings', meetingId);
  try {
    await fsp.rm(dir, { recursive: true, force: true });
  } catch (err) {
    logger.warn(`Could not remove recording folder for meeting ${meetingId}`, err);
  }
}

export async function removeTempFile(tempPath: string): Promise<void> {
  await fsp.unlink(tempPath).catch(() => undefined);
}

export function storageInfo() {
  ensureBase();
  return {
    driver: env.STORAGE_DRIVER,
    ...(env.isProduction ? {} : { directory: baseDir }),
    retentionDays: env.AUDIO_RETENTION_DAYS,
    ephemeral: env.isRender,
  };
}
