import path from 'node:path';
import type { Locator, Page } from 'playwright';
import { renumberSteps, type Step } from '../plan/schema.js';
import { capturePage, type PageSnapshot } from './snapshot.js';
import { locate, stepCode } from './target.js';

export interface StepOutcome {
  step: Step;
  ok: boolean;
  error?: string;
  /** The step as test source, e.g. await page.getByRole('button', { name: 'Add to cart' }).click(); */
  code: string;
  /** The page after the step, or where it failed. */
  snapshot: PageSnapshot;
}

export interface StepRunOptions {
  baseUrl: string;
  actionTimeoutMs?: number;
  screenshotsDir?: string;
}

class StepError extends Error {}

/**
 * Performs one planned step on the live app, the way the finished test will: same locator,
 * same strictness. A locator that matches nothing or more than one element fails here, before
 * any test is written, with a message the planner can act on.
 */
export async function runStep(page: Page, step: Step, options: StepRunOptions): Promise<StepOutcome> {
  const timeout = options.actionTimeoutMs ?? 3_000;
  const code = stepCode(step);
  const capture = async () =>
    capturePage(page, {
      ...(options.screenshotsDir
        ? { screenshotFile: path.join(options.screenshotsDir, `${step.id}.png`) }
        : {}),
    });

  try {
    if (step.action === 'goto') {
      const response = await page.goto(new URL(step.path ?? '/', options.baseUrl).toString(), {
        timeout: 15_000,
      });
      if (response && response.status() >= 400) {
        throw new StepError(`Opening ${step.path} returned HTTP ${response.status()}.`);
      }
    } else {
      if (!step.target) throw new StepError('This step has no target.');
      const locator = locate(page, step.target);
      const count = await countMatches(locator, timeout);
      if (count === 0) throw new StepError('Nothing on the page matches this locator.');
      if (count > 1) {
        throw new StepError(
          `This locator matches ${count} elements. Make it specific: an exact name, or a container to search within.`,
        );
      }
      await perform(locator, step, timeout);
    }
    await settle(page);
    return { step, ok: true, code, snapshot: await capture() };
  } catch (error) {
    await settle(page);
    return {
      step,
      ok: false,
      error: error instanceof StepError ? error.message : `${step.action} failed: ${summarizeError(error)}`,
      code,
      snapshot: await capture(),
    };
  }
}

async function perform(locator: Locator, step: Step, timeout: number): Promise<void> {
  switch (step.action) {
    case 'click':
      return locator.click({ timeout });
    case 'fill':
      return locator.fill(step.value ?? '', { timeout });
    case 'select':
      await locator.selectOption(step.value ?? '', { timeout });
      return;
    case 'check':
      return locator.check({ timeout });
    case 'uncheck':
      return locator.uncheck({ timeout });
    case 'press':
      return locator.press(step.value ?? 'Enter', { timeout });
    case 'goto':
      throw new StepError('goto has no target');
  }
}

async function countMatches(locator: Locator, timeout: number): Promise<number> {
  await locator
    .first()
    .waitFor({ state: 'attached', timeout })
    .catch(() => undefined);
  return locator.count();
}

/** Lets navigation and form posts finish before the page is captured. Exploration only. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('load').catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
}

function summarizeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('Call log') && !line.startsWith('- '))
    .slice(0, 2)
    .join(' ');
}

export interface PageSource {
  /** A page in a new browser context: no cookies, no storage, nothing left from an earlier walk. */
  freshPage(): Promise<Page>;
}

export interface WalkResult {
  ok: boolean;
  /** The steps as last walked, numbered S1..Sn. */
  steps: Step[];
  /** Outcomes of the last walk, up to and including the failed step if it failed. */
  outcomes: StepOutcome[];
  revisions: number;
  failure?: StepOutcome;
}

export type Reviser = (context: {
  verified: StepOutcome[];
  failed: StepOutcome;
  remaining: Step[];
}) => Promise<Step[]>;

/**
 * Walks the plan's steps on the live app. When a step fails, the planner sees the page as it
 * is and rewrites the steps from that point, and the walk starts again from a clean browser,
 * so the steps that are finally kept have all passed together in one run. Bounded by
 * `maxRevisions`. Criteria are never revised here: exploration may change how the test gets
 * somewhere, not what it checks.
 */
export async function walkSteps(
  source: PageSource,
  initialSteps: readonly Step[],
  options: StepRunOptions & {
    maxRevisions: number;
    revise: Reviser;
    onStep?: (outcome: StepOutcome) => void;
  },
): Promise<WalkResult> {
  let steps = renumberSteps(initialSteps);
  let revisions = 0;

  for (;;) {
    const page = await source.freshPage();
    const outcomes: StepOutcome[] = [];
    let failed: StepOutcome | undefined;
    for (const step of steps) {
      const outcome = await runStep(page, step, options);
      outcomes.push(outcome);
      options.onStep?.(outcome);
      if (!outcome.ok) {
        failed = outcome;
        break;
      }
    }
    if (!failed) return { ok: true, steps, outcomes, revisions };
    if (revisions >= options.maxRevisions) return { ok: false, steps, outcomes, revisions, failure: failed };

    revisions++;
    const verified = outcomes.slice(0, -1);
    const replacement = await options.revise({ verified, failed, remaining: steps.slice(verified.length) });
    steps = renumberSteps([...steps.slice(0, verified.length), ...replacement]);
  }
}
