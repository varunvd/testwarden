import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { analyzeRun, type Analysis, type Failure, type PlanContext } from './analyze.js';
import { snapshotFrom, type FailureSnapshot } from './failure.js';
import type { RawRun } from './raw.js';
import { runPlaywright, type RunTimeouts } from './runner.js';

export type { Analysis, CriterionResult, Failure, Outcome, PlanContext, StepResult } from './analyze.js';
export type { FailureKind, FailureSnapshot } from './failure.js';
export { DEFAULT_TIMEOUTS, type RunTimeouts } from './runner.js';

export interface TestRun extends Analysis {
  testFile: string;
  baseUrl: string;
  startedAt: string;
  /** The whole Playwright process, browser start included. */
  durationMs: number;
  files: {
    dir: string;
    log: string;
    /** The page when the test ended: at the failure, or after the last step. */
    screenshot: string | null;
    /** Playwright's trace: every action with DOM snapshots. Open with `npx playwright show-trace`. */
    trace: string | null;
  };
  /** The accessibility tree when the test failed, saved as snapshot-at-failure.aria.yaml. */
  snapshot: (Pick<FailureSnapshot, 'scope'> & { file: string }) | null;
}

export interface RunTestOptions {
  testFile: string;
  baseUrl: string;
  /** Where everything from this run is written. */
  dir: string;
  /** The test's plan, to report results by step and criterion. */
  plan: PlanContext | null;
  timeouts?: Partial<RunTimeouts>;
}

/** Runs a test once with Playwright and reports what happened, step by step and criterion by criterion. */
export async function runTest(options: RunTestOptions): Promise<TestRun> {
  const code = await readFile(options.testFile, 'utf8');
  const startedAt = new Date().toISOString();
  const playwright = await runPlaywright(options);
  const raw: RawRun = playwright.raw ?? {
    status: 'failed',
    durationMs: 0,
    tests: [],
    loadErrors: [
      {
        message: `Playwright stopped without a result (exit code ${playwright.exitCode}). The end of its output:\n${tail(await readFile(playwright.files.log, 'utf8'))}`,
      },
    ],
  };
  const analysis = analyzeRun(raw, code, options.plan);

  const attachments = raw.tests[0]?.attachments ?? [];
  const attached = (name: string) => attachments.findLast((a) => a.name === name && a.path)?.path ?? null;
  let snapshot: TestRun['snapshot'] = null;
  const errorContext = attached('error-context');
  const found = errorContext ? snapshotFrom(await readFile(errorContext, 'utf8').catch(() => '')) : undefined;
  if (found) {
    snapshot = { scope: found.scope, file: path.join(options.dir, 'snapshot-at-failure.aria.yaml') };
    await writeFile(snapshot.file, `${found.yaml}\n`);
  }

  // Playwright files them under a long per-test folder; keep them where people will look.
  const screenshot = await keep(attached('screenshot'), path.join(options.dir, 'screenshot.png'));
  const trace = await keep(attached('trace'), path.join(options.dir, 'trace.zip'));

  const run: TestRun = {
    ...analysis,
    testFile: path.resolve(options.testFile),
    baseUrl: options.baseUrl,
    startedAt,
    durationMs: playwright.durationMs,
    files: {
      dir: options.dir,
      log: playwright.files.log,
      screenshot,
      trace,
    },
    snapshot,
  };
  await writeFile(path.join(options.dir, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
  return run;
}

/** Where a failure happened, for people: "AC-1 (line 19)", "S3 (line 11)" or "line 7". */
export function failurePlace(failure: Failure): string {
  const line = failure.line === null ? '' : `line ${failure.line}`;
  const id = failure.criterionId ?? failure.stepId;
  if (id) return line ? `${id} (${line})` : id;
  return line;
}

/** Moves a file Playwright attached to the run folder; null if the file is not there. */
async function keep(file: string | null, target: string): Promise<string | null> {
  if (!file) return null;
  try {
    await rename(file, target);
  } catch {
    // rename cannot cross drives, so copy instead. If that fails too, the file is gone.
    const copied = await copyFile(file, target).then(
      () => true,
      () => false,
    );
    if (!copied) return null;
  }
  return target;
}

function tail(text: string, lines = 15): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}
