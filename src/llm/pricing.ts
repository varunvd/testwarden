import type { Usage } from './types.js';

/** US dollars per million tokens. Cache writes are the 5-minute TTL rate. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * Anthropic first-party API list prices. Only models whose four rates are confirmed are listed;
 * any other model still works, but its cost is reported as unknown rather than guessed.
 * claude-sonnet-5 is here because it is where a refused claude-sonnet-5-5 request falls back to.
 */
export const ANTHROPIC_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};

export function costOf(usage: Usage, price: ModelPrice | undefined): number | null {
  if (!price) return null;
  const perToken = (dollarsPerMillion: number) => dollarsPerMillion / 1_000_000;
  return (
    usage.inputTokens * perToken(price.input) +
    usage.outputTokens * perToken(price.output) +
    usage.cacheReadTokens * perToken(price.cacheRead) +
    usage.cacheWriteTokens * perToken(price.cacheWrite)
  );
}
