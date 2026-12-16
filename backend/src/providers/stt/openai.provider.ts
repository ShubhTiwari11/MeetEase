import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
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
import { hasAudibleSignal } from './whisper.provider';

interface ApiSegment {
  start?: number;
  end?: number;
  text?: string;
}

interface TranscriptionResponse {
  text?: string;
  language?: string;
  segments?: ApiSegment[];
}

type CloudProvider = 'openai' | 'groq';
const groqEndpoint = 'https://api.groq.com/openai/v1';
let groqRetryAt = 0;

class RateLimitError extends Error {
  constructor(provider: string, readonly retryMs: number) {
    super(`${provider} transcription is rate limited. Some audio may be missing from the transcript.`);
  }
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
  const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, '').trim();
  if (!normalized) return true;
  if (HALLUCINATIONS.has(normalized)) return true;
  if (/^[a-z0-9']{1,3}$/.test(normalized) && !/[.!?]/.test(text)) return true;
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
  options: { provider: CloudProvider; model: string; language?: string; signal: AbortSignal },
): Promise<TranscriptionResponse> {
  const groq = options.provider === 'groq';
  const label = groq ? 'Groq' : 'OpenAI';
  const keyName = groq ? 'GROQ_API_KEY' : 'OPENAI_API_KEY';
  const apiKey = groq ? env.GROQ_API_KEY : env.OPENAI_API_KEY;
  if (!apiKey) throw new STTConfigurationError(`${keyName} is not configured.`);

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
  if (env.STT_PROMPT) fields.prompt = env.STT_PROMPT.slice(0, groq ? 300 : 600);

  const { body, boundary } = buildMultipart(fields, {
    field: 'file',
    filename: 'audio.wav',
    contentType: 'audio/wav',
    data: wav,
  });

  const base = groq ? groqEndpoint : env.OPENAI_BASE_URL.replace(/\/+$/, '');
  const response = await fetch(`${base}/audio/transcriptions`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(body.length),
    },
    body,
    signal: options.signal,
  });

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 403) {
      throw new STTConfigurationError(
        `${label} transcription rejected the configured ${keyName}. Check the server environment.`,
      );
    }
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      const seconds = retryAfter && /^\d+(?:\.\d+)?$/.test(retryAfter) ? Number(retryAfter) : NaN;
      const date = retryAfter ? Date.parse(retryAfter) : NaN;
      const retryMs = Number.isFinite(seconds) ? seconds * 1000
        : Number.isFinite(date) ? date - Date.now() : groq ? 6000 : 1000;
      const waitMs = Math.max(250, retryMs);
      if (groq) groqRetryAt = Math.max(groqRetryAt, Date.now() + waitMs);
      throw new RateLimitError(label, waitMs);
    }
    if (response.status === 413) {
      throw new Error(`${label} transcription rejected the audio chunk as too large.`);
    }
    throw new Error(`${label} transcription failed (HTTP ${response.status}).`);
  }

  const result = (await response.json()) as TranscriptionResponse | null;
  if (!result || (typeof result.text !== 'string' && !Array.isArray(result.segments))) {
    throw new Error(`${label} returned an invalid transcription response.`);
  }
  return result;
}

export class OpenAISession implements StreamingSTTSession {
  supportsDiarization = false;

  private handlers: STTHandlers;
  private source: string;
  private sampleRate: number;
  private language?: string;
  private model: string;
  private closed = false;
  private finished = false;
  private drain: Promise<void> | null = null;
  private finishPromise: Promise<void> | null = null;
  private buffers: Buffer[] = [];
  private bufferedBytes = 0;
  private processedMs = 0;
  private inFlight: AbortController | null = null;
  private chunkMs: number;
  private readonly minChunkMs = 2000;
  private readonly maxBufferedMs: number;
  private readonly timeoutMs: number;
  private readonly label: string;
  private reportedError: string | undefined;

  constructor(
    handlers: STTHandlers,
    options: { source: string; language?: string; sampleRate?: number },
    readonly provider: CloudProvider = 'openai',
  ) {
    this.handlers = handlers;
    this.source = options.source;
    this.sampleRate = options.sampleRate && options.sampleRate > 0 ? options.sampleRate : 16000;
    const groq = provider === 'groq';
    this.label = groq ? 'Groq' : 'OpenAI';
    this.model = groq ? env.GROQ_TRANSCRIPTION_MODEL : env.OPENAI_TRANSCRIPTION_MODEL;
    this.language = (groq ? env.GROQ_STT_LANGUAGE : env.OPENAI_STT_LANGUAGE) || options.language;
    this.chunkMs = Math.max(this.minChunkMs, (groq ? env.GROQ_STT_CHUNK_SECONDS : env.OPENAI_STT_CHUNK_SECONDS) * 1000);
    this.maxBufferedMs = groq ? this.chunkMs * 2 : Math.max(30_000, env.OPENAI_STT_MAX_BUFFER_SECONDS * 1000);
    this.timeoutMs = groq ? env.GROQ_TIMEOUT_MS : env.OPENAI_TIMEOUT_MS;
  }

