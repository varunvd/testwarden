import type { Criterion } from '../plan/schema.js';
import { failurePlace, type TestRun } from '../run/index.js';
import { inspect, type AssertionInfo } from '../validate/inspect.js';
import { containsValue, STATE_MATCHERS, subjectNames } from '../validate/matchers.js';
import { endLineOf, lineOf, parseTest } from '../validate/source.js';

/**
 * TEST_BUG: the test no longer fits the application. APP_BUG: the application does not do what
 * the requirement says. ENV_ERROR: the application or the browser was not there to test.
 * UNKNOWN: testwarden does not recognise the failure, and neither repairs nor blames anything.
 */
export type FailureClass = 'TEST_BUG' | 'APP_BUG' | 'ENV_ERROR' | 'UNKNOWN';

export const CLASS_LABEL: Record<FailureClass, string> = {
  TEST_BUG: 'Test bug',
  APP_BUG: 'App bug',
  ENV_ERROR: 'Environment error',
  UNKNOWN: 'Unclassified',
};

/**
 * The only two repairs there are: find a step's element another way, or find the element an
 * assertion checks another way. Neither changes what the test does or what it expects.
 */
export type RepairKind = 'step-locator' | 'assertion-locator';

export interface Diagnosis {
  class: FailureClass;
  /** The rule that decided, such as expected-value-missing. Stable, for tests and the benchmark. */
  rule: string;
  /** One sentence for people. */
  summary: string;
  /** The facts the decision rests on. */
  evidence: string[];
  /** How the failure can be repaired, or null when testwarden will not repair it. */
  repair: RepairKind | null;
  stepId: string | null;
  criterionId: string | null;
}

/** Facts about the application gathered after the run, for the classifier to weigh. */
export interface Evidence {
  /** Whether the application answers at all. */
  reachable: { ok: true; status: number } | { ok: false; error: string };
  /**
   * The page where a failed assertion looked, reached again by replaying the steps before it in
   * a clean browser. Null when a step failed, or when the replay could not get there.
   */
  page: { path: string; text: string; aria: string } | null;
  /** Why the page could not be reached again, if it could not. */
  replayError: string | null;
}

export interface ClassifyInput {
  run: TestRun;
  /** The test that ran. */
  code: string;
  criteria: readonly Criterion[];
  evidence: Evidence;
}

const STEP_DRIFT: ReadonlySet<string> = new Set(['element-missing', 'element-ambiguous', 'element-unusable']);

/**
 * Decides what kind of failure a run ended in, from facts alone. The expected values come from
 * the requirement, so an assertion that finds its element showing something else is an app bug,
 * and nothing the model says can turn it into a test bug: the model is not asked.
 */
