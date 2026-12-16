import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { STTHandlers, STTSegment, StreamingSTTProvider, StreamingSTTSession } from './types';
import { pcm16ToWav, wavDurationMs } from './wav';

interface WhisperToken {
  text?: string;
  offsets?: { from?: number; to?: number };
}

interface WhisperJsonSegment {
  timestamps?: { from?: string; to?: string };
  offsets?: { from?: number; to?: number };
  text?: string;
  tokens?: WhisperToken[];
}

interface WhisperJson {
  transcription?: WhisperJsonSegment[];
  result?: { language?: string };
}

export interface ParsedWhisperSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface VadSpeechSegment {
  startMs: number;
  endMs: number;
}

function parseTimestampMs(value: string | undefined): number | null {
  if (!value) return null;
  // formats: 00:00:01,230 or 00:00:01.230
  const match = value.trim().match(/^(\d+):(\d+):(\d+)[,.](\d+)$/);
  if (!match) return null;
  const [, h, m, s, ms] = match;
  const millis = ms.padEnd(3, '0').slice(0, 3);
  return (
    Number(h) * 3600_000 +
    Number(m) * 60_000 +
    Number(s) * 1000 +
    Number(millis)
  );
}

const HALLUCINATIONS = new Set([
  'you',
  'thank you',
  'thank you very much',
  'thanks',
  'thanks for watching',
  'thank you for watching',
  'thanks for watching everyone',
  'bye',
  'bye bye',
  'goodbye',
  'see you next time',
  'okay',
  'ok',
  'so',
  'hmm',
  'uh',
  'um',
  'and uh',
  'the end',
  'subtitles by',
  'amara org',
  'transcribed by',
  'captions by',
  'please subscribe',
  'like and subscribe',
  'please like and subscribe',
  'subscribe',
]);

/** Common non-speech annotations Whisper emits for silence, typing and room noise. */
const NON_SPEECH_CAPTION_RE =
  /\b(music|silence|silent|inaudible|blank audio|blank|no audio|no speech|keyboard|typing|clicking|clicks?|mouse|tap|tapping|gavel|bang|bangs|applause|clapping|laughter|laughs|laughing|cough|coughs|coughing|sigh|sighs|sneez\w*|sniff\w*|breath\w*|background noise|noise|static|beep|beeps|ringing|phone|bell|chime|sound|sounds|thud|knock\w*|door|footsteps|whisper\w*|chatter|mumbling|indistinct|unintelligible|foreign language|speaking in|background|audio|video|music playing|soft music)\b/i;

function stripNonSpeechCaptions(text: string): string {
  let cleaned = text.replace(/\[([^\]]*)\]/g, (match, inner: string) => {
    if (!inner.trim() || NON_SPEECH_CAPTION_RE.test(inner) || /^[_\s-]+$/.test(inner)) return ' ';
    return ' ';
  });
  cleaned = cleaned.replace(/\(([^)]*)\)/g, (match, inner: string) => {
    if (!inner.trim() || NON_SPEECH_CAPTION_RE.test(inner)) return ' ';
    return match;
  });
  return cleaned.replace(/\s+/g, ' ').trim();
}

/**
 * Collapses decoder repetition loops such as "the mean, the mean, the mean".
 * Returns undefined when a repeated phrase dominates the text so the garbage
 * segment is dropped instead of shown to the user.
 */
