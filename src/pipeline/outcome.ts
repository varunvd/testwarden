import { readFile } from 'node:fs/promises';
import { CLASS_LABEL, type Diagnosis } from '../classify/index.js';
import { displayPath, type Progress } from '../progress.js';
import { formatMs, type ReportFile, type ReportModel, type Verdict } from '../report/index.js';
import { failurePlace, type TestRun } from '../run/index.js';

// What a test run means for the person reading the output: the verdict, the progress lines and
// the parts of a report that come from the run. Shared by `generate` and `run`.

/** The verdict on one run, naming the kind of failure once it has been classified. */
export function runVerdict(run: TestRun, diagnosis: Diagnosis | null = null): Verdict {
  const failure = run.failure;
  if (run.status === 'passed') {
    const met = run.criteria.filter((c) => c.status === 'passed').length;
    const criteria =
      run.criteria.length > 0 ? `: ${met} of ${run.criteria.length} acceptance criteria met` : '';
    return { outcome: 'passed', headline: `Passes on ${run.baseUrl}${criteria}.` };
  }
  const place = failure ? failurePlace(failure) : '';
  if (diagnosis) {
    return {
      outcome: run.status === 'error' || diagnosis.class === 'ENV_ERROR' ? 'error' : 'failed',
      class: diagnosis.class,
      headline: `${CLASS_LABEL[diagnosis.class]} at ${place || 'the start'} on ${run.baseUrl}: ${diagnosis.summary}`,
    };
  }
  if (run.status === 'error' || !failure) {
    return { outcome: 'error', headline: failure?.summary ?? 'The test could not run.' };
  }
  return {
    outcome: 'failed',
    headline: `Fails on ${run.baseUrl}${place ? ` at ${place}` : ''}: ${failure.summary}`,
  };
}

/** Prints how each step and criterion went. The verdict itself is the caller's to print. */
export function reportRun(progress: Progress, run: TestRun): void {
  const mark = { passed: '✓', failed: '✗', 'not-run': '–' } as const;
  for (const step of run.steps) {
    const time = step.durationMs === null ? '' : `  ${step.durationMs} ms`;
    progress.detail(
      `${mark[step.status]} ${step.id} ${step.code}${step.status === 'not-run' ? '  (not reached)' : time}`,
    );
  }
  for (const c of run.criteria) {
    progress.detail(
      `${mark[c.status]} ${c.id} ${c.description}${c.status === 'not-run' ? '  (not reached)' : ''}`,
    );
  }
  if (run.status === 'passed') progress.ok(`Passed in ${formatMs(run.testMs)}`);
  else if (run.status === 'error' || !run.failure) progress.fail('Could not run the test');
  else progress.fail(`Failed at ${failurePlace(run.failure) || 'the start'}`);
}

/** Prints the kind of failure and the facts behind it. */
export function reportDiagnosis(progress: Progress, diagnosis: Diagnosis): void {
  const say = diagnosis.class === 'TEST_BUG' && diagnosis.repair ? progress.warn : progress.fail;
  say(`${CLASS_LABEL[diagnosis.class]}: ${diagnosis.summary}`);
  for (const fact of diagnosis.evidence) progress.detail(fact);
}

/** The parts of a report that come from a run. */
export async function runReportParts(
  run: TestRun,
): Promise<Pick<ReportModel, 'criteria' | 'steps' | 'failure' | 'moreErrors' | 'screenshot' | 'snapshot'>> {
  const yaml = run.snapshot ? await readFile(run.snapshot.file, 'utf8').catch(() => null) : null;
  return {
    criteria: run.criteria.map((c) => ({
      id: c.id,
      description: c.description,
      expectedValues: c.expectedValues,
      status: c.status,
    })),
    steps: run.steps.map((s) => ({
      id: s.id,
      intent: s.intent,
      code: s.code,
      status: s.status,
      durationMs: s.durationMs,
    })),
    failure: run.failure ? { ...run.failure, place: failurePlace(run.failure) } : null,
    moreErrors: run.moreErrors,
    screenshot: run.files.screenshot,
    snapshot: run.snapshot && yaml ? { scope: run.snapshot.scope, yaml: yaml.trimEnd() } : null,
  };
}

/** The run's own files, for a report's file list. */
export function runFiles(run: TestRun): ReportFile[] {
  const files: ReportFile[] = [];
  if (run.files.trace) {
    files.push({
      label: 'Trace',
      path: run.files.trace,
      hint: `npx playwright show-trace ${displayPath(run.files.trace)}`,
    });
  }
  if (run.snapshot) files.push({ label: 'Accessibility tree at the failure', path: run.snapshot.file });
  files.push({ label: 'Playwright output', path: run.files.log });
  return files;
}

export function criteriaSummary(run: TestRun): string {
  if (run.criteria.length === 0) return 'no criteria';
  return run.criteria.map((c) => `${c.id} ${c.status === 'not-run' ? 'not reached' : c.status}`).join(', ');
}

export function stepsSummary(run: TestRun): string {
  const passed = run.steps.filter((s) => s.status === 'passed').length;
  return `${passed} of ${run.steps.length} passed`;
}