export function classifyFailure({ run, code, criteria, evidence }: ClassifyInput): Diagnosis {
  const failure = run.failure;
  if (!failure) throw new Error('Only a failed run can be classified.');
  const decide = (
    cls: FailureClass,
    rule: string,
    summary: string,
    facts: string[],
    repair: RepairKind | null = null,
  ): Diagnosis => ({
    class: cls,
    rule,
    summary,
    evidence: facts,
    repair,
    stepId: failure.stepId,
    criterionId: failure.criterionId,
  });
  const place = failurePlace(failure) || 'the start';

  // Nothing else can be judged if the application is not there.
  const reachable = evidence.reachable;
  if (!reachable.ok) {
    return decide(
      'ENV_ERROR',
      'app-unreachable',
      `${run.baseUrl} does not answer, so there was nothing to test.`,
      [
        `Requesting ${run.baseUrl} after the run failed: ${reachable.error}.`,
        `The test stopped at ${place}: ${failure.summary}`,
      ],
    );
  }
  if (reachable.status >= 500) {
    return decide('ENV_ERROR', 'server-error', `${run.baseUrl} answers with a server error.`, [
      `Requesting ${run.baseUrl} after the run returned HTTP ${reachable.status}.`,
      `The test stopped at ${place}: ${failure.summary}`,
    ]);
  }
  const answers = `The application answers (HTTP ${reachable.status}).`;

  if (run.status === 'error') {
    if (failure.line !== null) {
      return decide('TEST_BUG', 'test-does-not-load', 'The test file does not load, so it never ran.', [
        failure.summary,
        'testwarden repairs how a test finds elements, not code that does not compile.',
      ]);
    }
    return decide('ENV_ERROR', 'runner-failed', 'Playwright could not run the test.', [failure.summary]);
  }
  if (failure.kind === 'navigation') {
    return decide('ENV_ERROR', 'navigation-failed', `A page did not load at ${place}.`, [
      failure.summary,
      answers,
    ]);
  }
  if (failure.kind === 'timeout') {
    return decide(
      'ENV_ERROR',
      'test-timeout',
      'The test ran out of time without waiting on any one element, which points at a slow or stuck environment.',
      [failure.summary],
    );
  }

  // A step failed: the way the test finds its element no longer works on this page.
  if (failure.criterionId === null) {
    if (failure.stepId && STEP_DRIFT.has(failure.kind)) {
      return decide(
        'TEST_BUG',
        'step-locator',
        `${failure.stepId} cannot use its element any more: ${failure.summary}`,
        [
          answers,
          ...(run.steps.some((s) => s.status === 'passed')
            ? [`Every step before ${failure.stepId} worked.`]
            : []),
        ],
        'step-locator',
      );
    }
    return decide(
      'UNKNOWN',
      'unrecognised-error',
      `The test failed at ${place} in a way testwarden does not recognise.`,
      [failure.summary],
    );
  }

  // An assertion failed. What it expects comes from the requirement, so the question is whether
  // the application shows that anywhere. If it does not, the application is wrong.
  const id = failure.criterionId;
  const criterion = criteria.find((c) => c.id === id);
  const assertion = assertionAt(code, failure.line);
  const values = criterion?.expectedValues ?? [];
  const asserted = assertion?.expectedStrings ?? [];
  const page = evidence.page;
  const replayed = page
    ? null
    : `testwarden could not reach the page again to look elsewhere: ${evidence.replayError ?? 'unknown reason'}.`;

  if (failure.kind === 'assertion') {
    if (assertion && STATE_MATCHERS.has(assertion.matcher)) {
      return decide(
        'APP_BUG',
        'state-not-reached',
        `The element ${id} checks is there, but not in the state it expects.`,
        [failure.summary],
      );
    }
    const received = failure.received ?? '';
    if (values.length > 0 && received !== '' && values.every((v) => containsValue(received, v))) {
      return decide(
        'TEST_BUG',
        'wording-changed',
        `The page shows what ${id} expects (${list(values)}), but not in the words the assertion looks for.`,
        [
          failure.summary,
          "testwarden never changes an assertion's expected text. If the new wording is right, update the assertion and its plan by hand.",
        ],
      );
    }
    if (page && asserted.length > 0 && asserted.every((t) => containsValue(page.text, t))) {
      return decide(
        'TEST_BUG',
        'value-elsewhere',
        `The page shows ${list(asserted)}, but outside the element ${id} checks.`,
        [failure.summary, `Replaying the steps, ${page.path} shows ${list(asserted)}.`],
        'assertion-locator',
      );
    }
    const expected = values.length > 0 ? values.filter((v) => !containsValue(received, v)) : asserted;
    return decide(
      'APP_BUG',
      'expected-value-missing',
      `${id} expects ${list(expected)}, from the requirement, but the page shows ${received ? JSON.stringify(shorten(received)) : 'something else'}.`,
      [
        failure.summary,
        page ? `Replaying the steps, ${list(expected)} appears nowhere on ${page.path}.` : (replayed ?? ''),
      ].filter(Boolean),
    );
  }

  if (failure.kind === 'element-ambiguous') {
    return decide(
      'TEST_BUG',
      'assertion-locator-ambiguous',
      `The element ${id} checks is no longer unique: ${failure.summary}`,
      [failure.summary],
      'assertion-locator',
    );
  }

  if (failure.kind === 'element-missing') {
    if (!page) {
      return decide(
        'UNKNOWN',
        'no-evidence',
        `The element ${id} checks is missing, and testwarden could not look further.`,
        [failure.summary, replayed ?? ''],
      );
    }
    const names = assertion ? subjectNames(assertion.subjectStrings) : [];
    const needed =
      values.length > 0
        ? values
        : [...asserted, ...(assertion && STATE_MATCHERS.has(assertion.matcher) ? names : [])];
    if (needed.length === 0) {
      return decide(
        'APP_BUG',
        'expected-element-missing',
        `The element ${id} checks never appears, and it has no expected text to look for elsewhere.`,
        [
          failure.summary,
          'testwarden reports a missing outcome as an app bug rather than guess at a repair.',
        ],
      );
    }
    const missing = needed.filter((v) => !containsValue(page.text, v));
    if (missing.length > 0) {
      return decide(
        'APP_BUG',
        'expected-value-missing',
        `${id} expects ${list(missing)}, from the requirement, and it appears nowhere on ${page.path}.`,
        [failure.summary, `Replaying the steps, ${page.path} does not show ${list(missing)}.`],
      );
    }
    if (!asserted.every((t) => containsValue(page.text, t))) {
      return decide(
        'TEST_BUG',
        'wording-changed',
        `The page shows what ${id} expects (${list(needed)}), but not in the words the assertion looks for.`,
        [
          failure.summary,
          "testwarden never changes an assertion's expected text. If the new wording is right, update the assertion and its plan by hand.",
        ],
      );
    }
    return decide(
      'TEST_BUG',
      'assertion-locator',
      `${failure.locator ?? 'The locator'} matches nothing, but ${page.path} shows what ${id} expects.`,
      [
        failure.summary,
        `Replaying the steps, ${page.path} shows ${list(asserted.length > 0 ? asserted : needed)}.`,
      ],
      'assertion-locator',
    );
  }

  return decide(
    'UNKNOWN',
    'unrecognised-error',
    `The test failed at ${place} in a way testwarden does not recognise.`,
    [failure.summary],
  );
}

/** The assertion written on (or spanning) a line of the test. */
export function assertionAt(code: string, line: number | null): AssertionInfo | undefined {
  if (line === null) return undefined;
  try {
    const source = parseTest(code);
    return inspect(source).assertions.find(
      (a) => lineOf(source, a.node) <= line && line <= endLineOf(source, a.node),
    );
  } catch {
    return undefined;
  }
}

function list(values: readonly string[]): string {
  return values.map((v) => JSON.stringify(v)).join(', ');
}

function shorten(text: string, max = 120): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
