import { env } from '../../config/env';
import { GeminiProvider } from './gemini.provider';
import { OllamaProvider } from './ollama.provider';
import { LLMProvider } from './types';

let instance: LLMProvider | null = null;

/**
 * Returns the configured LLM provider, or null when the app should use the
 * local heuristic analyzer. The UI always displays which mode produced a
 * result so heuristic output is never presented as an LLM result.
 */
export function getLLMProvider(): LLMProvider | null {
  if (env.LLM_PROVIDER === 'heuristic') return null;
  if (env.LLM_PROVIDER === 'gemini') {
    if (!env.GEMINI_API_KEY) return null;
    if (!instance) instance = new GeminiProvider();
    return instance;
  }
  if (env.LLM_PROVIDER === 'ollama') {
    if (!instance) instance = new OllamaProvider();
    return instance;
  }
  return null;
}

export function llmStatus() {
  const provider = getLLMProvider();
  if (provider?.id === 'gemini') {
    return {
      mode: 'llm' as const,
      provider: 'gemini',
      model: provider.model,
      configured: true,
      label: `Gemini (free tier) · ${provider.model}`,
      limitation: 'Uses Gemini API free-tier quota. If quota/rate limits are hit, generation may fail with a clear error.',
    };
  }
  if (provider?.id === 'ollama') {
    return {
      mode: 'llm' as const,
      provider: 'ollama',
      model: provider.model,
      configured: true,
      label: `Ollama (local) · ${provider.model}`,
      limitation: 'Runs locally via Ollama. If Ollama is not running, MeetEase falls back to heuristic analysis.',
    };
  }
  if (provider) {
    return {
      mode: 'llm' as const,
      provider: provider.id,
      model: provider.model,
      configured: true,
      label: `LLM · ${provider.model}`,
    };
  }

  if (env.LLM_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) {
    return {
      mode: 'heuristic' as const,
      provider: 'heuristic',
      model: 'local-extractive',
      configured: false,
      label: 'Gemini not configured — heuristic analysis (labelled)',
      limitation: 'Add GEMINI_API_KEY to backend/.env (server-side only) to enable Gemini analysis.',
    };
  }

  return {
    mode: 'heuristic' as const,
    provider: 'heuristic',
    model: 'local-extractive',
    configured: false,
    label: env.ALLOW_HEURISTIC_AI
      ? 'Local heuristic analysis (no LLM configured)'
      : 'AI disabled — configure an LLM provider',
  };
}
