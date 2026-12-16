import crypto from 'node:crypto';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import {
  STTConfigurationError,
  STTHandlers,
  STTSegment,
  StreamingSTTProvider,
  StreamingSTTSession,
} from './types';
import { pcm16ToWav, wavDurationMs } from './wav';

interface OpenAISegment {
  start?: number;
  end?: number;
  text?: string;
}

interface OpenAIResponse {
  text?: string;
  language?: string;
  segments?: OpenAISegment[];
}

/** Common Whisper silence/music artifacts that must never become transcript. */
const HALLUCINATIONS = new Set([
  'you',
  'thank you',
  'thanks',
  'thanks for watching',
  'thank you for watching',
  'bye',
  'okay',
  'ok',
  'so',
  'hmm',
  'uh',
  'um',
  'the end',
  'subtitles by',
  'please subscribe',
]);

function isHallucination(text: string): boolean {
  if (/^\[[^\]]+\]$/.test(text)) return true;
  if (/^\((?:music|silence|inaudible|blank audio)\)$/i.test(text)) return true;
  const normalized = text.toLowerCase().replace(/[^a-z0-9' ]/g, '').trim();
  if (!normalized) return true;
  if (HALLUCINATIONS.has(normalized)) return true;
  if (normalized.length <= 3 && !/[.!?]/.test(text)) return true;
  return false;
}

function cleanText(text: unknown): string {
  if (typeof text !== 'string') return '';
  const value = text.replace(/\s+/g, ' ').trim();
  if (!value || isHallucination(value)) return '';
  return value;
}

function buildMultipart(
  fields: Record<string, string>,
  file: { field: string; filename: string; contentType: string; data: Buffer },
): { body: Buffer; boundary: string } {
  const boundary = `----meetease${crypto.randomBytes(12).toString('hex')}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    ),
  );
  parts.push(file.data);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), boundary };
}

async function transcribeChunk(
  pcm: Buffer,
  sampleRate: number,
  options: { model: string; language?: string; prompt?: string; signal: AbortSignal },
): Promise<OpenAIResponse> {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) throw new STTConfigurationError('OPENAI_API_KEY is not configured.');

  // The browser sends 16 kHz mono PCM, so the server can build a WAV without
  // bundling ffmpeg or any native audio dependency.
  const wav = pcm16ToWav(pcm, sampleRate, 1);
  const isWhisper = options.model.startsWith('whisper');
  const fields: Record<string, string> = {
    model: options.model,
    response_format: isWhisper ? 'verbose_json' : 'json',
    temperature: '0',
  };
  if (isWhisper) fields['timestamp_granularities[]'] = 'segment';
  // Language is intentionally optional: auto-detection handles Hindi, English
  // and mixed-language meetings better than a fixed hint.
  if (options.language) fields.language = options.language;
  // Optional glossary supplied through STT_PROMPT. Whisper uses this only as a
  // spelling/style hint; it never becomes transcript text.
  if (options.prompt) fields.prompt = options.prompt.slice(0, 600);

  const { body, boundary } = buildMultipart(fields, {
    field: 'file',
    filename: 'audio.wav',
    contentType: 'audio/wav',
    data: wav,
  });

  const base = env.OPENAI_BASE_URL.replace(/\/+$/, '');
  const response = await fetch(`${base}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(body.length),
    },
    body,
    signal: options.signal,
  });

  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    let detail = raw.slice(0, 400);
    try {
      const parsed = JSON.parse(raw);
      detail = parsed?.error?.message || detail;
    } catch {
      // keep the raw text
    }
    if (response.status === 401 || response.status === 403) {
      throw new STTConfigurationError(
        'OpenAI transcription rejected the configured OPENAI_API_KEY. Check the key in backend/.env.',
      );
    }
    if (response.status === 429) {
      throw new Error('OpenAI transcription is rate limited (429). Retrying in a moment.');
    }
    if (response.status === 413) {
      throw new Error('OpenAI transcription rejected the audio chunk as too large.');
    }
    throw new Error(`OpenAI transcription failed (${response.status}): ${detail || 'no detail'}`);
  }

  return (await response.json()) as OpenAIResponse;
}

