import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGINAL_ENV = { ...process.env };

async function loadStt(overrides: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return import('../providers/stt');
}

describe('server-side STT selection', () => {
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('prefers OpenAI transcription when OPENAI_API_KEY is configured', async () => {
    const stt = await loadStt({ OPENAI_API_KEY: 'sk-test-key', OPENAI_TRANSCRIPTION_MODEL: 'whisper-1' });

    expect(stt.getStreamingSTTProvider()?.id).toBe('openai');

    const status = stt.sttStatus();
    expect(status.provider).toBe('openai');
    expect(status.configured).toBe(true);
    expect(status.mode).toBe('server-stream');
    expect(status.model).toBe('whisper-1');
    expect(status.label).toContain('OpenAI');
  });

  it('falls back to local whisper when no OpenAI key is present', async () => {
    const stt = await loadStt({
      OPENAI_API_KEY: '',
      STT_PROVIDER: 'openai',
      WHISPER_MODEL_PATH: 'models/ggml-base.en.bin',
    });
    const { env } = await import('../config/env');

    if (!env.whisperConfigured) {
      // The local model is optional in this environment; skip the positive
      // assertion but still verify the honest unconfigured state.
      expect(stt.getStreamingSTTProvider()).toBeNull();
      return;
    }

    expect(stt.getStreamingSTTProvider()?.id).toBe('whisper-local');
    expect(stt.sttStatus().provider).toBe('whisper');
  });

  it('reports an explicit configuration error instead of a browser fallback', async () => {
    const stt = await loadStt({
      OPENAI_API_KEY: '',
      STT_PROVIDER: 'openai',
      WHISPER_MODEL_PATH: '/nonexistent/models/ggml-missing.bin',
    });

    expect(stt.getStreamingSTTProvider()).toBeNull();
    const status = stt.sttStatus();
    expect(status.configured).toBe(false);
    expect(status.mode).toBe('unconfigured');
    expect(status.limitation).toBe(stt.STT_CONFIG_ERROR);
    expect(stt.STT_CONFIG_ERROR.toLowerCase()).toContain('browser speech recognition is not used');
  });
});

describe('OpenAI transcription session', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'sk-test-key';
    process.env.OPENAI_TRANSCRIPTION_MODEL = 'whisper-1';
    process.env.OPENAI_STT_CHUNK_SECONDS = '2';
    process.env.OPENAI_TIMEOUT_MS = '5000';
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('maps verbose_json segments to timestamped segments with source labels', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          text: 'We agreed to launch on Friday.',
          language: 'en',
          segments: [
            { start: 0, end: 1.2, text: ' We agreed to' },
            { start: 1.2, end: 2, text: ' launch on Friday. ' },
            { start: 2, end: 2.1, text: ' Thank you. ' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { openaiProvider } = await import('../providers/stt/openai.provider');
    const finals: Array<{ text: string; speakerId: string; startTime: number; endTime: number }> = [];
    const session = openaiProvider.createSession({ source: 'mic', sampleRate: 16000 }, {
      onFinal: (segment) => finals.push(segment),
      onError: (error) => {
        throw error;
      },
    });

    // 2 seconds of 16 kHz mono PCM16.
    session.sendAudio(Buffer.alloc(16000 * 2 * 2));
    await session.finish();

    expect(fetchMock).toHaveBeenCalled();
    expect(finals.map((segment) => segment.text)).toEqual([
      'We agreed to',
      'launch on Friday.',
    ]);
    expect(finals[0]).toMatchObject({ speakerId: 'mic', startTime: 0, endTime: 1.2 });
    expect(finals[1].startTime).toBeCloseTo(1.2, 5);
    expect(finals[1].endTime).toBeCloseTo(2, 5);
    // The "Thank you." silence artifact must never reach the transcript.
    expect(finals.some((segment) => /thank you/i.test(segment.text))).toBe(false);
  });

  it('surfaces a configuration error for a rejected API key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { message: 'Incorrect API key provided' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const { openaiProvider } = await import('../providers/stt/openai.provider');
    const { STTConfigurationError } = await import('../providers/stt/types');
    const errors: Error[] = [];
    const session = openaiProvider.createSession({ source: 'system', sampleRate: 16000 }, {
      onFinal: () => undefined,
      onError: (error) => errors.push(error),
    });

    session.sendAudio(Buffer.alloc(16000 * 2 * 2));
    await session.finish();

    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toBeInstanceOf(STTConfigurationError);
    expect(errors[0].message).toContain('OPENAI_API_KEY');
  });
});
