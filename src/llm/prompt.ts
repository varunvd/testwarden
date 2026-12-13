import { createHash } from 'node:crypto';
import type { ContentPart, PromptRef } from './types.js';

export interface PromptDefinition<Input> {
  id: string;
  /** Bump when the prompt's meaning changes. The hash catches edits that forget to. */
  version: number;
  system: string;
  build(input: Input): ContentPart[];
  ref: PromptRef;
}

/**
 * Defines a versioned prompt. The hash covers the system text and the code that builds the
 * user message, so every logged call can be tied to the exact prompt that produced it.
 */
export function definePrompt<Input>(
  definition: Omit<PromptDefinition<Input>, 'ref'>,
): PromptDefinition<Input> {
  const hash = createHash('sha256')
    .update(definition.system)
    .update(definition.build.toString())
    .digest('hex')
    .slice(0, 8);
  return { ...definition, ref: { id: definition.id, version: definition.version, hash } };
}