export class OpenAISession implements StreamingSTTSession {
  provider = 'openai';
  supportsDiarization = false;

  private handlers: STTHandlers;
  private source: string;
  private sampleRate: number;
  private language?: string;
  private model: string;
  private closed = false;
  private finished = false;
  private queue: Promise<void> = Promise.resolve();
  private buffers: Buffer[] = [];
  private bufferedBytes = 0;
  private processedMs = 0;
  private inFlight: AbortController | null = null;
  private chunkMs: number;
  private readonly minChunkMs = 2000;
  private readonly maxBufferedMs: number;

  constructor(
    handlers: STTHandlers,
    options: { source: string; language?: string; sampleRate?: number },
  ) {
    this.handlers = handlers;
    this.source = options.source;
    this.sampleRate = options.sampleRate && options.sampleRate > 0 ? options.sampleRate : 16000;
    this.model = env.OPENAI_TRANSCRIPTION_MODEL || 'whisper-1';
    this.language = env.OPENAI_STT_LANGUAGE || options.language || undefined;
    this.chunkMs = Math.max(this.minChunkMs, env.OPENAI_STT_CHUNK_SECONDS * 1000);
    this.maxBufferedMs = Math.max(30_000, env.OPENAI_STT_MAX_BUFFER_SECONDS * 1000);
  }

