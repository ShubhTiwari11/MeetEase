import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pcm16ToWav, wavDurationMs } from '../providers/stt/wav';
import {
  buildVadMaskedClip,
  chooseChunkBoundaryMs,
  collapseRepetition,
  findPauseBoundaryMs,
  parseVadSegments,
  parseWhisperSegments,
} from '../providers/stt/whisper.provider';
import { WhisperSession } from '../providers/stt/whisper.provider';
import type { STTSegment } from '../providers/stt/types';

function makePcm16(samples: number, sampleRate = 16000): Buffer {
  const buf = Buffer.alloc(samples * 2);
  // small silence/noise; content doesn't matter for format tests
  for (let i = 0; i < samples; i++) {
    const v = Math.round(Math.sin((i / sampleRate) * 440 * Math.PI * 2) * 2000);
    buf.writeInt16LE(v, i * 2);
  }
  return buf;
}

describe('wav helpers', () => {
  it('encodes 16-bit mono PCM as a valid WAV', () => {
    const pcm = makePcm16(16000); // 1s
    const wav = pcm16ToWav(pcm, 16000, 1);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.toString('ascii', 12, 16)).toBe('fmt ');
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
    expect(wav.length).toBe(44 + pcm.length);
  });

  it('computes duration from PCM byte length', () => {
    const oneSecond = 16000 * 2;
    expect(wavDurationMs(oneSecond, 16000, 1)).toBe(1000);
    expect(wavDurationMs(oneSecond * 2.5, 16000, 1)).toBe(2500);
  });
});

describe('parseWhisperSegments', () => {
  it('parses whisper JSON segments and drops silence artifacts', () => {
    const segments = parseWhisperSegments({
      transcription: [
        { offsets: { from: 0, to: 1200 }, text: ' Hello team.' },
        { offsets: { from: 1200, to: 2000 }, text: ' [BLANK_AUDIO]' },
        { timestamps: { from: '00:00:02,000', to: '00:00:03,500' }, text: 'Let us start.' },
        { offsets: { from: 3500, to: 4000 }, text: ' you ' }, // common hallucination
      ],
    });
    expect(segments).toEqual([
      { startMs: 0, endMs: 1200, text: 'Hello team.' },
      { startMs: 2000, endMs: 3500, text: 'Let us start.' },
    ]);
  });

  it('drops keyboard/gavel/background noise captions instead of showing them as speech', () => {
    const segments = parseWhisperSegments({
      transcription: [
        { offsets: { from: 0, to: 1000 }, text: ' (keyboard clicking)' },
        { offsets: { from: 1000, to: 2000 }, text: ' (keyboard sounds)' },
        { offsets: { from: 2000, to: 3000 }, text: ' [gavel bangs]' },
        { offsets: { from: 3000, to: 4000 }, text: ' (keyboard typing) Manish will finish the design by Saturday.' },
        { offsets: { from: 4000, to: 5000 }, text: ' [BLANK_AUDIO]' },
        { offsets: { from: 5000, to: 6000 }, text: ' (soft music)' },
        { offsets: { from: 6000, to: 7000 }, text: ' do.' },
      ],
    });
    expect(segments).toEqual([
      {
        startMs: 3000,
        endMs: 4000,
        text: 'Manish will finish the design by Saturday.',
      },
    ]);
  });

  it('collapses repetitive decoder loops and drops loops with no real content', () => {
    const segments = parseWhisperSegments({
      transcription: [
        {
          offsets: { from: 0, to: 4000 },
          text: ' the mean, the mean, the mean, the mean, the mean, the mean, the mean, the mean',
        },
        {
          offsets: { from: 4000, to: 9000 },
          text: 'We should review the mean, the mean, the mean, the mean today.',
        },
      ],
    });
    expect(segments).toHaveLength(1);
    expect(segments[0].text).toBe('We should review the mean today.');
    expect(collapseRepetition('the mean, the mean, the mean, the mean').loopDropped).toBe(true);
  });

  it('splits a long whisper segment into sentence-level segments with their own token timestamps', () => {
    const segments = parseWhisperSegments(
      {
        transcription: [
          {
            offsets: { from: 1000, to: 9000 },
            text: ' Hello team. Rahul will send the report by Friday.',
            tokens: [
              { text: ' Hello', offsets: { from: 1000, to: 1400 } },
              { text: ' team.', offsets: { from: 1400, to: 1800 } },
              { text: ' Rahul', offsets: { from: 5000, to: 5400 } },
              { text: ' will', offsets: { from: 5400, to: 5700 } },
              { text: ' send', offsets: { from: 5700, to: 6000 } },
              { text: ' the', offsets: { from: 6000, to: 6200 } },
              { text: ' report', offsets: { from: 6200, to: 6600 } },
              { text: ' by', offsets: { from: 6600, to: 6800 } },
              { text: ' Friday.', offsets: { from: 6800, to: 7400 } },
            ],
          },
        ],
      },
      { offsetMs: 200 },
    );
    expect(segments).toEqual([
      { startMs: 1200, endMs: 2000, text: 'Hello team.' },
      { startMs: 5200, endMs: 7600, text: 'Rahul will send the report by Friday.' },
    ]);
  });

  it('parses VAD speech segments (centiseconds) and masks non-speech audio on the original timeline', () => {
    const vad = parseVadSegments(
      'Speech segment 0: start = 141.00, end = 294.00\nSpeech segment 1: start = 669.00, end = 947.00',
    );
    expect(vad).toEqual([
      { startMs: 1410, endMs: 2940 },
      { startMs: 6690, endMs: 9470 },
    ]);

    const sampleRate = 1000; // 1 sample per ms keeps the assertions readable
    const pcm = Buffer.alloc(10000 * 2);
    for (let i = 0; i < 10000; i++) pcm.writeInt16LE(i % 1000, i * 2);
    const clip = buildVadMaskedClip(
      pcm,
      sampleRate,
      [
        { startMs: 1000, endMs: 2000 },
        { startMs: 5000, endMs: 6000 },
      ],
      200,
    );
    expect(clip).toBeTruthy();
    // Clip starts at the padded first speech region (800ms) and ends at the
    // padded last one (6200ms): silence/noise in between is zeroed, not removed,
    // so timestamps remain aligned with the original recording.
    expect(clip!.offsetMs).toBe(800);
    expect(clip!.pcm.length).toBe((6200 - 800) * 2);
    expect(clip!.pcm.readInt16LE(0)).toBe(800 % 1000);
    expect(clip!.pcm.readInt16LE((3000 - 800) * 2)).toBe(0);
  });
});

