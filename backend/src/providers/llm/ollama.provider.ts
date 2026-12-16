import { env } from '../../config/env';
import { LLMProvider, LLMCompletionOptions, ProviderError } from './types';

const asText = (value: unknown) => (typeof value === 'string' ? value : '');

export class OllamaProvider implements LLMProvider {
  id = 'ollama';
  available = true;
  get model() {
    return env.OLLAMA_MODEL;
  }

  async complete(options: LLMCompletionOptions): Promise<string> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), env.LLM_TIMEOUT_MS);
    try {
      const response = await fetch(`${env.OLLAMA_BASE_URL.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: env.OLLAMA_MODEL,
          stream: false,
          format: options.json ? 'json' : undefined,
          options: {
            temperature: options.temperature ?? 0.2,
            num_predict: options.maxTokens ?? 2048,
          },
          messages: [
            { role: 'system', content: options.system },
            { role: 'user', content: options.user },
          ],
        }),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        const message =
          response.status === 404
            ? `Ollama model "${env.OLLAMA_MODEL}" is not installed. Run: ollama pull ${env.OLLAMA_MODEL}`
            : `Ollama request failed (${response.status}): ${body.slice(0, 240)}`;
        throw new ProviderError(this.id, message, response.status >= 500 || response.status === 429);
      }

      const data = (await response.json()) as any;
      const content = asText(data?.message?.content).trim();
      if (!content) throw new ProviderError(this.id, 'Ollama returned an empty response.', true);
      return content;
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if ((err as Error)?.name === 'AbortError') {
        throw new ProviderError(this.id, `Ollama request timed out after ${env.LLM_TIMEOUT_MS}ms.`, true);
      }
      const message = err instanceof Error ? err.message : 'Ollama request failed';
      // Connection refused => Ollama not running.
      if (/ECONNREFUSED|fetch failed|ENOTFOUND/i.test(message)) {
        throw new ProviderError(
          this.id,
          'Ollama is not running. Start it with `ollama serve` and install a model (e.g. `ollama pull llama3.2:3b`).',
          true,
        );
      }
      throw new ProviderError(this.id, message, true);
    } finally {
      clearTimeout(timeout);
    }
  }

}

export const ollamaProvider = new OllamaProvider();