  sendAudio(buffer: Buffer): void {
    if (this.closed || this.finished) return;
    if (!buffer.length || buffer.length % 2 !== 0) return;
    this.buffers.push(Buffer.from(buffer));
    this.bufferedBytes += buffer.length;

    const bufferedMs = wavDurationMs(this.bufferedBytes, this.sampleRate, 1);
    if (bufferedMs > this.maxBufferedMs) {
      const keepMs = this.maxBufferedMs / 2;
      this.takeBytes(this.bufferedBytes - 2 * Math.floor(keepMs * this.sampleRate / 1000));
      this.reportError(
        new Error('Transcription buffer filled up; the oldest unprocessed audio was dropped.'),
      );
    }

    if (bufferedMs >= this.chunkMs) void this.startDrain();
  }

  finish(): Promise<void> {
    if (this.finishPromise) return this.finishPromise;
    if (this.closed) return Promise.resolve();
    this.finished = true;
    const deadline = this.provider === 'groq' ? setTimeout(() => {
      this.reportError(new Error('Groq took too long to finish. Remaining audio was not transcribed.'));
      this.close();
    }, 20_000) : undefined;
    this.finishPromise = Promise.resolve(this.drain).then(() => this.startDrain()).finally(() => {
      clearTimeout(deadline);
      this.buffers = [];
      this.bufferedBytes = 0;
      this.handlers.onClosed?.();
    });
    return this.finishPromise;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.finished = true;
    this.inFlight?.abort();
    this.buffers = [];
    this.bufferedBytes = 0;
  }

  private takeBytes(bytes: number, output?: Buffer): void {
    let remaining = bytes;
    while (remaining > 0 && this.buffers.length) {
      const first = this.buffers[0];
      const consumed = Math.min(first.length, remaining);
      if (output) first.copy(output, bytes - remaining, 0, consumed);
      if (first.length === consumed) this.buffers.shift();
      else this.buffers[0] = first.subarray(consumed);
      remaining -= consumed;
    }
    this.bufferedBytes -= bytes;
    this.processedMs += (bytes / (this.sampleRate * 2)) * 1000;
  }

  private startDrain(): Promise<void> {
    this.drain ??= Promise.resolve()
      .then(() => this.processBuffered())
      .finally(() => { this.drain = null; });
    return this.drain;
  }

  private reportError(error: Error): void {
    if (this.closed || this.reportedError === error.message) return;
    this.reportedError = error.message;
    logger.warn(`${this.label} transcription: ${error.message}`);
    this.handlers.onError(error);
  }

  private async processBuffered(): Promise<void> {
    const maxBytes = 2 * Math.floor(this.chunkMs * this.sampleRate / 1000);
    while (!this.closed && this.bufferedBytes >= (this.finished ? this.sampleRate : maxBytes)) {
      const bytes = Math.min(this.bufferedBytes, maxBytes);
      const offsetMs = this.processedMs;
      const pcm = Buffer.allocUnsafe(bytes);
      this.takeBytes(bytes, pcm);
      const groq = this.provider === 'groq';
      if (groq && !hasAudibleSignal(pcm, this.sampleRate)) continue;

      const controller = new AbortController();
      this.inFlight = controller;
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
      const request = () => transcribeChunk(pcm, this.sampleRate, {
        provider: this.provider, model: this.model, language: this.language, signal: controller.signal,
      });
      try {
        if (groq && groqRetryAt > Date.now()) throw new RateLimitError(this.label, groqRetryAt - Date.now());
        const result = await request().catch(async (error: unknown) => {
          // Retry a short transient rate limit once, within the chunk timeout.
          if (!(error instanceof RateLimitError) || error.retryMs > 3000) throw error;
          await delay(error.retryMs, undefined, { signal: controller.signal });
          if (groq && groqRetryAt > Date.now()) throw error;
          return request();
        });
        if (this.closed) return;
        this.emitSegments(result, wavDurationMs(bytes, this.sampleRate, 1), offsetMs);
        if (this.reportedError) {
          this.reportedError = undefined;
          this.handlers.onRecovered?.();
        }
      } catch (error) {
        this.reportError(controller.signal.aborted
          ? new Error(`${this.label} transcription timed out. An audio chunk was not transcribed.`)
          : error instanceof RateLimitError || error instanceof STTConfigurationError
            ? error
            : new Error(`${this.label} could not transcribe an audio chunk. Recording can continue.`));
      } finally {
        clearTimeout(timeout);
        this.inFlight = null;
      }
    }
  }

  private emitSegments(result: TranscriptionResponse, chunkDurationMs: number, offsetMs: number): void {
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
          startTime: (offsetMs + startMs) / 1000,
          endTime: (offsetMs + endMs) / 1000,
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
      startTime: offsetMs / 1000,
      endTime: (offsetMs + chunkDurationMs) / 1000,
      confidence: null,
    } satisfies STTSegment);
  }

}

export class OpenAIProvider implements StreamingSTTProvider {
  constructor(readonly id: CloudProvider = 'openai') {}
  supportsDiarization = false;

  get isConfigured(): boolean {
    return this.id === 'groq' ? env.groqSttConfigured : env.openaiSttConfigured;
  }

  createSession(
    options: { source: string; language?: string; sampleRate?: number },
    handlers: STTHandlers,
  ): StreamingSTTSession {
    if (!this.isConfigured) {
      throw new STTConfigurationError(
        `Transcription is not configured. Set ${this.id === 'groq' ? 'GROQ_API_KEY' : 'OPENAI_API_KEY'} in the server environment.`,
      );
    }
    return new OpenAISession(handlers, options, this.id);
  }
}

export const openaiProvider = new OpenAIProvider();
export const groqProvider = new OpenAIProvider('groq');