describe('VAD pause boundaries', () => {
  it('finds a pause before the target instead of cutting a name mid-word', () => {
    const sampleRate = 16000;
    const totalSamples = sampleRate * 8;
    const pcm = Buffer.alloc(totalSamples * 2);
    for (let i = 0; i < totalSamples; i++) {
      const timeMs = (i / sampleRate) * 1000;
      const silent = timeMs >= 4550 && timeMs <= 4720;
      const value = silent ? 0 : Math.round(Math.sin((i / sampleRate) * 440 * Math.PI * 2) * 6500);
      pcm.writeInt16LE(value, i * 2);
    }
    const boundary = findPauseBoundaryMs(pcm, sampleRate, 5000, 1000);
    expect(boundary).not.toBeNull();
    expect(boundary!).toBeGreaterThanOrEqual(4550);
    expect(boundary!).toBeLessThanOrEqual(4720);
    // Continuous speech has no pause: streaming waits instead of cutting early.
    const continuous = makePcm16(sampleRate * 8);
    expect(findPauseBoundaryMs(continuous, sampleRate, 5000, 1000)).toBeNull();
  });
});

describe('Whisper chunk boundary selection', () => {
  it('cuts near the target length at a quiet pause so continuous speech is not split mid-name', () => {
    const sampleRate = 16000;
    const totalSamples = sampleRate * 7;
    const pcm = Buffer.alloc(totalSamples * 2);
    for (let i = 0; i < totalSamples; i++) {
      const timeMs = (i / sampleRate) * 1000;
      // Speech-like tone everywhere except a 140ms pause around 5.0s.
      const silent = timeMs >= 4950 && timeMs <= 5090;
      const value = silent ? 0 : Math.round(Math.sin((i / sampleRate) * 440 * Math.PI * 2) * 6500);
      pcm.writeInt16LE(value, i * 2);
    }

    const boundary = chooseChunkBoundaryMs(pcm, sampleRate, 5000, 800);
    expect(boundary).toBeGreaterThanOrEqual(4950);
    expect(boundary).toBeLessThanOrEqual(5095);
    // Never exceeds the buffered audio length.
    expect(chooseChunkBoundaryMs(pcm, sampleRate, 3000, 1000)).toBeLessThanOrEqual(7000);
    expect(chooseChunkBoundaryMs(pcm, sampleRate, 12000, 1000)).toBe(7000);
  });
});