  sendAudio(buffer: Buffer): void {
    if (this.closed || this.finished) return;
    if (!buffer.length) return;
    this.buffers.push(Buffer.from(buffer));
    this.bufferedBytes += buffer.length;

    const bufferedMs = wavDurationMs(this.bufferedBytes, this.sampleRate, 1);
    if (bufferedMs >= this.maxBufferedMs) {
      this.trimToLastMs(Math.floor(this.maxBufferedMs * 0.5));
      this.handlers.onError(
        new Error('Transcription buffer filled up; the oldest unprocessed audio was dropped.'),
      );
    }

    if (bufferedMs >= this.chunkMs) void this.enqueue(false);
  }

  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    await this.enqueue(true);
    await this.queue.catch(() => undefined);
    this.cleanup();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.finished = true;
    this.inFlight?.abort();
    this.buffers = [];
    this.bufferedBytes = 0;
  }

  private trimToLastMs(keepMs: number): void {
    const keepBytes = Math.max(0, Math.floor((keepMs / 1000) * this.sampleRate * 2));
    if (this.bufferedBytes <= keepBytes) return;
    let remaining = this.bufferedBytes - keepBytes;
    while (remaining > 0 && this.buffers.length) {
      const first = this.buffers[0];
      if (first.length <= remaining) {
        this.buffers.shift();
        this.bufferedBytes -= first.length;
        remaining -= first.length;
      } else {
        this.buffers[0] = first.subarray(remaining);
        this.bufferedBytes -= remaining;
        remaining = 0;
      }
    }
  }

  private enqueue(flush: boolean): Promise<void> {
    this.queue = this.queue
      .then(() => this.processBuffered(flush))
      .catch((err) => {
        const error = err instanceof Error ? err : new Error('OpenAI transcription failed');
        logger.warn('openai transcription chunk failed', { error: error.message, source: this.source });
        if (!this.closed) this.handlers.onError(error);
      });
    return this.queue;
  }

  private takeBuffered(flush: boolean): { pcm: Buffer; durationMs: number } | null {
    const bufferedMs = wavDurationMs(this.bufferedBytes, this.sampleRate, 1);
    const minMs = flush ? 500 : this.minChunkMs;
    if (bufferedMs < minMs) return null;
    if (!flush && bufferedMs < this.chunkMs) return null;

    // Send at most one chunk's worth per request so timestamps stay accurate
    // and requests stay small. On flush, send whatever remains.
    const takeMs = flush ? bufferedMs : this.chunkMs;
    const takeBytes = Math.min(
      this.bufferedBytes,
      Math.round((takeMs / 1000) * this.sampleRate * 2),
    );
    const pcm = Buffer.concat(this.buffers, this.bufferedBytes).subarray(0, takeBytes);
    // Keep any remainder buffered (concat returns a copy, so this is safe).
    let consumed = takeBytes;
    const remainingBuffers: Buffer[] = [];
    for (const buffer of this.buffers) {
      if (consumed <= 0) {
        remainingBuffers.push(buffer);
      } else if (buffer.length <= consumed) {
        consumed -= buffer.length;
      } else {
        remainingBuffers.push(buffer.subarray(consumed));
        consumed = 0;
      }
    }
    this.buffers = remainingBuffers;
    this.bufferedBytes = Math.max(0, this.bufferedBytes - takeBytes);
    return { pcm: Buffer.from(pcm), durationMs: wavDurationMs(takeBytes, this.sampleRate, 1) };
  }

  private async processBuffered(flush: boolean): Promise<void> {
    if (this.closed) return;

    while (!this.closed) {
      const chunk = this.takeBuffered(flush);
      if (!chunk) return;

      const controller = new AbortController();
      this.inFlight = controller;
      const timeout = setTimeout(() => controller.abort(), env.OPENAI_TIMEOUT_MS);
      try {
        const result = await transcribeChunk(chunk.pcm, this.sampleRate, {
          model: this.model,
          language: this.language,
          prompt: env.STT_PROMPT,
          signal: controller.signal,
        });
        if (this.closed) return;
        this.emitSegments(result, chunk.durationMs);
      } finally {
        clearTimeout(timeout);
        this.inFlight = null;
      }

      this.processedMs += chunk.durationMs;
      const remainingMs = wavDurationMs(this.bufferedBytes, this.sampleRate, 1);
      if (!flush && remainingMs < this.chunkMs) return;
      if (flush && remainingMs < 500) return;
      flush = false;
    }
  }

  private emitSegments(result: OpenAIResponse, chunkDurationMs: number): void {
    const speakerId = this.source === 'system' ? 'system' : 'mic';
    const segments = Array.isArray(result.segments) ? result.segments : [];

    if (segments.length) {
      for (const segment of segments) {
        const text = cleanText(segment?.text);
        if (!text) continue;
        const startMs = Math.max(0, Math.min(chunkDurationMs, Number(segment?.start) * 1000 || 0));
        const endMs = Math.max(
          startMs + 200,
          Math.min(chunkDurationMs, Number(segment?.end) * 1000 || chunkDurationMs),
        );
        this.handlers.onFinal({
          text,
          speakerId,
          startTime: (this.processedMs + startMs) / 1000,
          endTime: (this.processedMs + endMs) / 1000,
          confidence: null,
        } satisfies STTSegment);
      }
      return;
    }

    const text = cleanText(result.text);
    if (!text) return;
    // Plain-text transcription models have no segment timestamps. Emit one
    // segment spanning the chunk rather than inventing finer timings.
    this.handlers.onFinal({
      text,
      speakerId,
      startTime: this.processedMs / 1000,
      endTime: (this.processedMs + chunkDurationMs) / 1000,
      confidence: null,
    } satisfies STTSegment);
  }

  private cleanup(): void {
    this.buffers = [];
    this.bufferedBytes = 0;
    this.handlers.onClosed?.();
  }
}

export class OpenAIProvider implements StreamingSTTProvider {
  id = 'openai';
  supportsDiarization = false;

  get isConfigured(): boolean {
    return env.openaiSttConfigured;
  }

  createSession(
    options: { source: string; language?: string; sampleRate?: number },
    handlers: STTHandlers,
  ): StreamingSTTSession {
    if (!this.isConfigured) {
      throw new STTConfigurationError(
        'OpenAI transcription is not configured. Set OPENAI_API_KEY in backend/.env.',
      );
    }
    return new OpenAISession(handlers, options);
  }
}

export const openaiProvider = new OpenAIProvider();
