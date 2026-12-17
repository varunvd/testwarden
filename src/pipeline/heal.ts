import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertionAt, CLASS_LABEL, diagnose, type Diagnosis, type Evidence } from '../classify/index.js';
import type { Settings } from '../config.js';
import { ExplorerBrowser } from '../explore/browser.js';
import { stepCode, targetCode } from '../explore/target.js';
import { walkSteps } from '../explore/walk.js';
import { unifiedDiff } from '../heal/diff.js';
import { guardAssertions, type GuardResult } from '../heal/guard.js';
import { assertionSubjectCode, patchAssertionSubject, patchSteps } from '../heal/patch.js';
import { NoRepair, proposeAssertionTarget, proposeStepRepair } from '../heal/repair.js';
import { CallLog, LoggedProvider, type CallTotals } from '../llm/call-log.js';
import type { LlmProvider } from '../llm/types.js';
import { planFileFor, readPlanFile, writePlanFile, type PlanFile } from '../plan/plan-file.js';
import type { Step } from '../plan/schema.js';
import { displayPath, plural, silentProgress, type Progress } from '../progress.js';
import {
  writeReports,
  type ReportFile,
  type ReportModel,
  type Verdict,
  type WrittenReport,
} from '../report/index.js';
import { RunDir } from '../run-dir.js';
import { failurePlace, runTest, type RunTimeouts, type TestRun } from '../run/index.js';
import { validateTest, type CheckResult, type Validation } from '../validate/index.js';
import { reportDiagnosis, reportRun, runFiles, runReportParts, runVerdict } from './outcome.js';

/** Tries per model question; a rejected answer is sent back once with the reasons. */
const REPAIR_ATTEMPTS = 2;

export interface HealRequest {
  testFile: string;
  /** The deployment to heal against. Defaults to the URL in the plan file. */
  url?: string;
  /** Write the repaired test and plan over the originals. Default true. */
  write?: boolean;
  timeouts?: Partial<RunTimeouts>;
}

export interface Repair {
  kind: 'step-locator' | 'assertion-locator';
  /** The step (S3) or criterion (AC-1) whose element is now found another way. */
  id: string;
  intent: string;
  before: string;
  after: string;
  /** The line of the page snapshot the model cited for the element. */
  evidence: string;
}

export interface HealRound {
  round: number;
  status: TestRun['status'];
  /** Where the run stopped, e.g. "S3 (line 11)". Empty when it passed. */
  place: string;
  diagnosis: Diagnosis | null;
  repairs: Repair[];
  /** One sentence for the report. */
  result: string;
}

export interface HealSummary {
  verdict: Verdict;
  testFile: string;
  planFile: string;
  requirement: string;
  title: string;
  url: string;
  rounds: HealRound[];
  /** What kind of failure the test still has; null once it passes. */
  diagnosis: Diagnosis | null;
  repairs: Repair[];
  /** The original test compared with the repaired one, or with the repair that was refused. */
  guard: GuardResult | null;
  checks: CheckResult[] | null;
  /** The file the repaired test was written to; null if the original was left alone. */
  written: string | null;
  diff: string | null;
  run: TestRun;
  model: string;
  calls: CallTotals & { byPurpose: Record<string, CallTotals> };
  runDir: string;
  report: WrittenReport;
  startedAt: string;
  durationMs: number;
  stageMs: Record<Stage, number>;
}

type Stage = 'run' | 'classify' | 'repair' | 'check';

/** A candidate repair: the patched test, its steps, and what changed. Not yet checked or run. */
interface Repaired {
  code: string;
  steps: Step[];
  repairs: Repair[];
}

const STAGE_LABEL: Record<Stage, string> = {
  run: 'Running the test, every round',
  classify: 'Classifying failures on the live application',
  repair: 'Finding elements and trying the steps again',
  check: 'Checking the test and guarding its assertions',
};

/** Why the loop stopped without a passing test, when it was not simply the diagnosis. */
type Stop =
  | { kind: 'no-repair'; message: string }
  | { kind: 'refused'; message: string }
  | { kind: 'exhausted'; message: string }
  | { kind: 'invalid'; message: string };

