import { describe, expect, it } from 'vitest';
import type { Failure, TestRun } from '../run/index.js';
import { MONSTERA_PLAN, MONSTERA_TEST } from '../testing/fixtures.js';
import { classifyFailure, type Evidence } from './classify.js';

// MONSTERA_TEST: S3 fills the quantity on line 11; AC-1 asserts 'Subtotal $68.00' on line 19.

const failure = (facts: Partial<Failure>): Failure => ({
  kind: 'assertion',
  summary: 'Something failed.',
  message: 'Error',
  line: 19,
  code: "await expect(summary, 'AC-1 subtotal').toContainText('Subtotal $68.00');",
  stepId: null,
  criterionId: 'AC-1',
  ...facts,
});

const run = (facts: Partial<Failure>, status: TestRun['status'] = 'failed'): TestRun => ({
  status,
  testMs: 1_000,
  steps: [],
  criteria: [],
  failure: failure(facts),
  moreErrors: [],
  testFile: '/work/two-monstera.spec.ts',
  baseUrl: 'http://127.0.0.1:3003',
  startedAt: '2026-12-17T10:00:00.000Z',
  durationMs: 2_000,
  files: { dir: '/work/run', log: '/work/run/playwright.log', screenshot: null, trace: null },
  snapshot: null,
});

const up: Evidence['reachable'] = { ok: true, status: 200 };
const page = (text: string): Evidence['page'] => ({ path: '/cart', text, aria: '' });
const evidence = (more: Partial<Evidence> = {}): Evidence => ({
  reachable: up,
  page: null,
  replayError: null,
  ...more,
});

const classify = (
  facts: Partial<Failure>,
  more: Partial<Evidence> = {},
  status: TestRun['status'] = 'failed',
) =>
  classifyFailure({
    run: run(facts, status),
    code: MONSTERA_TEST,
    criteria: MONSTERA_PLAN.criteria,
    evidence: evidence(more),
  });

const STEP_MISSING: Partial<Failure> = {
  kind: 'element-missing',
  line: 11,
  stepId: 'S3',
  criterionId: null,
  locator: "getByLabel('Quantity')",
  summary: "Nothing on the page matched getByLabel('Quantity').",
};

describe('classifyFailure', () => {
  it('blames the environment when the application does not answer or fails', () => {
    expect(classify(STEP_MISSING, { reachable: { ok: false, error: 'ECONNREFUSED' } })).toMatchObject({
      class: 'ENV_ERROR',
      rule: 'app-unreachable',
      repair: null,
    });
    expect(classify(STEP_MISSING, { reachable: { ok: true, status: 503 } }).rule).toBe('server-error');
    expect(classify({ kind: 'navigation', stepId: 'S1', criterionId: null }).rule).toBe('navigation-failed');
    expect(classify({ kind: 'timeout', criterionId: null, line: null }).rule).toBe('test-timeout');
  });

  it('tells a test that does not load from a runner that did not start', () => {
    expect(classify({ kind: 'run-error', line: 5 }, {}, 'error')).toMatchObject({
      class: 'TEST_BUG',
      rule: 'test-does-not-load',
      repair: null,
    });
    expect(classify({ kind: 'run-error', line: null }, {}, 'error').class).toBe('ENV_ERROR');
  });

  it('calls a step whose element is gone, ambiguous or unusable a test bug it can repair', () => {
    for (const kind of ['element-missing', 'element-ambiguous', 'element-unusable'] as const) {
      expect(classify({ ...STEP_MISSING, kind })).toMatchObject({
        class: 'TEST_BUG',
        rule: 'step-locator',
        repair: 'step-locator',
        stepId: 'S3',
      });
    }
    expect(classify({ ...STEP_MISSING, kind: 'other' }).class).toBe('UNKNOWN');
  });

  it('calls a wrong value an app bug when the expected value is nowhere on the page', () => {
    const diagnosis = classify(
      { received: 'Order summary Subtotal $34.00 Shipping $5.95 Order total $39.95' },
      { page: page('Your cart Monstera Deliciosa 2 Order summary Subtotal $34.00 Shipping $5.95') },
    );
    expect(diagnosis).toMatchObject({ class: 'APP_BUG', rule: 'expected-value-missing', repair: null });
    expect(diagnosis.summary).toBe(
      'AC-1 expects "$68.00", from the requirement, but the page shows "Order summary Subtotal $34.00 Shipping $5.95 Order total $39.95".',
    );
    expect(diagnosis.evidence).toContain('Replaying the steps, "$68.00" appears nowhere on /cart.');
  });

  it('still calls it an app bug when the page could not be looked at again', () => {
    expect(
      classify({ received: 'Subtotal $34.00' }, { replayError: 'S2 failed when replayed' }),
    ).toMatchObject({
      class: 'APP_BUG',
      rule: 'expected-value-missing',
    });
  });

  it('matches expected values as whole tokens, so "2" is not found in "$12.00"', () => {
    const criteria = [{ id: 'AC-1', description: 'Two items', expectedValues: ['2'] }];
    const diagnosis = classifyFailure({
      run: run({ received: 'Items 1 Subtotal $12.00' }),
      code: MONSTERA_TEST,
      criteria,
      evidence: evidence({ page: page('Items 1 Subtotal $12.00') }),
    });
    expect(diagnosis.class).toBe('APP_BUG');
  });

  it('calls new wording around the right value a test bug it will not repair', () => {
    expect(
      classify(
        { received: 'Order summary Items subtotal: $68.00' },
        { page: page('Items subtotal: $68.00') },
      ),
    ).toMatchObject({
      class: 'TEST_BUG',
      rule: 'wording-changed',
      repair: null,
    });
  });

  it('moves an assertion only when its exact expected text is elsewhere on the page', () => {
    expect(
      classify(
        { received: 'Basket Monstera Deliciosa' },
        { page: page('Basket Monstera Deliciosa Totals Subtotal $68.00') },
      ),
    ).toMatchObject({ class: 'TEST_BUG', rule: 'value-elsewhere', repair: 'assertion-locator' });
  });

  it('weighs a missing element against what the page shows', () => {
    const missing: Partial<Failure> = {
      kind: 'element-missing',
      locator: "getByRole('region', { name: 'Order summary' })",
    };
    expect(classify(missing, { page: page('Totals Subtotal $68.00 Shipping Free') })).toMatchObject({
      class: 'TEST_BUG',
      rule: 'assertion-locator',
      repair: 'assertion-locator',
    });
    expect(classify(missing, { page: page('Totals Subtotal $34.00') })).toMatchObject({
      class: 'APP_BUG',
      rule: 'expected-value-missing',
    });
    expect(classify(missing, { replayError: 'S5 failed when replayed: HTTP 500' })).toMatchObject({
      class: 'UNKNOWN',
      rule: 'no-evidence',
    });
  });

  it('calls an element in the wrong state an app bug', () => {
    const code = MONSTERA_TEST.replace(".toContainText('Subtotal $68.00')", '.toBeVisible()');
    const diagnosis = classifyFailure({
      run: run({ expected: 'visible', received: 'hidden' }),
      code,
      criteria: MONSTERA_PLAN.criteria,
      evidence: evidence(),
    });
    expect(diagnosis).toMatchObject({ class: 'APP_BUG', rule: 'state-not-reached' });
  });
});
