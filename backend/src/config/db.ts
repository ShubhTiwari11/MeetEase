import mongoose from 'mongoose';
import fs from 'node:fs';
import path from 'node:path';
import { env } from './env';
import { logger } from '../utils/logger';

let memoryServer: { stop: () => Promise<boolean>; getUri: () => string } | null = null;

/** Removes credentials before a connection target is shown in an error/log. */
export function sanitizeMongoUri(uri: string): string {
  try {
    const parsed = new URL(uri);
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
    }
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return uri.replace(/\/\/[^@/]*@/, '//').split(/[?#]/, 1)[0];
  }
}

/**
 * Connects to MongoDB.
 *
 * - Production / CI: set MONGODB_URI.
 * - Local development without a running mongod: a real MongoDB server binary is
 *   started through mongodb-memory-server with a persistent data directory, so
 *   data survives restarts. This is still genuine MongoDB, not a mock.
 */
export async function connectDatabase(
  uri?: string,
  options: { serverSelectionTimeoutMS?: number } = {},
): Promise<string> {
  const target = uri || env.MONGODB_URI;

  if (target) {
    try {
      await mongoose.connect(target, {
        serverSelectionTimeoutMS: options.serverSelectionTimeoutMS ?? 10_000,
        ...(uri ? {} : { dbName: env.MONGODB_DB_NAME }),
        ...(env.isProduction ? { maxPoolSize: 10 } : {}),
      });
    } catch (err) {
      if (env.isProduction) {
        throw new Error('Could not connect to configured MongoDB. Check MONGODB_URI, MONGODB_DB_NAME, and the database network access list.');
      }
      const safeTarget = sanitizeMongoUri(target);
      throw new Error(
        `Could not connect to configured MongoDB at ${safeTarget}. ` +
          `Make sure the MongoDB service is running and MONGODB_URI/MONGODB_DB_NAME in backend/.env are correct.` +
          (err instanceof Error ? ` (${err.name})` : ''),
      );
    }
    logger.info(`MongoDB connected (${mongoose.connection.name})`);
    return target;
  }

  if (env.isProduction) {
    throw new Error('MONGODB_URI is required in production');
  }

  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const dbPath = path.resolve(process.cwd(), '.data/mongo');
  const dbName = env.MONGODB_DB_NAME || 'meetease';
  fs.mkdirSync(dbPath, { recursive: true });

  const server = await MongoMemoryServer.create({
    instance: { dbPath, storageEngine: 'wiredTiger', dbName },
  });
  memoryServer = server;
  await mongoose.connect(server.getUri(), { dbName });
  logger.warn(
    `No MONGODB_URI set — using embedded MongoDB at ${dbPath} (real MongoDB binary, dev only).`,
  );
  return server.getUri();
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}

export function databaseReady(): boolean {
  return mongoose.connection.readyState === 1;
}

export function registerDatabaseEvents(): void {
  const connection = mongoose.connection;
  connection.on('error', (err) => logger.error('MongoDB connection error', env.isProduction ? undefined : err));
  connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  connection.on('reconnected', () => logger.info('MongoDB reconnected'));
}
