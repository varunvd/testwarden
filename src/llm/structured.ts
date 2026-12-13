import { z } from 'zod';
import { answerText } from './call-log.js';
import type { PromptDefinition } from './prompt.js';
import type { ContentPart, LlmProvider } from './types.js';

/** One try at a structured answer, kept for the run's record and the report. */
export interface Attempt<T> {
  attempt: number;
  raw: string;
  value?: T;
  /** Why the answer was rejected. Empty for the accepted attempt. */
  problems: string[];
}

export class AttemptsExhausted extends Error {
  constructor(
    readonly purpose: string,
    readonly attempts: Attempt<unknown>[],
  ) {
    const last = attempts.at(-1);
    super(
      `${purpose}: no acceptable answer after ${attempts.length} attempt(s).` +
        (last ? ` Last problems:\n${last.problems.map((p) => `  - ${p}`).join('\n')}` : ''),
    );
    this.name = 'AttemptsExhausted';
  }
}

export interface AskOptions<Input, T> {
  provider: LlmProvider;
  purpose: string;
  prompt: PromptDefinition<Input>;
  input: Input;
  schema: z.ZodType<T>;
  /** Total tries, including the first. Every retry costs a model call, so this stays small. */
  maxAttempts: number;
  /** Deterministic checks of a well-formed answer. Problems are sent back for the next try. */
  check?: (value: T) => string[] | Promise<string[]>;
  /** How the rejected answer is shown on retry. Defaults to its JSON. */
  showPrevious?: (attempt: Attempt<T>) => string;
  /** Called after every attempt, accepted or not. */
  onAttempt?: (attempt: Attempt<T>) => void;
  maxTokens?: number;
}

/**
 * Asks for a JSON answer that must match `schema` and pass `check`. A rejected answer is sent
 * back with the reasons, as a fresh single-turn request whose stable prefix is cached, until
 * an answer passes or `maxAttempts` is used up. The model proposes; these checks decide.
 */
export async function askStructured<Input, T>(
  options: AskOptions<Input, T>,
): Promise<{ value: T; attempts: Attempt<T>[] }> {
  const jsonSchema = jsonSchemaFor(options.schema);
  const base = options.prompt.build(options.input);
  const attempts: Attempt<T>[] = [];

  for (let n = 1; n <= options.maxAttempts; n++) {
    const previous = attempts.at(-1);
    const content = previous ? [...base, retryPart(previous, options.showPrevious)] : base;
    const response = await options.provider.complete({
      purpose: options.purpose,
      prompt: options.prompt.ref,
      system: options.prompt.system,
      content,
      jsonSchema,
      ...(options.maxTokens ? { maxTokens: options.maxTokens } : {}),
    });
    const raw = answerText(response);
    const parsed = parseAnswer(raw, options.schema);
    const attempt: Attempt<T> = parsed.ok
      ? {
          attempt: n,
          raw,
          value: parsed.value,
          problems: options.check ? await options.check(parsed.value) : [],
        }
      : { attempt: n, raw, problems: parsed.problems };
    attempts.push(attempt);
    options.onAttempt?.(attempt);
    if (attempt.value !== undefined && attempt.problems.length === 0)
      return { value: attempt.value, attempts };
  }
  throw new AttemptsExhausted(options.purpose, attempts);
}

export function parseAnswer<T>(
  raw: string,
  schema: z.ZodType<T>,
): { ok: true; value: T } | { ok: false; problems: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, problems: ['The answer is not valid JSON.'] };
  }
  const result = schema.safeParse(json);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    problems: result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
  };
}

function retryPart<T>(previous: Attempt<T>, show?: (attempt: Attempt<T>) => string): ContentPart {
  const shown = previous.value !== undefined && show ? show(previous) : `\`\`\`json\n${previous.raw}\n\`\`\``;
  return {
    type: 'text',
    text: [
      'Your previous answer was rejected by automatic checks.',
      '',
      'Previous answer:',
      shown,
      '',
      'Problems:',
      ...previous.problems.map((p) => `- ${p}`),
      '',
      'Answer again with the complete corrected answer. Fix every problem and keep everything that was not wrong.',
    ].join('\n'),
  };
}

/**
 * JSON Schema for structured output: objects closed, every property required, no $schema key.
 * It describes what the model writes (the schema's input side), before any transform runs.
 * Nullable primitives are written as anyOf rather than a list of types, the documented form.
 */
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  delete json.$schema;
  return typeListsToAnyOf(json) as Record<string, unknown>;
}

function typeListsToAnyOf(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(typeListsToAnyOf);
  if (node === null || typeof node !== 'object') return node;
  const entries = Object.entries(node).map(([key, value]) => [key, typeListsToAnyOf(value)] as const);
  const result: Record<string, unknown> = Object.fromEntries(entries);
  const { type, ...rest } = result;
  if (Array.isArray(type)) {
    return { ...rest, anyOf: type.map((t) => ({ type: t })) };
  }
  return result;
}
