import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Settings } from '../config.js';
import { ExplorerBrowser } from '../explore/browser.js';
import { capturePage, needsScreenshot, type PageSnapshot } from '../explore/snapshot.js';
import { walkSteps } from '../explore/walk.js';
import { generateTest, type GenerationAttempt } from '../generate/generator.js';
import { CallLog, LoggedProvider, type CallTotals } from '../llm/call-log.js';
import type { ImagePart, LlmProvider } from '../llm/types.js';
import { planFileFor, type PlanFile } from '../plan/plan-file.js';
import { draftPlan, reviseSteps } from '../plan/planner.js';
import type { Plan } from '../plan/schema.js';
import { displayPath, plural, silentProgress, type Progress } from '../progress.js';
import { RunDir, slugify } from '../run-dir.js';
import type { CheckResult } from '../validate/index.js';

export interface GenerateRequest {
  requirement: string;
  /** Where the application starts. Its origin becomes the test's baseURL. */
  url: string;
  /** Directory for the test and its plan file. */
  outDir: string;
  /** File name without extension. Defaults to a slug of the plan's title. */
  name?: string;
}

export type Stage = 'explore' | 'plan' | 'walk' | 'generate';

export interface GenerateSummary {
  status: 'generated' | 'failed';
  failedStage?: Stage;
  reason?: string;
  requirement: string;
  url: string;
  runDir: string;
  testFile?: string;
  planFile?: string;
  plan?: Plan;
  planAttempts: number;
  stepRevisions: number;
  attempts: { attempt: number; passed: boolean; problems: string[] }[];
  checks?: CheckResult[];
  notes: string[];
  model: string;
  calls: CallTotals & { byPurpose: Record<string, CallTotals> };
  startedAt: string;
  durationMs: number;
}

/**
 * explore → plan → walk the steps on the live app → generate → validate, with every model
 * call logged and every intermediate result written to the run directory.
 */
