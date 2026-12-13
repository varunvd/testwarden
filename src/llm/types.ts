/**
 * The model sits behind this small interface. Every call is a single, stateless user turn:
 * retries and repairs restate what they need instead of extending a conversation. That keeps
 * the interface easy to implement for other providers, makes each call reproducible from its
 * log entry, and lets the stable part of the prompt be cached.
 */

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Identifies the prompt that produced a call, e.g. `plan@2#9f3c1a2b` (id, version, content hash). */
export interface PromptRef {
  id: string;
  version: number;
  hash: string;
}

export function formatPromptRef(ref: PromptRef): string {
  return `${ref.id}@${ref.version}#${ref.hash}`;
}

export interface TextPart {
  type: 'text';
  text: string;
  /** Mark the end of the stable part of the prompt, so repeated calls can reuse it from cache. */
  cacheBreakpoint?: boolean;
}

export interface ImagePart {
  type: 'image';
  mediaType: 'image/png' | 'image/jpeg';
  base64: string;
}

export type ContentPart = TextPart | ImagePart;

export interface LlmRequest {
  /** What the call is for, e.g. "plan" or "generate". Used in logs and reports. */
  purpose: string;
  prompt: PromptRef;
  system: string;
  content: ContentPart[];
  /** When set, the response text must be JSON matching this schema. */
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface LlmResponse {
  text: string;
  /** The model that actually answered, which differs from the requested one after a fallback. */
  model: string;
  stopReason: string;
  usage: Usage;
  /** null when the model's price is unknown. */
  costUsd: number | null;
  latencyMs: number;
  fallbackUsed: boolean;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export type LlmErrorKind = 'refusal' | 'truncated' | 'empty' | 'credentials' | 'api';

export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'LlmError';
  }
}

export function emptyUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}
