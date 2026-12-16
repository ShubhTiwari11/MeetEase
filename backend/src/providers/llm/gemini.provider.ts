import { env } from '../../config/env';
import { LLMProvider, LLMCompletionOptions, ProviderError } from './types';

const asText = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * Google rotates/retires models for new API keys and occasionally returns 503
 * "high demand" for a specific model. Keep a small ordered fallback list of
 * free-tier text models so one busy model does not disable analysis.
 */
const FALLBACK_MODELS = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-flash-latest'];

export class GeminiProvider implements LLMProvider {
  id = 'gemini';
  available = Boolean(env.GEMINI_API_KEY);
  get model() {
    return env.GEMINI_MODEL;
  }

  private models(): string[] {
    return [...new Set([env.GEMINI_MODEL, ...FALLBACK_MODELS])].filter(Boolean);
  }

  private async request(
    model: string,
    options: LLMCompletionOptions,
    signal: AbortSignal,
  ): Promise<Response> {
    const endpoint = `${env.GEMINI_BASE_URL.replace(/\/$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY as string,
      },
      signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: options.system }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: options.user }],
          },
        ],
        generationConfig: {
          temperature: options.temperature ?? 0.2,
          maxOutputTokens: options.maxTokens ?? 2048,
          ...(options.json ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });
  }

  private toProviderError(status: number, model: string, body: string): ProviderError {
    let message = `Gemini request failed (${status}).`;
    try {
      const parsed = JSON.parse(body);
      const apiMessage = asText(parsed?.error?.message).trim();
      if (apiMessage) message = `Gemini request failed (${status}): ${apiMessage.slice(0, 300)}`;
    } catch {
      if (body) message = `Gemini request failed (${status}): ${body.slice(0, 300)}`;
    }

    if (status === 400 && /api key/i.test(message)) {
      return new ProviderError('gemini', 'Gemini API key is invalid. Check GEMINI_API_KEY in backend/.env.', false);
    }
    if (status === 401 || status === 403) {
      return new ProviderError('gemini', 'Gemini authentication failed. Verify GEMINI_API_KEY in backend/.env.', false);
    }
    if (status === 404 && /model/i.test(message)) {
      return new ProviderError(
        'gemini',
        `Gemini model "${model}" is not available for this API key. Set GEMINI_MODEL in backend/.env to a current model (for example gemini-3.5-flash-lite).`,
        false,
      );
    }
    if (status === 429) {
      return new ProviderError(
        'gemini',
        'Gemini free-tier rate limit/quota reached. Please wait and retry, or use a smaller request.',
        true,
      );
    }
    if (status === 503) {
      return new ProviderError(
        'gemini',
        'Gemini is temporarily overloaded (503 high demand). Please retry in a moment.',
        true,
      );
    }
    return new ProviderError('gemini', message, status >= 500);
  }

  async complete(options: LLMCompletionOptions): Promise<string> {
    if (!env.GEMINI_API_KEY) {
      throw new ProviderError('gemini', 'GEMINI_API_KEY is not configured.', false);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.LLM_TIMEOUT_MS);
    try {
      const models = this.models();
      let lastError: ProviderError | undefined;

      for (let index = 0; index < models.length; index += 1) {
        const model = models[index];
        const response = await this.request(model, options, controller.signal);

        if (!response.ok) {
          const body = await response.text().catch(() => '');
          const error = this.toProviderError(response.status, model, body);
          // A retired model or a busy model should not fail the whole request
          // while another free-tier model can still answer.
          const canFallBack = (response.status === 404 || response.status === 503) && index < models.length - 1;
          if (canFallBack) {
            lastError = error;
            continue;
          }
          throw error;
        }

        const data = (await response.json()) as any;
        const parts = data?.candidates?.[0]?.content?.parts;
        const text = Array.isArray(parts)
          ? parts.map((p: any) => asText(p?.text)).join('').trim()
          : '';
        if (!text) {
          const blockReason = asText(data?.promptFeedback?.blockReason) || asText(data?.candidates?.[0]?.finishReason);
          if (blockReason) {
            throw new ProviderError('gemini', `Gemini returned no content (${blockReason}).`, false);
          }
          throw new ProviderError('gemini', 'Gemini returned an empty response.', true);
        }
        return text;
      }

      throw lastError ?? new ProviderError('gemini', 'Gemini request failed.', true);
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if ((err as Error)?.name === 'AbortError') {
        throw new ProviderError('gemini', `Gemini request timed out after ${env.LLM_TIMEOUT_MS}ms.`, true);
      }
      const message = err instanceof Error ? err.message : 'Gemini request failed';
      throw new ProviderError('gemini', message, true);
    } finally {
      clearTimeout(timeout);
    }
  }
}

export const geminiProvider = new GeminiProvider();
