import type { Effort } from './llm/types.js';

export interface Settings {
  provider: 'anthropic';
  model: string;
  effort: Effort;
  /** Generation attempts: the first draft plus repairs after failed checks. */
  maxGenerateAttempts: number;
  /** How many times the planner may rewrite steps that failed on the live app. */
  maxStepRevisions: number;
  /** heal: how many repairs, each followed by a new run, before it gives up. */
  maxHealRounds: number;
  runsDir: string;
}

export const DEFAULT_SETTINGS: Settings = {
  provider: 'anthropic',
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  maxGenerateAttempts: 3,
  maxStepRevisions: 4,
  maxHealRounds: 3,
  runsDir: 'runs',
};

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export function settingsFromEnv(env: NodeJS.ProcessEnv = process.env): Settings {
  const provider = env.TESTWARDEN_PROVIDER ?? DEFAULT_SETTINGS.provider;
  if (provider !== 'anthropic') {
    throw new Error(`TESTWARDEN_PROVIDER must be "anthropic", got "${provider}"`);
  }
  const effort = (env.TESTWARDEN_EFFORT ?? DEFAULT_SETTINGS.effort) as Effort;
  if (!EFFORTS.includes(effort)) {
    throw new Error(`TESTWARDEN_EFFORT must be one of ${EFFORTS.join(', ')}, got "${effort}"`);
  }
  return {
    provider,
    model: env.TESTWARDEN_MODEL ?? DEFAULT_SETTINGS.model,
    effort,
    maxGenerateAttempts: positiveInt(env.TESTWARDEN_MAX_ATTEMPTS, DEFAULT_SETTINGS.maxGenerateAttempts),
    maxStepRevisions: positiveInt(env.TESTWARDEN_MAX_STEP_REVISIONS, DEFAULT_SETTINGS.maxStepRevisions),
    maxHealRounds: positiveInt(env.TESTWARDEN_MAX_HEAL_ROUNDS, DEFAULT_SETTINGS.maxHealRounds),
    runsDir: env.TESTWARDEN_RUNS_DIR ?? DEFAULT_SETTINGS.runsDir,
  };
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 20) {
    throw new Error(`Expected a whole number from 1 to 20, got "${raw}"`);
  }
  return n;
}
