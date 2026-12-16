import { env } from '../../config/env';
import { openaiProvider } from './openai.provider';
import { whisperProvider } from './whisper.provider';
import { mockProvider } from './mock.provider';
import { StreamingSTTProvider } from './types';

export * from './types';

export const STT_CONFIG_ERROR =
  'Server transcription is not configured. Add OPENAI_API_KEY to backend/.env (recommended), or configure the local Whisper model. Browser speech recognition is not used.';

/**
 * Server-side STT selection. There is deliberately no browser SpeechRecognition
 * path: audio is always transcribed on the server so results are consistent,
 * persist reliably and keep API keys private.
 *
 * - openai: OpenAI audio transcription API (primary when OPENAI_API_KEY is set).
 * - whisper: local whisper.cpp (on-device fallback when a model is installed).
 * - mock: explicitly opted-in development mode; never real transcription.
 */
export function getStreamingSTTProvider(options: { mock?: boolean } = {}): StreamingSTTProvider | null {
  if (options.mock) {
    if (!env.ALLOW_MOCK_TRANSCRIPTION) return null;
    return mockProvider;
  }
  if (env.openaiSttConfigured) return openaiProvider;
  if (env.whisperConfigured) return whisperProvider;
  return null;
}

export function sttStatus() {
  if (env.openaiSttConfigured) {
    return {
      provider: 'openai',
      configured: true,
      mode: 'server-stream' as const,
      supportsDiarization: false,
      model: env.OPENAI_TRANSCRIPTION_MODEL,
      label: `OpenAI transcription (${env.OPENAI_TRANSCRIPTION_MODEL})`,
      mockAllowed: env.ALLOW_MOCK_TRANSCRIPTION,
      limitation:
        'Audio chunks are sent to the OpenAI transcription API for server-side recognition. Microphone and meeting audio are kept as separate sources; speaker diarization is not enabled.',
    };
  }

  if (env.whisperConfigured) {
    return {
      provider: 'whisper',
      configured: true,
      mode: 'server-stream' as const,
      supportsDiarization: false,
      model: env.WHISPER_MODEL_PATH.split('/').pop() || 'whisper',
      label: 'Whisper.cpp (local, on-device)',
      mockAllowed: env.ALLOW_MOCK_TRANSCRIPTION,
      limitation:
        'Runs locally in short chunks (near-live). Speaker diarization is not enabled; microphone and meeting audio are kept as separate sources.',
    };
  }

  return {
    provider: env.STT_PROVIDER,
    configured: false,
    mode: 'unconfigured' as const,
    supportsDiarization: false,
    model: null,
    label: 'Server transcription not configured',
    mockAllowed: env.ALLOW_MOCK_TRANSCRIPTION,
    limitation: STT_CONFIG_ERROR,
    reason: STT_CONFIG_ERROR,
  };
}
