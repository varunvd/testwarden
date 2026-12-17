import type { Settings } from '../config.js';
import { AnthropicProvider } from './anthropic.js';
import type { LlmProvider, LlmRequest, LlmResponse } from './types.js';

/** The configured provider. Adding OpenAI or Gemini means one more class and one more case. */
export function createProvider(settings: Settings): LlmProvider {
  switch (settings.provider) {
    case 'anthropic':
      return new AnthropicProvider({ model: settings.model, effort: settings.effort });
  }
}

/**
 * The configured provider, created on its first call. A command that may end without asking
 * the model, such as heal on a test that passes, then needs no credentials.
 */
export function lazyProvider(settings: Settings): LlmProvider {
  let provider: LlmProvider | undefined;
  return {
    name: settings.provider,
    model: settings.model,
    complete(request: LlmRequest): Promise<LlmResponse> {
      provider ??= createProvider(settings);
      return provider.complete(request);
    },
  };
}
