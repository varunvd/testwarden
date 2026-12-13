import type { StepOutcome } from '../explore/walk.js';
import { askStructured, type Attempt } from '../llm/structured.js';
import type { LlmProvider } from '../llm/types.js';
import { PLAN_PROMPT, REVISE_PROMPT, type PlanInput } from './prompts.js';
import {
  PlanSchema,
  StepRevisionSchema,
  planProblems,
  renumberSteps,
  stepProblems,
  type Criterion,
  type Plan,
  type Step,
} from './schema.js';

/** Schema or consistency problems in a plan get this many tries in total. */
const PLAN_ATTEMPTS = 2;

export async function draftPlan(
  provider: LlmProvider,
  input: PlanInput,
): Promise<{ plan: Plan; attempts: Attempt<Plan>[] }> {
  const { value, attempts } = await askStructured({
    provider,
    purpose: 'plan',
    prompt: PLAN_PROMPT,
    input,
    schema: PlanSchema,
    maxAttempts: PLAN_ATTEMPTS,
    check: (plan) => planProblems(plan),
  });
  return { plan: { ...value, steps: renumberSteps(value.steps) }, attempts };
}

export async function reviseSteps(
  provider: LlmProvider,
  context: {
    requirement: string;
    criteria: Criterion[];
    verified: StepOutcome[];
    failed: StepOutcome;
    remaining: Step[];
  },
): Promise<Step[]> {
  const criterionIds = new Set(context.criteria.map((c) => c.id));
  const alreadyChecked = new Set(context.verified.flatMap((o) => o.step.checks));

  const { value } = await askStructured({
    provider,
    purpose: 'revise-steps',
    prompt: REVISE_PROMPT,
    input: {
      requirement: context.requirement,
      criteria: context.criteria,
      verified: context.verified.map((o) => ({ step: o.step, code: o.code })),
      failed: {
        step: context.failed.step,
        code: context.failed.code,
        error: context.failed.error ?? 'unknown error',
        page: context.failed.snapshot,
      },
      remaining: context.remaining,
    },
    schema: StepRevisionSchema,
    maxAttempts: PLAN_ATTEMPTS,
    check: (revision) => {
      const problems = stepProblems(revision.steps, criterionIds, { requireLeadingGoto: false });
      const checked = new Set([...alreadyChecked, ...revision.steps.flatMap((s) => s.checks)]);
      for (const id of criterionIds) {
        if (!checked.has(id)) problems.push(`No step checks ${id} any more. Keep every criterion checked.`);
      }
      return problems;
    },
  });
  return value.steps;
}
