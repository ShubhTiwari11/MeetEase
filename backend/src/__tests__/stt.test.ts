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
    const stt = await loadStt({ STT_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-key', OPENAI_TRANSCRIPTION_MODEL: 'whisper-1' });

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

  it('does not fall back to OpenAI when Groq is selected without a key', async () => {
    const stt = await loadStt({ STT_PROVIDER: 'groq', GROQ_API_KEY: '', OPENAI_API_KEY: 'test-key' });
    expect(stt.getStreamingSTTProvider()).toBeNull();
    expect(stt.sttStatus()).toMatchObject({ provider: 'groq', configured: false });
  });

  it('uses Groq for both sources, skipping silence and preserving timestamps after a quota gap', async () => {
    const stt = await loadStt({ STT_PROVIDER: 'groq', GROQ_API_KEY: 'test-key', GROQ_STT_CHUNK_SECONDS: '15' });
    expect(stt.sttStatus()).toMatchObject({ provider: 'groq', model: 'whisper-large-v3-turbo', configured: true });
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '60' } }))
      .mockImplementation(async () => Response.json({ segments: [{ start: 0, end: 1, text: 'अगली बैठक शुक्रवार को है।' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const provider = stt.getStreamingSTTProvider()!;
    const finals = vi.fn();
    const errors = vi.fn();
    const makeSession = (source: string) => provider.createSession({ source }, {
      onFinal: finals, onError: errors, onPartial: vi.fn(),
    });
    const mic = makeSession('mic');
    const system = makeSession('system');
    const speech = Buffer.alloc(15 * 16000 * 2, 16);

    // Silent audio does not consume quota, but it still advances the timeline.
    mic.sendAudio(Buffer.alloc(speech.length));
    mic.sendAudio(speech);
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    system.sendAudio(speech);
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(finals).not.toHaveBeenCalled();
    expect(errors.mock.calls[0][0].message).toMatch(/rate limited/);

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 61_000);
      mic.sendAudio(speech);
      system.sendAudio(speech);
      await Promise.all([mic.finish(), system.finish()]);
    } finally {
      vi.useRealTimers();
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    expect(request?.headers).toMatchObject({ Authorization: 'Bearer test-key' });
    expect(Buffer.from(request!.body as Buffer).toString('utf8', 0, 750)).toContain('verbose_json');
    expect(finals).toHaveBeenCalledWith(expect.objectContaining({ speakerId: 'mic', startTime: 30, endTime: 31 }));
    expect(finals).toHaveBeenCalledWith(expect.objectContaining({ speakerId: 'system', startTime: 15, endTime: 16 }));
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
