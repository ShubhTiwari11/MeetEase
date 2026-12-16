export interface LLMCompletionOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
}

export interface LLMProvider {
  id: string;
  model: string;
  available: boolean;
  complete(options: LLMCompletionOptions): Promise<string>;
}

export class ProviderError extends Error {
  provider: string;
  retryable: boolean;
  constructor(provider: string, message: string, retryable = true) {
    super(message);
    this.provider = provider;
    this.retryable = retryable;
  }
}