describe('WhisperSession', () => {
  it('transcribes a generated speech wav with the local model when available', async () => {
    const modelPath = path.resolve(process.cwd(), '../models/ggml-base.en.bin');
    const cli = '/opt/homebrew/bin/whisper-cli';
    const hasModel = await fs.access(modelPath).then(() => true).catch(() => false);
    const hasCli = await fs.access(cli).then(() => true).catch(() => false);
    if (!hasModel || !hasCli) return; // environment-dependent; skip quietly

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'meetease-whisper-test-'));
    const aiff = path.join(tmp, 'speech.aiff');
    const wav = path.join(tmp, 'speech.wav');
    try {
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const exec = promisify(execFile);
      await exec('say', ['-o', aiff, 'Hello team. Today we are planning the launch.']);
      await exec('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav]);
      const wavBuf = await fs.readFile(wav);
      const pcm = wavBuf.subarray(44); // raw 16kHz mono PCM16

      process.env.WHISPER_MODEL_PATH = modelPath;
      process.env.WHISPER_CLI_PATH = cli;
      process.env.WHISPER_LANGUAGE = 'en';

      const finals: STTSegment[] = [];
      const session = new WhisperSession(
        {
          onPartial: () => {},
          onFinal: (seg) => finals.push(seg),
          onError: (err) => { throw err; },
        },
        { source: 'mic', language: 'en', sampleRate: 16000 },
      );

      // Feed in ~1s chunks (like the browser does).
      const chunkBytes = 16000 * 2;
      for (let i = 0; i < pcm.length; i += chunkBytes) {
        session.sendAudio(Buffer.from(pcm.subarray(i, Math.min(pcm.length, i + chunkBytes))));
      }
      await session.finish();

      const text = finals.map((s) => s.text).join(' ').toLowerCase();
      expect(finals.length).toBeGreaterThan(0);
      expect(text).toMatch(/hello|team|planning|launch/);
      // timestamps should be within the audio duration
      for (const seg of finals) {
        expect(seg.startTime).toBeGreaterThanOrEqual(0);
        expect(seg.endTime).toBeGreaterThanOrEqual(seg.startTime);
        expect(seg.speakerId).toBe('mic');
      }
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }, 120_000);

  it('returns no transcript for pure silence when VAD is available', async () => {
    const modelPath = path.resolve(process.cwd(), '../models/ggml-base.en.bin');
    const cli = '/opt/homebrew/bin/whisper-cli';
    const vadCli = '/opt/homebrew/bin/whisper-vad-speech-segments';
    const vadModel = path.resolve(process.cwd(), '../models/ggml-silero-v6.2.0.bin');
    const ok = async (file: string) => fs.access(file).then(() => true).catch(() => false);
    if (!(await ok(modelPath)) || !(await ok(cli)) || !(await ok(vadCli)) || !(await ok(vadModel))) {
      return;
    }
    process.env.WHISPER_MODEL_PATH = modelPath;
    process.env.WHISPER_CLI_PATH = cli;
    process.env.WHISPER_VAD_CLI_PATH = vadCli;
    process.env.WHISPER_VAD_MODEL_PATH = vadModel;
    process.env.WHISPER_USE_VAD = 'true';

    const finals: STTSegment[] = [];
    const session = new WhisperSession(
      {
        onPartial: () => {},
        onFinal: (seg) => finals.push(seg),
        onError: (err) => { throw err; },
      },
      { source: 'mic', language: 'en', sampleRate: 16000 },
    );
    // 4 seconds of digital silence (what a muted mic produces between speech).
    session.sendAudio(Buffer.alloc(16000 * 2 * 4));
    await session.finish();
    expect(finals).toEqual([]);
  }, 60_000);
});
