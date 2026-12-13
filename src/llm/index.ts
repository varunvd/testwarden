import type { Settings } from '../config.js';
import { AnthropicProvider } from './anthropic.js';
import type { LlmProvider } from './types.js';

/** The configured provider. Adding OpenAI or Gemini means one more class and one more case. */
export function createProvider(settings: Settings): LlmProvider {
  switch (settings.provider) {
    case 'anthropic':
      return new AnthropicProvider({ model: settings.model, effort: settings.effort });
  }
}