export async function generate(
  request: GenerateRequest,
  deps: { settings: Settings; provider: LlmProvider; progress?: Progress },
): Promise<GenerateSummary> {
  const { settings } = deps;
  const progress = deps.progress ?? silentProgress;
  const started = performance.now();
  const origin = new URL(request.url).origin;
  const run = await RunDir.create(settings.runsDir, request.requirement);
  const log = new CallLog(run.path);
  const provider = new LoggedProvider(deps.provider, log);
  await run.write('requirement.md', `${request.requirement}\n`);

  const summary: GenerateSummary = {
    status: 'failed',
    requirement: request.requirement,
    url: request.url,
    runDir: run.path,
    planAttempts: 0,
    stepRevisions: 0,
    attempts: [],
    notes: [],
    model: deps.provider.model,
    calls: { ...log.totals(), byPurpose: {} },
    startedAt: new Date().toISOString(),
    durationMs: 0,
  };
  const finish = async (patch: Partial<GenerateSummary>): Promise<GenerateSummary> => {
    Object.assign(summary, patch, {
      calls: { ...log.totals(), byPurpose: totalsByPurpose(log) },
      durationMs: Math.round(performance.now() - started),
    });
    if (summary.reason) progress.fail(summary.reason);
    await run.write('summary.json', summary);
    return summary;
  };
  const failed = (stage: Stage, error: unknown) =>
    finish({ failedStage: stage, reason: error instanceof Error ? error.message : String(error) });

  const browser = await ExplorerBrowser.launch();
  try {
    progress.step(`Exploring ${request.url}`);
    let start: PageSnapshot;
    try {
      const page = await browser.freshPage();
      const response = await page.goto(request.url, { timeout: 15_000 });
      if (response && response.status() >= 400) throw new Error(`it answered HTTP ${response.status()}`);
      start = await capturePage(page, { screenshotFile: run.file('start.png') });
      await run.write('start.aria.yaml', start.aria);
    } catch (error) {
      return failed('explore', new Error(`Could not open ${request.url}: ${firstLine(error)}`));
    }
    progress.ok(
      `Captured the accessibility tree of "${start.title}" (${start.aria.split('\n').length} lines)`,
    );

    progress.step('Planning acceptance criteria and steps');
    let plan: Plan;
    try {
      const screenshot =
        needsScreenshot(start.aria) && start.screenshotFile
          ? await imagePart(start.screenshotFile)
          : undefined;
      const drafted = await draftPlan(provider, {
        requirement: request.requirement,
        start,
        ...(screenshot ? { screenshot } : {}),
      });
      plan = drafted.plan;
      summary.planAttempts = drafted.attempts.length;
      await run.write('plan.draft.json', plan);
    } catch (error) {
      return failed('plan', error);
    }
    progress.ok(
      `${plural(plan.criteria.length, 'acceptance criterion', 'acceptance criteria')}, ${plural(plan.steps.length, 'step')}`,
    );
    for (const c of plan.criteria) progress.detail(`${c.id} ${c.description}`);

    progress.step('Trying the steps on the live application');
    await mkdir(run.file('steps'), { recursive: true });
    let walk;
    try {
      walk = await walkSteps(browser, plan.steps, {
        baseUrl: origin,
        maxRevisions: settings.maxStepRevisions,
        screenshotsDir: run.file('steps'),
        onStep: (o) =>
          progress.detail(`${o.ok ? '✓' : '✗'} ${o.step.id} ${o.code}${o.error ? `  (${o.error})` : ''}`),
        revise: async (context) => {
          progress.warn(`${context.failed.step.id} failed, asking for revised steps`);
          return reviseSteps(provider, {
            requirement: request.requirement,
            criteria: plan.criteria,
            ...context,
          });
        },
      });
    } catch (error) {
      return failed('walk', error);
    }
    summary.stepRevisions = walk.revisions;
    await run.write(
      'walk.json',
      walk.outcomes.map((o) => ({
        ...o.step,
        code: o.code,
        ok: o.ok,
        error: o.error ?? null,
        page: o.snapshot.path,
      })),
    );
    for (const o of walk.outcomes) await run.write(`steps/${o.step.id}.aria.yaml`, o.snapshot.aria);
    if (!walk.ok) {
      const failure = walk.failure;
      return finish({
        failedStage: 'walk',
        reason: `Step ${failure?.step.id} still failed after ${plural(walk.revisions, 'revision')}: ${failure?.error ?? 'unknown error'}`,
      });
    }
    plan = { ...plan, steps: walk.steps };
    summary.plan = plan;
    await run.write('plan.json', plan);
    progress.ok(
      `All ${plural(walk.steps.length, 'step')} work on the live application` +
        (walk.revisions > 0 ? ` after ${plural(walk.revisions, 'revision')}` : ''),
    );

    progress.step('Writing the test');
    const generation = await generateTest(
      provider,
      {
        requirement: request.requirement,
        title: plan.title,
        criteria: plan.criteria,
        outcomes: walk.outcomes,
      },
      { maxAttempts: settings.maxGenerateAttempts, onAttempt: (a) => reportAttempt(progress, a) },
    ).catch((error: unknown) => error as Error);
    if (generation instanceof Error) return failed('generate', generation);

    summary.attempts = generation.attempts.map((a) => ({
      attempt: a.attempt,
      passed: a.problems.length === 0,
      problems: a.problems,
    }));
    for (const a of generation.attempts) {
      if (a.code) await run.write(`attempts/${a.attempt}.spec.ts`, a.code);
      await run.write(`attempts/${a.attempt}.findings.json`, a.validation?.findings ?? a.problems);
    }
    const last = generation.attempts.at(-1);
    if (last?.validation) summary.checks = last.validation.checks;
    if (!generation.ok || !generation.code) {
      return finish({
        failedStage: 'generate',
        reason: `No test passed validation in ${plural(generation.attempts.length, 'attempt')}. See ${displayPath(run.file('attempts'))}`,
      });
    }

    await mkdir(request.outDir, { recursive: true });
    const name = await freeName(request.outDir, request.name ?? slugify(plan.title));
    const testFile = path.resolve(request.outDir, `${name}.spec.ts`);
    const planFile = planFileFor(testFile);
    const saved: PlanFile = {
      testwarden: 1,
      requirement: request.requirement,
      url: request.url,
      title: plan.title,
      criteria: plan.criteria,
      steps: plan.steps,
      notes: [...plan.notes, ...generation.notes],
      generated: { at: new Date().toISOString(), model: deps.provider.model, run: run.path },
    };
    await writeFile(testFile, generation.code);
    await writeFile(planFile, `${JSON.stringify(saved, null, 2)}\n`);
    await run.write('test.spec.ts', generation.code);
    progress.ok(`Wrote ${displayPath(testFile)}`);
    return finish({ status: 'generated', testFile, planFile, notes: saved.notes });
  } finally {
    await browser.close();
  }
}

function reportAttempt(progress: Progress, attempt: GenerationAttempt): void {
  if (attempt.problems.length === 0) {
    const checks = attempt.validation?.checks.length ?? 0;
    progress.ok(`Attempt ${attempt.attempt} passed all ${checks} checks`);
    return;
  }
  const failedChecks = attempt.validation?.checks.filter((c) => !c.passed).map((c) => c.id) ?? [
    'answer format',
  ];
  progress.warn(`Attempt ${attempt.attempt} failed: ${failedChecks.join(', ')}`);
  for (const problem of attempt.problems.slice(0, 5)) progress.detail(problem.split('\n')[0] ?? problem);
}

function totalsByPurpose(log: CallLog): Record<string, CallTotals> {
  const purposes = [...new Set(log.records.map((r) => r.purpose))];
  return Object.fromEntries(purposes.map((p) => [p, log.totals((r) => r.purpose === p)]));
}

async function imagePart(file: string): Promise<ImagePart> {
  return { type: 'image', mediaType: 'image/png', base64: (await readFile(file)).toString('base64') };
}

/** `name`, or `name-2`, `name-3`... so an existing test is never overwritten. */
async function freeName(dir: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${name}-${n}`;
    const exists = await access(path.join(dir, `${candidate}.spec.ts`)).then(
      () => true,
      () => false,
    );
    if (!exists) return candidate;
  }
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split('\n')[0] ?? text;
}