export function collapseRepetition(text: string): { text: string; loopDropped: boolean } {
  const rawTokens = text.trim().split(/\s+/).filter(Boolean);
  if (rawTokens.length < 4) return { text, loopDropped: false };
  const norm = (token: string) => token.toLowerCase().replace(/[^a-z0-9']/g, '');
  const out: string[] = [];
  let hadLoop = false;
  let i = 0;
  while (i < rawTokens.length) {
    let collapsed = false;
    for (let size = 5; size >= 1 && !collapsed; size--) {
      if (i + size * 3 > rawTokens.length) continue;
      const group = rawTokens.slice(i, i + size).map(norm);
      if (group.some((word) => !word)) continue;
      let repeats = 1;
      while (i + size * (repeats + 1) <= rawTokens.length) {
        const next = rawTokens.slice(i + size * repeats, i + size * (repeats + 1)).map(norm);
        if (next.every((word, index) => word === group[index])) repeats += 1;
        else break;
      }
      if (repeats >= 3) {
        const kept = rawTokens.slice(i, i + size);
        // Drop the comma/semicolon that separated loop repetitions; keep
        // sentence-ending punctuation on the final word.
        kept[kept.length - 1] = kept[kept.length - 1].replace(/[,;:]+$/, '');
        out.push(...kept);
        i += size * repeats;
        hadLoop = true;
        collapsed = true;
      }
    }
    if (!collapsed) {
      out.push(rawTokens[i]);
      i += 1;
    }
  }
  if (!hadLoop) return { text, loopDropped: false };
  const collapsedText = out
    .join(' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/[\s,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const uniqueWords = new Set(collapsedText.split(/\s+/).map(norm).filter(Boolean));
  // A short repeated fragment carries no real content after collapsing.
  if (uniqueWords.size < 3 || collapsedText.length < 10) {
    return { text: collapsedText, loopDropped: true };
  }
  return { text: collapsedText, loopDropped: false };
}

function sanitizeWhisperText(text: string): string | undefined {
  let cleaned = stripNonSpeechCaptions(text);
  if (!cleaned) return undefined;
  // Drop a segment that is only a parenthesized caption.
  if (/^\([^)]*\)$/.test(cleaned)) return undefined;
  if (!/[a-z0-9]/i.test(cleaned)) return undefined;
  const collapsed = collapseRepetition(cleaned);
  if (collapsed.loopDropped) return undefined;
  cleaned = collapsed.text;
  if (!cleaned) return undefined;
  const normalized = cleaned.toLowerCase().replace(/[^a-z0-9' ]/g, '').replace(/\s+/g, ' ').trim();
  if (!normalized || HALLUCINATIONS.has(normalized)) return undefined;
  // Very short single-token outputs with no punctuation are often silence hallucinations.
  if (normalized.length <= 3 && !/[.!?]/.test(cleaned)) return undefined;
  // A lone lowercase short word ("do.", "so.") triggered by a keyboard/UI sound
  // is not real sentence speech; Whisper capitalises genuine single-word turns.
  if (/^[a-z]{1,3}[.,!?]?$/.test(cleaned)) return undefined;
  return cleaned;
}

/**
 * Uses word-level token timestamps from whisper.cpp's full JSON output to split
 * a long acoustic segment into sentences with their own grounded timing. This
 * is what stops every summary point from inheriting one 10-second chunk time.
 */
function splitSegmentByTokens(item: WhisperJsonSegment): Array<{
  startMs: number;
  endMs: number;
  text: string;
}> | null {
  const tokens = (item.tokens || []).filter((token) => {
    const text = (token.text || '').trim();
    if (!text) return false;
    if (/^\[_.*\]$/.test(text)) return false;
    if (/^<\|.*\|>$/.test(text)) return false;
    return true;
  });
  if (tokens.length < 2) return null;

  const groups: WhisperToken[][] = [];
  let current: WhisperToken[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    current.push(token);
    const text = (token.text || '').trim();
    const endsSentence = /[.!?]$/.test(text);
    if (endsSentence) {
      const next = tokens[index + 1];
      const nextText = next?.text || '';
      const isDecimal = /\d$/.test((token.text || '').trim().replace(/[.!?]$/, '')) && /^\s*\d/.test(nextText);
      const previousWord = current
        .map((part) => (part.text || '').trim())
        .join(' ')
        .replace(/[^a-zA-Z]/g, '');
      // Whisper may emit a single-letter token + period for abbreviations; keep
      // those attached unless the next token starts a new capitalized sentence.
      const abbreviation = previousWord.length <= 1 && !/^\s+[A-Z]/.test(nextText);
      if (!isDecimal && !abbreviation) {
        groups.push(current);
        current = [];
      }
    }
  }
  if (current.length) groups.push(current);
  if (groups.length < 2) return null;

  const result: Array<{ startMs: number; endMs: number; text: string }> = [];
  for (const group of groups) {
    const text = group
      .map((token) => token.text || '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    const withTime = group.filter(
      (token) => typeof token.offsets?.from === 'number' && typeof token.offsets?.to === 'number',
    );
    if (!withTime.length) return null;
    const startMs = Math.min(...withTime.map((token) => token.offsets!.from!));
    const endMs = Math.max(...withTime.map((token) => token.offsets!.to!));
    result.push({ startMs: Math.max(0, startMs), endMs: Math.max(startMs, endMs), text });
  }
  return result.length >= 2 ? result : null;
}

export function parseWhisperSegments(
  json: WhisperJson,
  options: { offsetMs?: number } = {},
): ParsedWhisperSegment[] {
  const out: ParsedWhisperSegment[] = [];
  const offsetMs = options.offsetMs ?? 0;
  for (const item of json.transcription || []) {
    const rawFrom =
      typeof item.offsets?.from === 'number'
        ? item.offsets.from
        : parseTimestampMs(item.timestamps?.from) ?? 0;
    const rawTo =
      typeof item.offsets?.to === 'number'
        ? item.offsets.to
        : parseTimestampMs(item.timestamps?.to) ?? rawFrom;

    const sentenceParts = splitSegmentByTokens(item);
    const pieces = sentenceParts || [
      {
        startMs: Math.max(0, rawFrom),
        endMs: Math.max(Math.max(0, rawFrom), rawTo),
        text: (item.text || '').replace(/\s+/g, ' ').trim(),
      },
    ];

    for (const piece of pieces) {
      const cleaned = sanitizeWhisperText(piece.text);
      if (!cleaned) continue;
      const startMs = Math.max(0, offsetMs + piece.startMs);
      const endMs = Math.max(startMs, offsetMs + piece.endMs);
      out.push({ startMs, endMs, text: cleaned });
    }
  }
  return out;
}

/** Parses `whisper-vad-speech-segments` output (values are centiseconds). */
export function parseVadSegments(output: string): VadSpeechSegment[] {
  const segments: VadSpeechSegment[] = [];
  const regex = /Speech segment\s+\d+:\s*start\s*=\s*([\d.]+)\s*,\s*end\s*=\s*([\d.]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(output))) {
    const startMs = Math.round(Number(match[1]) * 10);
    const endMs = Math.round(Number(match[2]) * 10);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    segments.push({ startMs: Math.max(0, startMs), endMs });
  }
  return segments.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Keeps only detected speech regions (plus padding) on the ORIGINAL timeline,
 * zeroing out silence/keyboard clicks. Returns the cropped clip and the offset
 * that must be added back to Whisper timestamps.
 */
export function buildVadMaskedClip(
  pcm: Buffer,
  sampleRate: number,
  speech: VadSpeechSegment[],
  padMs = 300,
): { pcm: Buffer; offsetMs: number } | null {
  if (!speech.length || pcm.length < 2) return null;
  const totalSamples = Math.floor(pcm.length / 2);
  const totalMs = Math.round((totalSamples / sampleRate) * 1000);
  const intervals: Array<{ start: number; end: number }> = [];
  for (const segment of speech) {
    const start = Math.max(0, segment.startMs - padMs);
    const end = Math.min(totalMs, segment.endMs + padMs);
    if (end <= start) continue;
    const last = intervals[intervals.length - 1];
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      intervals.push({ start, end });
    }
  }
  if (!intervals.length) return null;

  const toSample = (ms: number) =>
    Math.max(0, Math.min(totalSamples, Math.round((ms / 1000) * sampleRate)));
  const firstSample = toSample(intervals[0].start);
  const lastSample = toSample(intervals[intervals.length - 1].end);
  if (lastSample <= firstSample) return null;

  const output = Buffer.alloc((lastSample - firstSample) * 2);
  for (const interval of intervals) {
    const from = toSample(interval.start);
    const to = toSample(interval.end);
    if (to <= from) continue;
    pcm.copy(output, (from - firstSample) * 2, from * 2, to * 2);
  }
  return {
    pcm: output,
    offsetMs: Math.round((firstSample / sampleRate) * 1000),
  };
}

/** Lightweight fallback gate for when the Silero VAD model is unavailable. */
export function hasAudibleSignal(pcm: Buffer, sampleRate: number): boolean {
  const totalSamples = Math.floor(pcm.length / 2);
  if (totalSamples < 2) return false;
  const frameSamples = Math.max(1, Math.round(sampleRate * 0.02));
  const frames = Math.min(Math.ceil(totalSamples / frameSamples), 5000);
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * frameSamples;
    const end = Math.min(totalSamples, start + frameSamples);
    if (end <= start) break;
    let sum = 0;
    for (let i = start; i < end; i++) {
      const sample = pcm.readInt16LE(i * 2) / 32768;
      sum += sample * sample;
    }
    if (Math.sqrt(sum / (end - start)) > 0.0025) return true;
  }
  return false;
}

/**
 * Chooses where to cut the next final Whisper chunk without splitting a word
 * or sentence in half. Scans a short window around the target duration for a
 * quiet frame (a natural pause); falls back to the exact target when speech is
 * continuous. O(chunk) and purely mechanical — no audio is dropped or overlapped.
 */
function analyzeChunkBoundary(
  pcm: Buffer,
  sampleRate: number,
  targetMs: number,
  windowBeforeMs: number,
  windowAfterMs: number,
): { boundaryMs: number; foundPause: boolean } {
  const totalMs = wavDurationMs(pcm.length, sampleRate, 1);
  if (totalMs < 20) return { boundaryMs: Math.max(0, totalMs), foundPause: false };
  // Streaming triggers when the buffer first reaches the target. Searching a
  // window BEFORE the target finds a pause that just happened instead of
  // blindly cutting at the target mid-word.
  if (totalMs < targetMs && totalMs <= targetMs - windowBeforeMs) {
    return { boundaryMs: totalMs, foundPause: false };
  }
  const fromMs = Math.max(0, targetMs - windowBeforeMs);
  const toMs = Math.min(totalMs - 20, targetMs + windowAfterMs);
  if (toMs <= fromMs + 20) {
    return { boundaryMs: Math.min(totalMs, targetMs), foundPause: false };
  }

  const frameMs = 20;
  const stepMs = 10;
  const frameSamples = Math.max(1, Math.round((frameMs / 1000) * sampleRate));
  const PAUSE_RMS = 0.02; // ~-34 dBFS
  interface QuietRun {
    startMs: number;
    endMs: number;
    seenSpeech?: boolean;
  }
  const runs: QuietRun[] = [];
  let currentRun: QuietRun | null = null;
  let lastFrameTime = fromMs;

  for (let startMs = fromMs; startMs <= toMs - frameMs; startMs += stepMs) {
    const startSample = Math.floor((startMs / 1000) * sampleRate);
    const samples = Math.min(frameSamples, Math.floor(pcm.length / 2) - startSample);
    if (samples <= 0) break;
    let sum = 0;
    for (let i = 0; i < samples; i++) {
      const sample = pcm.readInt16LE((startSample + i) * 2) / 32768;
      sum += sample * sample;
    }
    const rms = Math.sqrt(sum / samples);
    const quiet = rms <= PAUSE_RMS;
    lastFrameTime = startMs + frameMs;

    if (quiet) {
      if (currentRun && startMs - currentRun.endMs <= stepMs * 2) {
        currentRun.endMs = startMs + frameMs;
      } else {
        currentRun = { startMs, endMs: startMs + frameMs };
        runs.push(currentRun);
      }
    } else if (currentRun) {
      // A quiet stretch ends as soon as speech resumes.
      currentRun = null;
    }
  }

  // Cut at the midpoint of the nearest quiet stretch, keeping a safety margin
  // from the adjacent speech onset/offset. Picking the last quiet frame right
  // before a word can clip the first phoneme of a name.
  let best: { boundaryMs: number; distance: number; length: number } | null = null;
  for (const run of runs) {
    const midpoint = (run.startMs + run.endMs) / 2;
    const distance = Math.abs(midpoint - targetMs);
    const length = run.endMs - run.startMs;
    if (
      !best ||
      distance < best.distance - 1 ||
      (Math.abs(distance - best.distance) <= 1 && length > best.length)
    ) {
      best = { boundaryMs: midpoint, distance, length };
    }
  }
  if (best) {
    return { boundaryMs: Math.max(fromMs, Math.min(totalMs, Math.round(best.boundaryMs))), foundPause: true };
  }

  // Continuous speech: cut at the target when possible, otherwise at the end.
  if (totalMs > targetMs) {
    return { boundaryMs: Math.min(totalMs, targetMs), foundPause: false };
  }
  return { boundaryMs: Math.round(Math.min(totalMs, lastFrameTime || totalMs)), foundPause: false };
}

export function chooseChunkBoundaryMs(
  pcm: Buffer,
  sampleRate: number,
  targetMs: number,
  windowMs = 1000,
): number {
  return analyzeChunkBoundary(pcm, sampleRate, targetMs, windowMs, windowMs).boundaryMs;
}

/** Returns a pause boundary at/before the target, or null while speech continues. */
export function findPauseBoundaryMs(
  pcm: Buffer,
  sampleRate: number,
  targetMs: number,
  windowBeforeMs = 1000,
): number | null {
  const result = analyzeChunkBoundary(pcm, sampleRate, targetMs, windowBeforeMs, 0);
  return result.foundPause ? result.boundaryMs : null;
}

interface WhisperCliOptions {
  timeoutMs?: number;
}

interface WhisperRuntime {
  modelPath: string;
  cliPath: string;
  language: string;
  prompt: string;
  useVad: boolean;
  vadCliPath: string;
  vadModelPath: string;
  vadThreshold: number;
  vadMinSilenceMs: number;
  vadPadMs: number;
}

function whisperRuntime(): WhisperRuntime {
  const useVadEnv = process.env.WHISPER_USE_VAD;
  const useVadFlag =
    useVadEnv === undefined || useVadEnv === ''
      ? env.WHISPER_USE_VAD
      : !['false', '0', 'off', 'no'].includes(useVadEnv.toLowerCase());
  return {
    modelPath: process.env.WHISPER_MODEL_PATH || env.WHISPER_MODEL_PATH,
    cliPath: process.env.WHISPER_CLI_PATH || env.WHISPER_CLI_PATH,
    language: process.env.WHISPER_LANGUAGE || env.WHISPER_LANGUAGE || 'en',
    prompt: (process.env.STT_PROMPT || env.STT_PROMPT || '').trim(),
    useVad: useVadFlag && env.whisperVadConfigured,
    vadCliPath: process.env.WHISPER_VAD_CLI_PATH || env.WHISPER_VAD_CLI_PATH,
    vadModelPath: process.env.WHISPER_VAD_MODEL_PATH || env.WHISPER_VAD_MODEL_PATH,
    vadThreshold: env.WHISPER_VAD_THRESHOLD ?? 0.5,
    vadMinSilenceMs: env.WHISPER_VAD_MIN_SILENCE_MS ?? 500,
    vadPadMs: env.WHISPER_VAD_PAD_MS ?? 300,
  };
}

async function runWhisperCli(
  wavPath: string,
  outBase: string,
  options: WhisperCliOptions & { runtime?: WhisperRuntime } = {},
): Promise<WhisperJson> {
  const runtime = options.runtime || whisperRuntime();
  const args = [
    '-m', runtime.modelPath,
    '-f', wavPath,
    '-l', runtime.language,
    '-t', String(env.WHISPER_THREADS || 4),
    '-ojf',
    '-of', outBase,
    '-np',
    // Suppress non-speech tokens such as (music) / [BLANK_AUDIO] at decode time.
    '-sns',
  ];
  // Optional deployment glossary (names, products, jargon). Left empty by
  // default; long prompts can bias small Whisper models, so keep it short and
  // configurable rather than hardcoding names or expected sentences.
  if (runtime.prompt) args.push('--prompt', runtime.prompt.slice(0, 300));

  const timeoutMs = options.timeoutMs ?? env.WHISPER_TIMEOUT_MS;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(runtime.cliPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    let stdout = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`whisper-cli timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > 4000) stdout = stdout.slice(-4000);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else {
        // whisper-cli prints the real cause (e.g. "model file not found")
        // followed by a long usage block. Surface the cause instead of the
        // tail of the help text so the UI shows something actionable.
        const combined = `${stderr}\n${stdout}`;
        const errorLine = combined
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => /^error:/i.test(line));
        const detail = (errorLine || combined.trim().slice(-600)) || `exit code ${code}`;
        reject(new Error(`whisper-cli failed: ${detail}`));
      }
    });
  });

  const jsonPath = `${outBase}.json`;
  const raw = await fs.readFile(jsonPath, 'utf8');
  return JSON.parse(raw) as WhisperJson;
}

async function runVadCli(
  wavPath: string,
  runtime: WhisperRuntime,
): Promise<{ available: boolean; segments: VadSpeechSegment[] }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result: { available: boolean; segments: VadSpeechSegment[] }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const args = [
      '-np',
      '-vm', runtime.vadModelPath,
      '-f', wavPath,
      '-vt', String(runtime.vadThreshold),
      '-vsd', String(runtime.vadMinSilenceMs),
    ];
    const child = spawn(runtime.vadCliPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ available: false, segments: [] });
    }, 10_000);
    timer.unref?.();
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 6000) stderr = stderr.slice(-6000);
    });
    child.on('error', () => finish({ available: false, segments: [] }));
    child.on('close', (code) => {
      if (code !== 0) {
        logger.debug('whisper VAD pass unavailable; falling back to text filters', {
          code,
          detail: stderr.trim().slice(-200),
        });
        finish({ available: false, segments: [] });
        return;
      }
      finish({ available: true, segments: parseVadSegments(`${stdout}\n${stderr}`) });
    });
  });
}

/**
 * Runs local VAD + Whisper for one PCM chunk. Silero VAD trims silence and
 * keyboard/screenshot noise on the original timeline; when the VAD model is not
 * installed we degrade gracefully to an energy gate + Whisper's text filters.
 */
async function transcribePcm(
  pcm: Buffer,
  sampleRate: number,
  dir: string,
  base: string,
  options: WhisperCliOptions = {},
): Promise<ParsedWhisperSegment[]> {
  const runtime = whisperRuntime();
  let clipPcm = pcm;
  let offsetMs = 0;
  const sourceWav = path.join(dir, `${path.basename(base)}.source.wav`);

  if (runtime.useVad) {
    await fs.writeFile(sourceWav, pcm16ToWav(pcm, sampleRate, 1));
    try {
      const vad = await runVadCli(sourceWav, runtime);
      if (vad.available) {
        if (!vad.segments.length) return [];
        const prepared = buildVadMaskedClip(pcm, sampleRate, vad.segments, runtime.vadPadMs);
        if (!prepared) return [];
        clipPcm = prepared.pcm;
        offsetMs = prepared.offsetMs;
      } else if (!hasAudibleSignal(pcm, sampleRate)) {
        return [];
      }
    } finally {
      await fs.unlink(sourceWav).catch(() => undefined);
    }
  } else if (!hasAudibleSignal(pcm, sampleRate)) {
    return [];
  }

  const wavPath = path.join(dir, `${path.basename(base)}.wav`);
  await fs.writeFile(wavPath, pcm16ToWav(clipPcm, sampleRate, 1));
  try {
    const json = await runWhisperCli(wavPath, base, { ...options, runtime });
    return parseWhisperSegments(json, { offsetMs });
  } finally {
    await Promise.allSettled([
      fs.unlink(wavPath),
      fs.unlink(`${base}.json`),
    ]);
  }
}

interface WhisperTuning {
  chunkMs?: number;
  partialIntervalMs?: number;
  partialMinMs?: number;
}

export class WhisperSession implements StreamingSTTSession {
  provider = 'whisper-local';
  supportsDiarization = false;

  private handlers: STTHandlers;
  private source: string;
  private sampleRate: number;
  private language: string;
  private closed = false;
  private finished = false;
  private queue: Promise<void> = Promise.resolve();
  private buffers: Buffer[] = [];
  private bufferedBytes = 0;
  private processedMs = 0;
  private lastPartialText = '';
  private tempDir: string | null = null;
  private tempDirPromise: Promise<string> | null = null;
  private chunkIndex = 0;
  private partialIndex = 0;
  // Bumped whenever the unprocessed buffer changes shape (consumed/trimmed) so
  // an in-flight interim transcription of an older buffer can be discarded.
  private bufferGeneration = 0;
  private partialTimer: NodeJS.Timeout | null = null;
  private partialInFlight: Promise<void> | null = null;
  private lastPartialStartedAt = 0;
  private readonly speakerId: string;
  private readonly chunkMs: number;
  private readonly partialIntervalMs: number;
  private readonly partialMinMs: number;
  private readonly minChunkMs = 1500;
  private readonly maxBufferedMs: number;

  constructor(
    handlers: STTHandlers,
    options: { source: string; language?: string; sampleRate?: number },
    tuning: WhisperTuning = {},
  ) {
    this.handlers = handlers;
    this.source = options.source;
    this.speakerId = this.source === 'system' ? 'system' : 'mic';
    this.sampleRate = options.sampleRate && options.sampleRate > 0 ? options.sampleRate : 16000;
    this.language = options.language || env.WHISPER_LANGUAGE || 'en';
    this.chunkMs = Math.max(3000, tuning.chunkMs ?? ((env.WHISPER_CHUNK_SECONDS || 8) * 1000));
    this.partialIntervalMs = Math.max(
      0,
      tuning.partialIntervalMs ?? (env.WHISPER_PARTIAL_SECONDS ?? 2) * 1000,
    );
    this.partialMinMs = Math.max(1000, tuning.partialMinMs ?? 2000);
    this.maxBufferedMs = Math.max(20_000, env.WHISPER_MAX_BUFFER_SECONDS * 1000);
  }

  sendAudio(buffer: Buffer): void {
    if (this.closed || this.finished) return;
    if (!buffer.length) return;
    this.buffers.push(Buffer.from(buffer));
    this.bufferedBytes += buffer.length;

    const bufferedMs = wavDurationMs(this.bufferedBytes, this.sampleRate, 1);
    if (bufferedMs >= this.maxBufferedMs) {
      // Drop the oldest audio rather than growing without bound. Advance the
      // wall-clock offset by the dropped duration so remaining timestamps stay
      // aligned with the real meeting timeline.
      const droppedMs = this.trimToLastMs(Math.floor(this.maxBufferedMs * 0.6));
      this.processedMs += droppedMs;
      this.bufferGeneration += 1;
      this.handlers.onError(
        new Error('Local transcription buffer filled up; oldest unprocessed audio was dropped.'),
      );
    }

    if (bufferedMs >= this.chunkMs) {
      const full = Buffer.concat(this.buffers, this.bufferedBytes);
      const pauseBoundary = findPauseBoundaryMs(full, this.sampleRate, this.chunkMs, 1000);
      // If a sentence is running across the target, wait briefly for a natural
      // pause (up to +2.5s) instead of cutting the owner's name in half.
      const maxWaitMs = this.chunkMs + Math.min(2500, Math.round(this.chunkMs * 0.25));
      if (pauseBoundary !== null || bufferedMs >= maxWaitMs) {
        this.clearPartialTimer();
        void this.enqueue(false);
        return;
      }
    }
    this.schedulePartial();
  }

  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    this.clearPartialTimer();
    // Let an in-flight interim pass finish before cleaning the temp directory;
    // its result is discarded because finished is already true.
    await this.partialInFlight?.catch(() => undefined);
    await this.enqueue(true);
    await this.queue;
    await this.cleanup();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.finished = true;
    this.clearPartialTimer();
    // best-effort cleanup; do not block caller
    void Promise.resolve(this.partialInFlight)
      .catch(() => undefined)
      .then(() => this.queue)
      .catch(() => undefined)
      .finally(() => this.cleanup());
  }

  /** Drops the oldest audio, returning how many milliseconds were dropped. */
  private trimToLastMs(keepMs: number): number {
    const keepBytes = Math.max(0, Math.floor((keepMs / 1000) * this.sampleRate * 2));
    if (this.bufferedBytes <= keepBytes) return 0;
    let remaining = this.bufferedBytes - keepBytes;
    const droppedBytes = remaining;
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
    return Math.round((droppedBytes / (this.sampleRate * 2)) * 1000);
  }

  private async enqueue(flush: boolean): Promise<void> {
    this.queue = this.queue
      .then(() => this.processBuffered(flush))
      .catch((err) => {
        const error = err instanceof Error ? err : new Error('Local transcription failed');
        logger.warn('whisper chunk failed', { error: error.message, source: this.source });
        if (!this.closed) this.handlers.onError(error);
      });
    return this.queue;
  }

  private clearPartialTimer(): void {
    if (this.partialTimer) {
      clearTimeout(this.partialTimer);
      this.partialTimer = null;
    }
  }

  private schedulePartial(): void {
    if (!this.partialIntervalMs || this.closed || this.finished) return;
    if (this.partialInFlight) return;
    const bufferedMs = wavDurationMs(this.bufferedBytes, this.sampleRate, 1);
    if (bufferedMs < this.partialMinMs) return;
    const now = Date.now();
    const wait = Math.max(0, this.partialIntervalMs - (now - this.lastPartialStartedAt));
    if (wait > 0) {
      if (!this.partialTimer) {
        this.partialTimer = setTimeout(() => {
          this.partialTimer = null;
          this.schedulePartial();
        }, wait);
        this.partialTimer.unref?.();
      }
      return;
    }
    this.startPartial(bufferedMs);
  }

  private startPartial(durationMs: number): void {
    if (this.closed || this.finished || this.partialInFlight) return;
    const pcm = Buffer.concat(this.buffers, this.bufferedBytes);
    const generation = this.bufferGeneration;
    const startMs = this.processedMs;
    this.lastPartialStartedAt = Date.now();

    const task = (async () => {
      const dir = await this.ensureTempDir();
      const base = path.join(dir, `partial-${Date.now()}-${this.partialIndex++}`);
      const segments = await transcribePcm(pcm, this.sampleRate, dir, base, {
        timeoutMs: env.WHISPER_PARTIAL_TIMEOUT_MS,
      });
      if (this.closed || this.finished || generation !== this.bufferGeneration) return;
      const text = segments
        .map((segment) => segment.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text || text === this.lastPartialText) return;
      this.lastPartialText = text;
      this.handlers.onPartial?.({
        text,
        speakerId: this.speakerId,
        startTime: startMs / 1000,
        endTime: (startMs + durationMs) / 1000,
        confidence: null,
      });
    })();

    this.partialInFlight = task
      .catch((err) => {
        // Interim passes are best-effort; a slow/failed partial must never mark
        // the transcription stream as failed because final chunks still work.
        logger.debug('whisper partial pass skipped', {
          error: err instanceof Error ? err.message : String(err),
          source: this.source,
        });
      })
      .finally(() => {
        this.partialInFlight = null;
        if (!this.closed && !this.finished) this.schedulePartial();
      });
  }

  private async ensureTempDir(): Promise<string> {
    if (this.tempDir) return this.tempDir;
    if (!this.tempDirPromise) {
      this.tempDirPromise = fs.mkdtemp(path.join(os.tmpdir(), 'meetease-whisper-')).then((dir) => {
        this.tempDir = dir;
        return dir;
      });
    }
    return this.tempDirPromise;
  }

  private takeBuffered(flush: boolean): { pcm: Buffer; durationMs: number } | null {
    const bufferedMs = wavDurationMs(this.bufferedBytes, this.sampleRate, 1);
    const minMs = flush ? 400 : this.minChunkMs;
    if (bufferedMs < minMs) return null;
    if (!flush && bufferedMs < this.chunkMs) return null;

    const full = Buffer.concat(this.buffers, this.bufferedBytes);
    // Sequential, non-overlapping chunks: every audio sample is transcribed
    // exactly once. Cuts prefer a short quiet pause near the target so words
    // and names are not split across chunk boundaries. On stop, if more than a
    // chunk is still buffered (slow device), keep chunking instead of feeding
    // the model one oversized clip.
    const takeMs =
      flush && bufferedMs <= this.chunkMs
        ? bufferedMs
        : analyzeChunkBoundary(full, this.sampleRate, this.chunkMs, 1000, 2500).boundaryMs;
    if (takeMs < minMs) return null;
    const takeBytes = Math.min(
      this.bufferedBytes,
      Math.max(2, Math.round((takeMs / 1000) * this.sampleRate) * 2),
    );

    const pcm = Buffer.from(full.subarray(0, takeBytes));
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
    this.bufferGeneration += 1;
    this.lastPartialText = '';
    return {
      pcm,
      durationMs: wavDurationMs(takeBytes, this.sampleRate, 1),
    };
  }

  private async processBuffered(flush: boolean): Promise<void> {
    if (this.closed) return;
    const configured = (process.env.WHISPER_MODEL_PATH || env.WHISPER_MODEL_PATH)
      ? await fs.access(process.env.WHISPER_MODEL_PATH || env.WHISPER_MODEL_PATH).then(() => true).catch(() => env.whisperConfigured)
      : env.whisperConfigured;
    if (!configured) {
      throw new Error('Local whisper model is not configured. Set WHISPER_MODEL_PATH.');
    }

    // Process as many full chunks as are available.
    while (!this.closed) {
      const chunk = this.takeBuffered(flush);
      if (!chunk) return;
      const chunkStartMs = this.processedMs;
      // Reserve the time window as soon as the audio is consumed so interim
      // partials for the next chunk use the right timeline offset.
      this.processedMs += chunk.durationMs;
      const dir = await this.ensureTempDir();
      const base = path.join(dir, `chunk-${Date.now()}-${this.chunkIndex++}`);
      const segments = await transcribePcm(chunk.pcm, this.sampleRate, dir, base);

      for (const segment of segments) {
        const finalSegment: STTSegment = {
          text: segment.text,
          speakerId: this.speakerId,
          startTime: (chunkStartMs + segment.startMs) / 1000,
          endTime: (chunkStartMs + Math.min(segment.endMs, chunk.durationMs)) / 1000,
          confidence: null,
        };
        this.handlers.onFinal(finalSegment);
        this.lastPartialText = '';
      }

      // Only loop again if we clearly have another full chunk buffered.
      const remainingMs = wavDurationMs(this.bufferedBytes, this.sampleRate, 1);
      if (!flush && remainingMs < this.chunkMs) return;
      if (flush && remainingMs < 400) return;
    }
  }

  private async cleanup(): Promise<void> {
    const dir = this.tempDir;
    this.tempDir = null;
    this.tempDirPromise = null;
    if (!dir) return;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export class WhisperProvider implements StreamingSTTProvider {
  id = 'whisper-local';
  supportsDiarization = false;

  get isConfigured(): boolean {
    return env.whisperConfigured;
  }

  createSession(
    options: { source: string; language?: string; sampleRate?: number },
    handlers: STTHandlers,
  ): StreamingSTTSession {
    return new WhisperSession(handlers, options);
  }
}

export const whisperProvider = new WhisperProvider();