/**
 * `testwarden heal`: run the test; when it fails, classify the failure from evidence; repair
 * only test bugs, only by finding elements another way; check the repaired test and guard its
 * assertions; run it again. Bounded by `maxHealRounds` repairs.
 */
export async function heal(
  request: HealRequest,
  deps: { settings: Settings; provider: LlmProvider; progress?: Progress },
): Promise<HealSummary> {
  const { settings } = deps;
  const progress = deps.progress ?? silentProgress;
  const started = performance.now();
  const startedAt = new Date().toISOString();
  const testFile = path.resolve(request.testFile);
  const original = await readFile(testFile, 'utf8').catch(() => {
    throw new Error(`Cannot read the test file ${request.testFile}`);
  });
  const planFile = planFileFor(testFile);
  const plan: PlanFile = await readPlanFile(planFile).catch((error: unknown) => {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new Error(
      missing
        ? `heal needs the test's plan file, ${displayPath(planFile)}: it says what the test must keep checking. testwarden generate writes it next to the test.`
        : `The plan file ${displayPath(planFile)} is not valid: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  const baseUrl = new URL(request.url ?? plan.url).origin;
  const fileName = path.basename(testFile);
  const dir = await RunDir.create(settings.runsDir, `heal ${path.basename(testFile, '.spec.ts')}`);
  const log = new CallLog(dir.path);
  const provider = new LoggedProvider(deps.provider, log);
  await dir.write('original.spec.ts', original);

  let code = original;
  let steps: Step[] = plan.steps;
  const rounds: HealRound[] = [];
  const repairs: Repair[] = [];
  let run: TestRun | undefined;
  let diagnosis: Diagnosis | null = null;
  let guard: GuardResult | null = null;
  let stop: Stop | null = null;
  const stageMs: Record<Stage, number> = { run: 0, classify: 0, repair: 0, check: 0 };
  const timed = async <T>(stage: Stage, work: () => Promise<T>): Promise<T> => {
    const begun = performance.now();
    try {
      return await work();
    } finally {
      stageMs[stage] += Math.round(performance.now() - begun);
    }
  };

  progress.step('Checking the test against its plan');
  let validation: Validation = await timed('check', () =>
    validateTest(code, { criteria: plan.criteria, steps }),
  );
  const broken = validation.checks.filter((c) => !c.passed);
  if (broken.length > 0) {
    progress.fail(`${plural(broken.length, 'check')} failed: ${broken.map((c) => c.id).join(', ')}`);
    stop = {
      kind: 'invalid',
      message: `the test breaks testwarden's checks (${broken.map((c) => c.id).join(', ')}), so a repair could not be vouched for.`,
    };
  } else {
    progress.ok(`All ${validation.checks.length} checks pass`);
  }

  const browser = await ExplorerBrowser.launch();
  try {
    for (let round = 1; ; round++) {
      const candidate = await dir.write(`round-${round}/${fileName}`, code);
      progress.step(
        round === 1
          ? `Running ${displayPath(testFile)} against ${baseUrl}`
          : `Running the repaired test against ${baseUrl}`,
      );
      run = await timed('run', () =>
        runTest({
          testFile: candidate,
          baseUrl,
          dir: dir.file(`round-${round}`, 'run'),
          plan: { criteria: plan.criteria, steps },
          ...(request.timeouts ? { timeouts: request.timeouts } : {}),
        }),
      );
      reportRun(progress, run);
      const record: HealRound = {
        round,
        status: run.status,
        place: run.failure ? failurePlace(run.failure) : '',
        diagnosis: null,
        repairs: [],
        result: '',
      };
      rounds.push(record);
      if (run.status === 'passed') {
        diagnosis = null;
        record.result = 'Passed.';
        break;
      }
      if (stop) {
        record.result = `Failed at ${record.place || 'the start'}. Not classified: ${stop.message}`;
        break;
      }

      progress.step('Classifying the failure');
      let evidence: Evidence;
      const failedRun = run;
      ({ diagnosis, evidence } = await timed('classify', () =>
        diagnose({ run: failedRun, code, plan: { criteria: plan.criteria, steps }, browser }),
      ));
      record.diagnosis = diagnosis;
      reportDiagnosis(progress, diagnosis);
      record.result = `Failed at ${record.place || 'the start'}: ${CLASS_LABEL[diagnosis.class].toLowerCase()} (${diagnosis.rule}).`;
      if (diagnosis.class !== 'TEST_BUG' || !diagnosis.repair) break;
      if (round > settings.maxHealRounds) {
        stop = {
          kind: 'exhausted',
          message: `still failing after ${plural(settings.maxHealRounds, 'repair')}, at ${record.place}: ${run.failure?.summary ?? ''}`,
        };
        break;
      }

      let next: Repaired;
      try {
        const repair = diagnosis.repair;
        next = await timed('repair', () =>
          repair === 'step-locator'
            ? repairSteps({ code, steps })
            : repairAssertion({ code, steps, run: failedRun, evidence }),
        );
      } catch (error) {
        if (!(error instanceof NoRepair)) throw error;
        progress.fail(error.message);
        stop = { kind: 'no-repair', message: error.message };
        record.result += ` Not repaired: ${error.message}`;
        break;
      }

      progress.step('Checking the repaired test');
      const candidateCode = next.code;
      const candidateSteps = next.steps;
      validation = await timed('check', () =>
        validateTest(candidateCode, { criteria: plan.criteria, steps: candidateSteps }),
      );
      guard = guardAssertions(original, next.code);
      const failedChecks = validation.checks.filter((c) => !c.passed);
      if (failedChecks.length > 0 || !guard.ok) {
        const why = !guard.ok
          ? `the assertion guard found that it would weaken the test: ${guard.violations[0]?.message ?? ''}`
          : `the repaired test fails testwarden's checks (${failedChecks.map((c) => c.id).join(', ')}).`;
        progress.fail(`Repair refused: ${why}`);
        stop = { kind: 'refused', message: why };
        record.result += ` Repair refused: ${why}`;
        await dir.write('refused.spec.ts', next.code);
        break;
      }
      progress.ok(
        `All ${validation.checks.length} checks pass, and the assertion guard finds every assertion intact (${guard.assertions.length} compared)`,
      );
      record.repairs = next.repairs;
      record.result += ` Repaired ${next.repairs.map((r) => r.id).join(', ')}.`;
      repairs.push(...next.repairs);
      code = next.code;
      steps = next.steps;
    }
  } finally {
    await browser.close();
  }

  // Everything below describes the last run.
  if (!run) throw new Error('heal finished without running the test');
  const last = run;
  const changed = code !== original;
  const write = request.write !== false;
  let written: string | null = null;
  if (changed) await dir.write('repaired.spec.ts', code);
  // A repaired test is kept when it is right for the application as it is now: it passes, or
  // it fails only because the application is wrong.
  if (changed && write && (last.status === 'passed' || diagnosis?.class === 'APP_BUG')) {
    await writeFile(testFile, code);
    await writePlanFile(planFile, {
      ...plan,
      steps,
      healed: [
        ...(plan.healed ?? []),
        {
          at: startedAt,
          url: baseUrl,
          run: dir.path,
          repairs: repairs.map((r) => `${r.id}: ${r.before} -> ${r.after}`),
        },
      ],
    });
    written = testFile;
    progress.ok(`Wrote the repaired test to ${displayPath(testFile)}, and its plan`);
  }

  const summary: HealSummary = {
    verdict: healVerdict({ run: last, diagnosis, repairs, stop }),
    testFile,
    planFile,
    requirement: plan.requirement,
    title: plan.title,
    url: baseUrl,
    rounds,
    diagnosis: last.status === 'passed' ? null : diagnosis,
    repairs,
    guard: changed || stop?.kind === 'refused' ? guard : null,
    checks: validation.checks,
    written,
    diff: changed ? unifiedDiff(original, code) : null,
    run: last,
    model: deps.provider.model,
    calls: { ...log.totals(), byPurpose: log.totalsByPurpose() },
    runDir: dir.path,
    report: { markdown: dir.file('report.md'), html: dir.file('report.html') },
    startedAt,
    durationMs: Math.round(performance.now() - started),
    stageMs,
  };
  summary.report = await writeReports(dir.path, await healReport(summary, code, dir));
  await dir.write('summary.json', summary);
  return summary;

  /** Walks the steps on the live app, asking for a new element for each step that fails. */
  async function repairSteps(current: { code: string; steps: Step[] }): Promise<Repaired> {
    progress.step('Trying the steps on the live application');
    const evidenceFor = new Map<string, string>();
    const walk = await walkSteps(browser, current.steps, {
      baseUrl,
      maxRevisions: settings.maxStepRevisions,
      onStep: (o) =>
        progress.detail(`${o.ok ? '✓' : '✗'} ${o.step.id} ${o.code}${o.error ? `  (${o.error})` : ''}`),
      revise: async ({ verified, failed, remaining }) => {
        if (failed.step.action === 'goto') {
          throw new NoRepair(
            `${failed.step.id} opens ${failed.step.path ?? '/'}, which fails now: ${failed.error ?? 'unknown error'}. testwarden does not change where a test goes.`,
          );
        }
        progress.warn(`${failed.step.id} fails on the live application; asking where its element is now`);
        const proposal = await proposeStepRepair(
          provider,
          {
            requirement: plan.requirement,
            criteria: plan.criteria,
            verified: verified.map((o) => ({ step: o.step, code: o.code })),
            failed: {
              step: failed.step,
              code: failed.code,
              error: failed.error ?? 'unknown error',
              page: failed.snapshot,
            },
          },
          { maxAttempts: REPAIR_ATTEMPTS },
        );
        evidenceFor.set(failed.step.id, proposal.evidence);
        progress.detail(`→ ${stepCode(proposal.step)}  (the page shows: ${proposal.evidence})`);
        return [proposal.step, ...remaining.slice(1)];
      },
    });
    if (!walk.ok) {
      const failed = walk.failure;
      throw new NoRepair(
        `${failed?.step.id ?? 'A step'} still fails after ${plural(walk.revisions, 'repair')}: ${failed?.error ?? 'unknown error'}`,
      );
    }
    const changedSteps = walk.steps.flatMap((step, i) => {
      const before = current.steps[i];
      return before && stepCode(before) !== stepCode(step) ? [{ before, after: step }] : [];
    });
    if (changedSteps.length === 0) {
      throw new NoRepair(
        'Every step works when tried again in a clean browser, so there is nothing to repair. The failure may depend on timing: see the trace.',
      );
    }
    progress.ok(`Repaired ${changedSteps.map((c) => c.after.id).join(' and ')}`);
    return {
      code: patchSteps(current.code, current.steps, walk.steps),
      steps: walk.steps,
      repairs: changedSteps.map(({ before, after }) => ({
        kind: 'step-locator',
        id: after.id,
        intent: after.intent,
        before: stepCode(before),
        after: stepCode(after),
        evidence: evidenceFor.get(after.id) ?? '',
      })),
    };
  }

  /** Asks where the failed assertion's element is now, and applies the answer under the guard. */
  async function repairAssertion(current: {
    code: string;
    steps: Step[];
    run: TestRun;
    evidence: Evidence;
  }): Promise<Repaired> {
    const failure = current.run.failure;
    const line = failure?.line ?? null;
    const criterion = plan.criteria.find((c) => c.id === failure?.criterionId);
    const page = current.evidence.page;
    const assertion = assertionAt(current.code, line);
    const locator = line === null ? null : assertionSubjectCode(current.code, line);
    if (!failure || line === null || !criterion || !page || !assertion || !locator) {
      throw new NoRepair('testwarden could not find the assertion and the page it needs for this repair.');
    }
    progress.step(`Asking where the element ${criterion.id} checks is now`);
    const statement = current.code
      .split('\n')
      .slice(line - 1, line + 2)
      .join('\n')
      .trim();
    const proposal = await proposeAssertionTarget(
      provider,
      {
        requirement: plan.requirement,
        criterion,
        assertion: failure.code || statement,
        locator,
        error: failure.summary,
        page: { path: page.path, aria: page.aria },
      },
      {
        maxAttempts: REPAIR_ATTEMPTS,
        verify: (target) =>
          guardAssertions(
            original,
            patchAssertionSubject(current.code, line, targetCode(target)),
          ).violations.map((v) => v.message),
      },
    );
    const after = targetCode(proposal.target);
    progress.ok(`${criterion.id} now checks ${after}`);
    return {
      code: patchAssertionSubject(current.code, line, after),
      steps: current.steps,
      repairs: [
        {
          kind: 'assertion-locator',
          id: criterion.id,
          intent: criterion.description,
          before: locator,
          after,
          evidence: proposal.evidence,
        },
      ],
    };
  }
}

function healVerdict(state: {
  run: TestRun;
  diagnosis: Diagnosis | null;
  repairs: Repair[];
  stop: Stop | null;
}): Verdict {
  const { run, repairs, stop } = state;
  const ids = [...new Set(repairs.map((r) => r.id))];
  const repaired = ids.length > 0 ? joinAnd(ids) : '';
  if (run.status === 'passed') {
    const met = run.criteria.filter((c) => c.status === 'passed').length;
    const criteria = `${met} of ${run.criteria.length} acceptance criteria met`;
    return repairs.length === 0
      ? { outcome: 'passed', headline: `Passes on ${run.baseUrl}, ${criteria}. Nothing to heal.` }
      : {
          outcome: 'healed',
          headline: `Healed ${repaired}: the test passes on ${run.baseUrl}, ${criteria}.`,
        };
  }
  const first = repairs.length > 0 ? ` ${repaired} ${ids.length === 1 ? 'was' : 'were'} repaired first.` : '';
  if (stop?.kind === 'invalid') {
    return { outcome: 'error', headline: `Not healed: ${stop.message}` };
  }
  if (stop) {
    return {
      outcome: 'failed',
      class: state.diagnosis?.class ?? 'TEST_BUG',
      headline: `Not healed: ${stop.message}${first}`,
    };
  }
  const verdict = runVerdict(run, state.diagnosis);
  const why =
    state.diagnosis?.class === 'APP_BUG'
      ? ' Not healed: testwarden reports app bugs instead of changing the test.'
      : state.diagnosis?.class === 'TEST_BUG'
        ? ' Not healed: testwarden only changes how a test finds elements, never what it expects.'
        : '';
  return { ...verdict, headline: `${verdict.headline}${why}${first}` };
}

async function healReport(summary: HealSummary, code: string, dir: RunDir): Promise<ReportModel> {
  const run = summary.run;
  const files: ReportFile[] = [
    { label: 'Test', path: summary.testFile },
    { label: 'Plan', path: summary.planFile },
    { label: 'The test before healing', path: dir.file('original.spec.ts') },
    ...runFiles(run),
  ];
  return {
    command: 'heal',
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
    heal: {
      rounds: summary.rounds.map((r) => ({ round: r.round, result: r.result })),
      repairs: summary.repairs.map((r) => ({
        id: r.id,
        intent: r.intent,
        before: r.before,
        after: r.after,
        evidence: r.evidence,
      })),
      guard: summary.guard
        ? {
            ok: summary.guard.ok,
            assertions: summary.guard.assertions,
            violations: summary.guard.violations.map((v) => v.message),
          }
        : null,
      written: summary.written,
      candidate: summary.diff && !summary.written ? dir.file('repaired.spec.ts') : null,
      diff: summary.diff,
    },
    usage:
      summary.calls.calls > 0
        ? { model: summary.model, totals: summary.calls, byPurpose: summary.calls.byPurpose }
        : null,
    timings: (Object.keys(summary.stageMs) as Stage[])
      .filter((stage) => summary.stageMs[stage] > 0)
      .map((stage) => ({ label: STAGE_LABEL[stage], ms: summary.stageMs[stage] })),
    code,
    notes: [],
    files,
  };
}

function joinAnd(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;
}
