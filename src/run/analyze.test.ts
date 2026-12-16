import { describe, expect, it } from 'vitest';
import { MONSTERA_PLAN, MONSTERA_TEST } from '../testing/fixtures.js';
import { analyzeRun } from './analyze.js';
import type { RawRun, RawStep, RawTest } from './raw.js';

// Lines of MONSTERA_TEST: steps S1..S5 on 5, 8, 11, 14, 17; AC-1 on 19 and AC-2 on 20.
const plan = { criteria: MONSTERA_PLAN.criteria, steps: MONSTERA_PLAN.steps };

const action = (line: number, error?: string): RawStep => ({
  kind: 'action',
  title: 'Click',
  location: { line, column: 5 },
  durationMs: 10,
  ...(error ? { error: { message: error, location: { line, column: 5 } } } : {}),
});
const assertion = (line: number, error?: string): RawStep => ({
  ...action(line, error),
  kind: 'assertion',
  title: 'AC',
});

const rawRun = (test: Partial<RawTest>): RawRun => ({
  status: test.status === 'passed' ? 'passed' : 'failed',
  durationMs: 900,
  loadErrors: [],
  tests: [
    {
      title: 'Two Monstera',
      status: 'passed',
      durationMs: 400,
      errors: [],
      steps: [],
      attachments: [],
      ...test,
    },
  ],
});

const MISSING =
  "TimeoutError: locator.fill: Timeout 3000ms exceeded.\nCall log:\n  - waiting for getByLabel('Quantity')";

describe('analyzeRun', () => {
  it('marks every step and criterion of a passing run', () => {
    const steps = [5, 8, 11, 14, 17].map((line) => action(line));
    const analysis = analyzeRun(
      rawRun({ status: 'passed', steps: [...steps, assertion(19), assertion(20)] }),
      MONSTERA_TEST,
      plan,
    );
    expect(analysis.status).toBe('passed');
    expect(analysis.failure).toBeNull();
    expect(analysis.steps.map((s) => [s.id, s.line, s.status])).toEqual([
      ['S1', 5, 'passed'],
      ['S2', 8, 'passed'],
      ['S3', 11, 'passed'],
      ['S4', 14, 'passed'],
      ['S5', 17, 'passed'],
    ]);
    expect(analysis.criteria.map((c) => [c.id, c.assertions, c.status])).toEqual([
      ['AC-1', 1, 'passed'],
      ['AC-2', 1, 'passed'],
    ]);
  });

  it('puts a failed action on its planned step, and nothing after it ran', () => {
    const analysis = analyzeRun(
      rawRun({
        status: 'failed',
        steps: [action(5), action(8), action(11, MISSING)],
        errors: [{ message: MISSING, location: { line: 11, column: 37 } }],
      }),
      MONSTERA_TEST,
      plan,
    );
    expect(analysis.status).toBe('failed');
    expect(analysis.steps.map((s) => s.status)).toEqual(['passed', 'passed', 'failed', 'not-run', 'not-run']);
    expect(analysis.criteria.map((c) => c.status)).toEqual(['not-run', 'not-run']);
    expect(analysis.failure).toMatchObject({
      kind: 'element-missing',
      line: 11,
      code: "await page.getByLabel('Quantity').fill('2');",
      stepId: 'S3',
      criterionId: null,
    });
  });

  it('puts a failed assertion on its criterion, even when the statement spans lines', () => {
    const code = MONSTERA_TEST.replace(
      "  await expect(summary, 'AC-1 subtotal').toContainText('Subtotal $68.00');",
      "  await expect(\n    summary,\n    'AC-1 subtotal',\n  ).toContainText('Subtotal $68.00');",
    );
    const matcherLine = code.split('\n').findIndex((l) => l.includes('.toContainText(')) + 1;
    const error = 'Error: AC-1 subtotal\n\nexpect(locator).toContainText(expected) failed';
    const analysis = analyzeRun(
      rawRun({
        status: 'failed',
        steps: [...[5, 8, 11, 14, 17].map((line) => action(line)), assertion(matcherLine, error)],
        errors: [{ message: error, location: { line: matcherLine, column: 5 } }],
      }),
      code,
      plan,
    );
    expect(analysis.criteria.map((c) => c.status)).toEqual(['failed', 'not-run']);
    expect(analysis.failure).toMatchObject({ kind: 'assertion', criterionId: 'AC-1', stepId: null });
  });

  it('places a test timeout where the test was waiting', () => {
    const missing = `Error: AC-1 subtotal\n\nexpect(locator).toContainText(expected) failed\n\nLocator: getByRole('region', { name: 'Order summary' })\nError: element(s) not found`;
    const analysis = analyzeRun(
      rawRun({
        status: 'timedOut',
        errors: [
          { message: 'Test timeout of 1500ms exceeded.' },
          { message: missing, location: { line: 19, column: 42 } },
        ],
      }),
      MONSTERA_TEST,
      plan,
    );
    expect(analysis.failure).toMatchObject({ kind: 'element-missing', criterionId: 'AC-1', line: 19 });
    expect(analysis.moreErrors).toEqual(['Test timeout of 1500ms exceeded.']);
  });

  it('reports a test that could not be loaded as an error', () => {
    const analysis = analyzeRun(
      {
        status: 'failed',
        durationMs: 200,
        tests: [],
        loadErrors: [
          { message: 'SyntaxError: x.spec.ts: Unexpected token (5:20)', location: { line: 5, column: 20 } },
          { message: 'Error: No tests found' },
        ],
      },
      MONSTERA_TEST,
      plan,
    );
    expect(analysis.status).toBe('error');
    expect(analysis.failure).toMatchObject({ kind: 'run-error', line: 5, stepId: 'S1' });
    expect(analysis.moreErrors).toEqual(['Error: No tests found']);
    expect(analysis.steps.every((s) => s.status === 'not-run')).toBe(true);
  });

  it('reports a test without a plan by line, with criteria from its assertion messages', () => {
    const analysis = analyzeRun(
      rawRun({ status: 'passed', steps: [action(5), action(8), assertion(19)] }),
      MONSTERA_TEST,
      null,
    );
    expect(analysis.steps.map((s) => [s.id, s.status])).toEqual([
      ['line 5', 'passed'],
      ['line 8', 'passed'],
      ['line 11', 'not-run'],
      ['line 14', 'not-run'],
      ['line 17', 'not-run'],
    ]);
    expect(analysis.criteria).toEqual([
      { id: 'AC-1', description: 'subtotal', expectedValues: [], assertions: 1, status: 'passed' },
      { id: 'AC-2', description: 'shipping', expectedValues: [], assertions: 1, status: 'not-run' },
    ]);
  });

  it('shows a planned step that the test leaves out as never run', () => {
    const code = MONSTERA_TEST.replace("  await page.getByLabel('Quantity').fill('2');\n", '');
    const analysis = analyzeRun(rawRun({ status: 'passed' }), code, plan);
    expect(analysis.steps.find((s) => s.id === 'S3')).toMatchObject({ line: null, status: 'not-run' });
  });
});
