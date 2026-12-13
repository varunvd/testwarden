import Anthropic from '@anthropic-ai/sdk';
import { ANTHROPIC_PRICES, costOf } from './pricing.js';
import {
  LlmError,
  type ContentPart,
  type Effort,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type Usage,
} from './types.js';

/**
 * Server-side refusal fallback: if Claude Sonnet 5.5 declines a request in a category the API
 * can reroute, the same request is answered by the fallback model inside the same call. The
 * call log records when that happened and which model answered.
 */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const DEFAULT_MAX_TOKENS = 32_000;

export interface AnthropicProviderOptions {
  model: string;
  effort: Effort;
  /** Injected in tests. By default the SDK resolves credentials from the environment. */
  client?: Anthropic;
}

export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic';
  readonly model: string;
  private readonly effort: Effort;
  private readonly client: Anthropic;

  constructor(options: AnthropicProviderOptions) {
    this.model = options.model;
    this.effort = options.effort;
    try {
      this.client = options.client ?? new Anthropic();
    } catch (error) {
      throw new LlmError('credentials', CREDENTIALS_HELP, { cause: error });
    }
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const started = performance.now();
    let message: Anthropic.Beta.BetaMessage;
    try {
      // Streaming avoids HTTP timeouts on long generations; finalMessage() collects the result.
      message = await this.client.beta.messages
        .stream({
          model: this.model,
          max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
          betas: [FALLBACK_BETA],
          fallbacks: 'default',
          system: request.system,
          output_config: {
            effort: this.effort,
            ...(request.jsonSchema ? { format: { type: 'json_schema', schema: request.jsonSchema } } : {}),
          },
          messages: [{ role: 'user', content: request.content.map(toContentBlock) }],
        })
        .finalMessage();
    } catch (error) {
      throw translateError(error);
    }

    const usage = toUsage(message.usage);
    return {
      text: message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(''),
      model: message.model,
      stopReason: message.stop_reason ?? 'unknown',
      usage,
      costUsd: costOf(usage, ANTHROPIC_PRICES[message.model]),
      latencyMs: Math.round(performance.now() - started),
      fallbackUsed: (message.usage.iterations ?? []).some((entry) => entry.type === 'fallback_message'),
    };
  }
}

const CREDENTIALS_HELP =
  'No Anthropic credentials found. Set ANTHROPIC_API_KEY (copy .env.example to .env) or sign in with `ant auth login`.';

function toContentBlock(part: ContentPart): Anthropic.Beta.BetaContentBlockParam {
  if (part.type === 'image') {
    return { type: 'image', source: { type: 'base64', media_type: part.mediaType, data: part.base64 } };
  }
  return {
    type: 'text',
    text: part.text,
    ...(part.cacheBreakpoint ? { cache_control: { type: 'ephemeral' as const } } : {}),
  };
}

function toUsage(usage: Anthropic.Beta.BetaUsage): Usage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

function translateError(error: unknown): Error {
  if (
    error instanceof Anthropic.CredentialsError ||
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new LlmError('credentials', `${CREDENTIALS_HELP} (${error.message})`, { cause: error });
  }
  if (error instanceof Anthropic.APIError) {
    return new LlmError(
      'api',
      `Anthropic API error${error.status ? ` ${error.status}` : ''}: ${error.message}`,
      {
        cause: error,
      },
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}
