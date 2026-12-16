import { describe, expect, it } from 'vitest';
import { connectDatabase, sanitizeMongoUri } from '../config/db';

describe('configured MongoDB connection', () => {
  it('hides credentials in connection targets', () => {
    expect(sanitizeMongoUri('mongodb://alice:s3cret@127.0.0.1:27017/meetease')).toBe(
      'mongodb://127.0.0.1:27017/meetease',
    );
    expect(sanitizeMongoUri('mongodb://127.0.0.1:27017/meetease')).toBe(
      'mongodb://127.0.0.1:27017/meetease',
    );
  });

  it('fails clearly when the configured MongoDB is unavailable (no silent fallback or secret leak)', async () => {
    let caught: unknown;
    try {
      await connectDatabase('mongodb://alice:s3cret@127.0.0.1:1/meetease', {
        serverSelectionTimeoutMS: 350,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toMatch(/Could not connect to configured MongoDB/);
    expect(message).toContain('mongodb://127.0.0.1:1/meetease');
    expect(message).toMatch(/MONGODB_URI/);
    expect(message).not.toContain('s3cret');
  });
});
