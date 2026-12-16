import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MONSTERA_PLAN, MONSTERA_TEST, startDemo, writeTestFiles, type Demo } from '../testing/fixtures.js';
import { runTest } from './index.js';

// Real Playwright runs of a generated test against three builds of the demo store. The test lives
// in a temporary folder outside this package, as it would in a user's project.

let v1: Demo;
let v2: Demo;
let bug: Demo;
let work: string;
const plan = { criteria: MONSTERA_PLAN.criteria, steps: MONSTERA_PLAN.steps };
const fast = { actionMs: 2_000, expectMs: 2_000 };

beforeAll(async () => {
  [v1, v2, bug] = await Promise.all([startDemo(1), startDemo(2), startDemo(1, true)]);
  work = await mkdtemp(path.join(tmpdir(), 'testwarden-run-'));
});

afterAll(async () => {
  await Promise.all([v1.close(), v2.close(), bug.close()]);
  await rm(work, { recursive: true, force: true });
});

const exists = (file: string | null) =>
  file
    ? access(file).then(
        () => true,
        () => false,
      )
    : Promise.resolve(false);

describe('runTest', () => {
  it('passes on the build it was generated for, keeping the screenshot and trace', async () => {
    const { testFile } = await writeTestFiles();
    const run = await runTest({ testFile, baseUrl: v1.url, dir: path.join(work, 'v1'), plan });

    expect(run.failure).toBeNull();
    expect(run.status).toBe('passed');
    expect(run.steps.every((s) => s.status === 'passed')).toBe(true);
    expect(run.criteria.map((c) => c.status)).toEqual(['passed', 'passed']);
    expect(await exists(run.files.screenshot)).toBe(true);
    expect(await exists(run.files.trace)).toBe(true);
    expect(run.snapshot).toBeNull();
    const saved = JSON.parse(await readFile(path.join(work, 'v1', 'run.json'), 'utf8'));
    expect(saved.status).toBe('passed');
  }, 60_000);

  it('fails at the step whose field v2 renamed, with the page as it was', async () => {
    const { testFile } = await writeTestFiles();
    const run = await runTest({
      testFile,
      baseUrl: v2.url,
      dir: path.join(work, 'v2'),
      plan,
      timeouts: fast,
    });

    expect(run.status).toBe('failed');
    expect(run.failure).toMatchObject({
      kind: 'element-missing',
      stepId: 'S3',
      locator: "getByLabel('Quantity')",
    });
    expect(run.steps.map((s) => s.status)).toEqual(['passed', 'passed', 'failed', 'not-run', 'not-run']);
    expect(run.snapshot?.scope).toBe('page');
    expect(await readFile(run.snapshot?.file ?? '', 'utf8')).toContain('combobox "Qty"');
  }, 60_000);

  it('fails at the criterion the planted bug breaks, with what the page showed', async () => {
    const { testFile } = await writeTestFiles();
    const run = await runTest({
      testFile,
      baseUrl: bug.url,
      dir: path.join(work, 'bug'),
      plan,
      timeouts: fast,
    });

    expect(run.status).toBe('failed');
    expect(run.failure).toMatchObject({
      kind: 'assertion',
      criterionId: 'AC-1',
      expected: 'Subtotal $68.00',
      received: 'Order summary Subtotal $34.00 Shipping $5.95 Order total $39.95',
    });
    expect(run.criteria.map((c) => c.status)).toEqual(['failed', 'not-run']);
    expect(run.snapshot?.scope).toBe('element');
  }, 60_000);

  it('reports a test that does not compile as an error, not a failure', async () => {
    const { testFile } = await writeTestFiles(MONSTERA_TEST.replace("page.goto('/');", "page.goto('/';"));
    const run = await runTest({ testFile, baseUrl: v1.url, dir: path.join(work, 'broken'), plan });

    expect(run.status).toBe('error');
    expect(run.failure).toMatchObject({ kind: 'run-error', line: 5, stepId: 'S1' });
    expect(run.criteria.map((c) => c.status)).toEqual(['not-run', 'not-run']);
  }, 60_000);
});
