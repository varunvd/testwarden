import { AttemptsExhausted, askStructured, type Attempt } from '../llm/structured.js';
import type { LlmProvider } from '../llm/types.js';
import { describeFindings, validateTest, type Validation } from '../validate/index.js';
import { GENERATE_PROMPT, GeneratedTestSchema, type GenerateInput, type GeneratedTest } from './prompt.js';

export interface GenerationAttempt {
  attempt: number;
  /** The candidate test, when the answer was well-formed. */
  code?: string;
  validation?: Validation;
  /** Why it was rejected: failed checks, or a malformed answer. Empty when accepted. */
  problems: string[];
}

export interface Generation {
  ok: boolean;
  code?: string;
  notes: string[];
  attempts: GenerationAttempt[];
}

/**
 * Asks for a test, validates it, and sends failures back with line-level findings until it
 * passes every check or `maxAttempts` is used up. Nothing unvalidated leaves this function.
 */
export async function generateTest(
  provider: LlmProvider,
  input: GenerateInput,
  options: { maxAttempts: number; onAttempt?: (attempt: GenerationAttempt) => void },
): Promise<Generation> {
  const context = { criteria: input.criteria, steps: input.outcomes.map((o) => o.step) };
  const attempts: GenerationAttempt[] = [];
  let lastValidation: Validation | undefined;

  const onAttempt = (attempt: Attempt<GeneratedTest>) => {
    const recorded: GenerationAttempt =
      attempt.value === undefined
        ? { attempt: attempt.attempt, problems: attempt.problems }
        : {
            attempt: attempt.attempt,
            code: attempt.value.code,
            problems: attempt.problems,
            ...(lastValidation ? { validation: lastValidation } : {}),
          };
    lastValidation = undefined;
    attempts.push(recorded);
    options.onAttempt?.(recorded);
  };

  try {
    const { value } = await askStructured({
      provider,
      purpose: 'generate',
      prompt: GENERATE_PROMPT,
      input,
      schema: GeneratedTestSchema.transform((answer) => ({ ...answer, code: stripFence(answer.code) })),
      maxAttempts: options.maxAttempts,
      check: async (answer) => {
        lastValidation = await validateTest(answer.code, context);
        const errors = lastValidation.findings.filter((f) => f.severity === 'error');
        return describeFindings(errors, answer.code);
      },
      showPrevious: (attempt) => `\`\`\`ts\n${attempt.value?.code ?? attempt.raw}\n\`\`\``,
      onAttempt,
    });
    return { ok: true, code: value.code, notes: value.notes, attempts };
  } catch (error) {
    if (error instanceof AttemptsExhausted) return { ok: false, notes: [], attempts };
    throw error;
  }
}

/** Removes a Markdown code fence around the file, which models sometimes add inside JSON. */
export function stripFence(code: string): string {
  const match = /^\s*```[a-zA-Z]*\n([\s\S]*?)\n```\s*$/.exec(code);
  return `${(match?.[1] ?? code).trimEnd()}\n`;
}
