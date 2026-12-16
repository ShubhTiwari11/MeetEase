import { env } from '../../config/env';
import { STTHandlers, StreamingSTTSession, StreamingSTTProvider } from './types';

/**
 * Explicit development mock. It does NOT perform speech recognition and never
 * invents meeting content. It only emits a single, clearly-labelled system
 * notice explaining that mock mode is active. Segments are stored with
 * source = "mock" so they can never be mistaken for real transcription.
 */
class MockSession implements StreamingSTTSession {
  provider = 'mock';
  supportsDiarization = false;
  private totalBytes = 0;
  private emitted = false;
  private timer: NodeJS.Timeout | null = null;
  private handlers: STTHandlers;
  private source: string;

  constructor(handlers: STTHandlers, source: string) {
    this.handlers = handlers;
    this.source = source;
    this.timer = setTimeout(() => this.emitNotice(), 4000);
    this.timer.unref();
  }

  private emitNotice() {
    if (this.emitted) return;
    this.emitted = true;
    this.handlers.onFinal({
      text: '[Mock mode] Audio was received, but no speech recognition was performed. Enable local Whisper for real transcription.',
      speakerId: `${this.source}-mock`,
      startTime: 0,
      endTime: Math.max(1, this.totalBytes / 32000),
      confidence: null,
    });
  }

  sendAudio(buffer: Buffer) {
    this.totalBytes += buffer.length;
  }

  async finish(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.emitNotice();
  }

  close() {
    if (this.timer) clearTimeout(this.timer);
  }
}

export class MockProvider implements StreamingSTTProvider {
  id = 'mock';
  supportsDiarization = false;
  isConfigured = env.ALLOW_MOCK_TRANSCRIPTION;

  createSession(options: { source: string }, handlers: STTHandlers) {
    if (!env.ALLOW_MOCK_TRANSCRIPTION) {
      throw new Error('Mock transcription is disabled');
    }
    return new MockSession(handlers, options.source);
  }
}

export const mockProvider = new MockProvider();
