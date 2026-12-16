import type ts from 'typescript';
import type { Criterion, Step } from '../plan/schema.js';
import { alignSteps } from '../validate/checks.js';
import { inspect, STEP_METHODS, type ActionInfo } from '../validate/inspect.js';
import { endLineOf, lineOf, parseTest } from '../validate/source.js';
import { readFailure, type FailureFacts } from './failure.js';
import type { RawError, RawRun, RawStep } from './raw.js';

export type Outcome = 'passed' | 'failed' | 'not-run';

/** What the test is meant to do, from its plan file. */
export interface PlanContext {
  criteria: readonly Criterion[];
  steps: readonly Step[];
}

export interface StepResult {
  /** The plan's id, such as S3; "line 11" for a test without a plan. */
  id: string;
  intent: string;
  code: string;
  /** Where the test performs it; null if the test does not. */
  line: number | null;
  status: Outcome;
  durationMs: number | null;
}

export interface CriterionResult {
  id: string;
  description: string;
  expectedValues: string[];
  /** How many assertions in the test check it. */
  assertions: number;
  status: Outcome;
}

export interface Failure extends FailureFacts {
  /** The line of the test that failed, and its source. */
  line: number | null;
  code: string | null;
  /** The planned step or the criterion whose code failed, if either. */
  stepId: string | null;
  criterionId: string | null;
}

export interface Analysis {
  status: 'passed' | 'failed' | 'error';
  /** How long the test body took, as Playwright measured it. */
  testMs: number;
  steps: StepResult[];
  criteria: CriterionResult[];
  failure: Failure | null;
  /** Errors after the first, e.g. from soft assertions. */
  moreErrors: string[];
}

interface Span {
  start: number;
  end: number;
}

/**
 * Matches what Playwright reports, line by line, to the test's source and its plan: which steps
 * ran, which criteria were met, and where the test failed.
 */
export function analyzeRun(raw: RawRun, code: string, plan: PlanContext | null): Analysis {
  const source = parseTest(code);
  const found = inspect(source);
  const test = raw.tests[0];
  const ran = test?.steps ?? [];
  const spanOf = (node: ts.Node): Span => ({ start: lineOf(source, node), end: endLineOf(source, node) });
  const stepsIn = (span: Span, kind: RawStep['kind']) =>
    ran.filter(
      (s) => s.kind === kind && s.location && s.location.line >= span.start && s.location.line <= span.end,
    );

  const stepIds = new Map<ActionInfo, string>();
  let steps: StepResult[];
  if (plan) {
    steps = alignSteps(found.actions, plan.steps).map(({ step, code: stepCode, action }) => {
      if (action) stepIds.set(action, step.id);
      return result(
        step.id,
        step.intent,
        stepCode,
        action ? stepsIn(spanOf(action.node), 'action') : [],
        action,
      );
    });
  } else {
    steps = found.actions
      .filter((a) => STEP_METHODS.has(a.method))
      .map((a) =>
        result(`line ${a.line}`, '', sourceLine(code, a.line), stepsIn(spanOf(a.node), 'action'), a),
      );
  }

  const criteria = (plan?.criteria ?? criteriaFromTags(found.assertions)).map((c): CriterionResult => {
    const assertions = found.assertions.filter((a) => a.tag === c.id);
    const outcomes = assertions.map((a) => outcomeOf(stepsIn(spanOf(a.node), 'assertion')));
    const status: Outcome = outcomes.includes('failed')
      ? 'failed'
      : outcomes.length > 0 && outcomes.every((o) => o === 'passed')
        ? 'passed'
        : 'not-run';
    return {
      id: c.id,
      description: c.description,
      expectedValues: [...c.expectedValues],
      assertions: assertions.length,
      status,
    };
  });

  /** Places a failure in the test: the step or criterion whose statement covers the line. */
  const place = (facts: FailureFacts, error: RawError | undefined): Failure => {
    const line = error?.location?.line ?? null;
    const covers = (node: ts.Node) => {
      const span = spanOf(node);
      return line !== null && line >= span.start && line <= span.end;
    };
    const assertion = found.assertions.find((a) => covers(a.node));
    const action = found.actions.find((a) => covers(a.node));
    return {
      ...facts,
      line,
      code: line === null ? null : sourceLine(code, line),
      stepId: action ? (stepIds.get(action) ?? null) : null,
      criterionId: assertion?.tag ?? null,
    };
  };

  if (!test || raw.loadErrors.length > 0) {
    const error = raw.loadErrors[0] ?? { message: 'Playwright found no test to run in the file.' };
    return {
      status: 'error',
      testMs: 0,
      steps,
      criteria,
      failure: place(readFailure(error, 'run'), error),
      moreErrors: raw.loadErrors.slice(1).map((e) => e.message),
    };
  }

  const status = test.status === 'passed' ? 'passed' : test.status === 'skipped' ? 'error' : 'failed';
  // The first error that points into the test: a test timeout comes first but has no location,
  // while the error after it says what the test was waiting for, and where.
  const first = test.errors.find((e) => e.location) ?? test.errors[0];
  const rest = test.errors.filter((e) => e !== first);
  let failure: Failure | null = null;
  if (first) failure = place(readFailure(first), first);
  else if (status !== 'passed') {
    failure = place(readFailure({ message: `The test ended as "${test.status}".` }, 'run'), undefined);
  }
  return {
    status,
    testMs: Math.round(test.durationMs),
    steps,
    criteria,
    failure,
    moreErrors: rest.map((e) => e.message),
  };
}

function result(
  id: string,
  intent: string,
  code: string,
  ran: RawStep[],
  action: ActionInfo | undefined,
): StepResult {
  return {
    id,
    intent,
    code,
    line: action?.line ?? null,
    status: outcomeOf(ran),
    durationMs: ran.length > 0 ? Math.round(ran.reduce((ms, s) => ms + s.durationMs, 0)) : null,
  };
}

function outcomeOf(ran: readonly RawStep[]): Outcome {
  if (ran.some((s) => s.error)) return 'failed';
  return ran.length > 0 ? 'passed' : 'not-run';
}

/** For a test without a plan: one criterion per tag, described by its first assertion's message. */
function criteriaFromTags(assertions: ReturnType<typeof inspect>['assertions']): Criterion[] {
  const criteria = new Map<string, Criterion>();
  for (const a of assertions) {
    if (a.tag && !criteria.has(a.tag)) {
      const description = (a.message ?? '').replace(a.tag, '').trim() || a.tag;
      criteria.set(a.tag, { id: a.tag, description, expectedValues: [] });
    }
  }
  return [...criteria.values()];
}

function sourceLine(code: string, line: number): string {
  return code.split('\n')[line - 1]?.trim() ?? '';
}
