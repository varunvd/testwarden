import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { diagnose, type Diagnosis } from '../classify/index.js';
import type { Settings } from '../config.js';
import { planFileFor, readPlanFile, type PlanFile } from '../plan/plan-file.js';
import { displayPath, plural, silentProgress, type Progress } from '../progress.js';
import { writeReports, type ReportModel, type Verdict, type WrittenReport } from '../report/index.js';
import { RunDir } from '../run-dir.js';
import { runTest, type RunTimeouts, type TestRun } from '../run/index.js';
import { validateTest, type CheckResult } from '../validate/index.js';
import { reportDiagnosis, reportRun, runFiles, runReportParts, runVerdict } from './outcome.js';

export interface RunRequest {
  testFile: string;
  /** The deployment to test. Defaults to the URL the test was generated against. */
  url?: string;
  timeouts?: Partial<RunTimeouts>;
}

export interface RunSummary {
  verdict: Verdict;
  testFile: string;
  /** The test's plan, if it has one: what it is meant to check. */
  planFile: string | null;
  requirement: string | null;
  title: string;
  url: string;
  /** The validator's checks on the test as it is now; null without a plan to check against. */
  checks: CheckResult[] | null;
  run: TestRun;
  /** What kind of failure it is. Null when the test passed, or there is no plan to judge by. */
  diagnosis: Diagnosis | null;
  runDir: string;
  report: WrittenReport;
  startedAt: string;
  durationMs: number;
}

/** `testwarden run`: checks a test, runs it once against a deployment and writes a report. */
export async function runTestFile(
  request: RunRequest,
  deps: { settings: Settings; progress?: Progress },
): Promise<RunSummary> {
  const progress = deps.progress ?? silentProgress;
  const started = performance.now();
  const startedAt = new Date().toISOString();
  const testFile = path.resolve(request.testFile);
  const code = await readFile(testFile, 'utf8').catch(() => {
    throw new Error(`Cannot read the test file ${request.testFile}`);
  });

  const planFile = planFileFor(testFile);
  let plan: PlanFile | null = null;
  if (await exists(planFile)) {
    plan = await readPlanFile(planFile).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`The plan file ${displayPath(planFile)} is not valid: ${reason}`);
    });
  }
  const url = request.url ?? plan?.url;
  if (!url) {
    throw new Error(
      `No URL to run against. Pass --url, or keep the test's plan file (${displayPath(planFile)}) next to it.`,
    );
  }
  const baseUrl = new URL(url).origin;
  const dir = await RunDir.create(deps.settings.runsDir, `run ${path.basename(testFile, '.spec.ts')}`);
  await dir.write('test.spec.ts', code);

  let checks: CheckResult[] | null = null;
  if (plan) {
    progress.step('Checking the test against its plan');
    checks = (await validateTest(code, { criteria: plan.criteria, steps: plan.steps })).checks;
    const failed = checks.filter((c) => !c.passed);
    if (failed.length === 0) progress.ok(`All ${checks.length} checks pass`);
    else progress.warn(`${plural(failed.length, 'check')} failed: ${failed.map((c) => c.id).join(', ')}`);
  } else {
    progress.warn(`No plan file at ${displayPath(planFile)}, so results are by line, not by criterion`);
  }

  progress.step(`Running ${displayPath(testFile)} against ${baseUrl}`);
  const run = await runTest({
    testFile,
    baseUrl,
    dir: dir.file('run'),
    plan: plan ? { criteria: plan.criteria, steps: plan.steps } : null,
    ...(request.timeouts ? { timeouts: request.timeouts } : {}),
  });
  reportRun(progress, run);

  let diagnosis: Diagnosis | null = null;
  if (run.status !== 'passed' && plan) {
    progress.step('Classifying the failure');
    ({ diagnosis } = await diagnose({ run, code, plan }));
    reportDiagnosis(progress, diagnosis);
  }

  const summary: RunSummary = {
    verdict: runVerdict(run, diagnosis),
    testFile,
    planFile: plan ? planFile : null,
    requirement: plan?.requirement ?? null,
    title: plan?.title ?? path.basename(testFile),
    url: baseUrl,
    checks,
    run,
    diagnosis,
    runDir: dir.path,
    report: { markdown: dir.file('report.md'), html: dir.file('report.html') },
    startedAt,
    durationMs: 0,
  };
  summary.durationMs = Math.round(performance.now() - started);
  summary.report = await writeReports(dir.path, await runReport(summary, code));
  await dir.write('summary.json', summary);
  return summary;
}

async function runReport(summary: RunSummary, code: string): Promise<ReportModel> {
  const { run } = summary;
  return {
    command: 'run',
    title: summary.title,
    verdict: summary.verdict,
    requirement: summary.requirement,
    url: summary.url,
    testFile: summary.testFile,
    startedAt: summary.startedAt,
    durationMs: summary.durationMs,
    ...(await runReportParts(run)),
    diagnosis: summary.diagnosis,
    checks: summary.checks,
    generation: null,
    heal: null,
    usage: null,
    timings: [
      { label: 'The test itself', ms: run.testMs },
      { label: 'Playwright in all, browser start included', ms: run.durationMs },
    ],
    code,
    notes: [],
    files: [
      { label: 'Test', path: summary.testFile },
      ...(summary.planFile ? [{ label: 'Plan', path: summary.planFile }] : []),
      ...runFiles(run),
    ],
  };
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}
