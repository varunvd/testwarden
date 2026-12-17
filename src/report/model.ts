import { CLASS_LABEL, type Diagnosis, type FailureClass } from '../classify/classify.js';
import type { GuardedAssertion } from '../heal/guard.js';
import type { CallTotals } from '../llm/call-log.js';
import type { Failure, FailureSnapshot, Outcome } from '../run/index.js';
import type { CheckResult } from '../validate/index.js';

/** The answer a command gives, in one word and one sentence. */
export interface Verdict {
  /**
   * passed: the test exists and passes. healed: it passes after a repair. failed: it runs and
   * fails. error: there is no test, or it could not run. unverified: generated but not run.
   */
  outcome: 'passed' | 'healed' | 'failed' | 'error' | 'unverified';
  /** What kind of failure it is, once classified. */
  class?: FailureClass;
  headline: string;
}

export interface ReportCriterion {
  id: string;
  description: string;
  expectedValues: string[];
  /** unchecked: the test was not run, so nothing is known yet. */
  status: Outcome | 'unchecked';
}

export interface ReportStep {
  id: string;
  intent: string;
  code: string;
  /** verified: it worked on the live app while planning, and the test has not been run since. */
  status: Outcome | 'verified';
  durationMs: number | null;
}

/** What `heal` did: the repairs, what the guard found, and whether the test was rewritten. */
export interface ReportHeal {
  rounds: { round: number; result: string }[];
  repairs: { id: string; intent: string; before: string; after: string; evidence: string }[];
  /** The assertion guard's comparison of the original test with the repaired one. */
  guard: { ok: boolean; assertions: GuardedAssertion[]; violations: string[] } | null;
  /** The repaired test's file, when it was written over the original. */
  written: string | null;
  /** Where the repaired test is when it was not written over the original. */
  candidate: string | null;
  diff: string | null;
}

export interface ReportFile {
  label: string;
  /** Absolute; reports show it relative to themselves. */
  path: string;
  /** A command that opens it, if it needs one. */
  hint?: string;
}

/** Everything a report shows, for any command. Each renderer decides how to lay it out. */
export interface ReportModel {
  command: 'generate' | 'run' | 'heal';
  title: string;
  verdict: Verdict;
  requirement: string | null;
  url: string;
  testFile: string | null;
  startedAt: string;
  durationMs: number;
  criteria: ReportCriterion[];
  steps: ReportStep[];
  failure: (Failure & { place: string }) | null;
  diagnosis: Diagnosis | null;
  /** Errors after the first, e.g. from soft assertions. */
  moreErrors: string[];
  /** The page when the test ended. */
  screenshot: string | null;
  snapshot: FailureSnapshot | null;
  checks: CheckResult[] | null;
  generation: {
    planAttempts: number;
    stepRevisions: number;
    attempts: { attempt: number; passed: boolean; problems: string[] }[];
  } | null;
  heal: ReportHeal | null;
  usage: { model: string; totals: CallTotals; byPurpose: Record<string, CallTotals> } | null;
  timings: { label: string; ms: number }[];
  code: string | null;
  notes: string[];
  files: ReportFile[];
}

export const OUTCOME_LABEL: Record<Verdict['outcome'], string> = {
  passed: 'Passed',
  healed: 'Healed',
  failed: 'Failed',
  error: 'Error',
  unverified: 'Not run',
};

/** The verdict's badge: the kind of failure once it is known, the outcome otherwise. */
export function verdictLabel(verdict: Verdict): string {
  return verdict.class ? CLASS_LABEL[verdict.class] : OUTCOME_LABEL[verdict.outcome];
}

export const STATUS_LABEL: Record<ReportStep['status'] | ReportCriterion['status'], string> = {
  passed: 'Passed',
  failed: 'Failed',
  'not-run': 'Not reached',
  verified: 'Verified',
  unchecked: 'Not run',
};

export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export function formatCost(usd: number | null): string {
  return usd === null ? 'unknown' : `$${usd.toFixed(4)}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}
