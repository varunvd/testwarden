import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../demo-app/src/app.js';
import { DEFAULT_SETTINGS, type Settings } from '../config.js';
import { ScriptedProvider } from '../llm/scripted.js';
import type { LlmRequest } from '../llm/types.js';
import { readPlanFile } from '../plan/plan-file.js';
import type { Plan, Step } from '../plan/schema.js';
import { generate } from './generate.js';

// The scripted provider stands in for the model, so this exercises everything around it:
// exploration, the live walk with a revision, validation with a retry, logging and output.

let server: Server;
let url: string;
let work: string;

beforeAll(async () => {
  server = createApp({ version: 1, plantedBug: false }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  url = `http://127.0.0.1:${address.port}/`;
  work = await mkdtemp(path.join(tmpdir(), 'testwarden-e2e-'));
});

afterAll(async () => {
  server.close();
  await rm(work, { recursive: true, force: true });
});

const settings = (): Settings => ({
  ...DEFAULT_SETTINGS,
  runsDir: path.join(work, 'runs'),
  maxStepRevisions: 1,
});

const click = (role: 'link' | 'button', name: string, checks: string[] = []): Step => ({
  id: 'S0',
  intent: `click ${name}`,
  action: 'click',
  path: null,
  target: { by: 'role', role, name, exact: false, within: null },
  value: null,
  checks,
});

const plan: Plan = {
  title: 'Two Monstera plants add up in the cart',
  criteria: [
    {
      id: 'AC-1',
      description: 'The order summary shows a subtotal of $68.00.',
      expectedValues: ['Subtotal $68.00'],
    },
    { id: 'AC-2', description: 'The cart lists Monstera Deliciosa.', expectedValues: [] },
  ],
  steps: [
    { id: 'S1', intent: 'open the shop', action: 'goto', path: '/', target: null, value: null, checks: [] },
    click('link', 'Monstera Deliciosa'),
    {
      id: 'S3',
      intent: 'choose two',
      action: 'fill',
      path: null,
      target: { by: 'label', role: null, name: 'Quantity', exact: false, within: null },
      value: '2',
      checks: [],
    },
    // Wrong on purpose: v1 says "Add to cart". The walk must catch this before any test is written.
    click('button', 'Add to basket', ['AC-1', 'AC-2']),
  ],
  notes: [],
};

const testCode = (extra = '') => `import { test, expect } from '@playwright/test';

test('Two Monstera plants add up in the cart', async ({ page }) => {
  // S1: open the shop
  await page.goto('/');
  // S2: open the product
  await page.getByRole('link', { name: 'Monstera Deliciosa' }).click();
  // S3: choose two
  await page.getByLabel('Quantity').fill('2');
  // S4: add to the cart
  await page.getByRole('button', { name: 'Add to cart' }).click();
${extra}
  const summary = page.getByRole('region', { name: 'Order summary' });
  await expect(summary, 'AC-1 subtotal is two times $34.00').toContainText('Subtotal $68.00');
  await expect(page.getByRole('rowheader', { name: 'Monstera Deliciosa' }), 'AC-2 product listed').toBeVisible();
});
`;

const text = (request: LlmRequest) =>
  request.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

describe('generate', () => {
  it('plans, repairs a failing step on the live app, retries a rejected test, and writes the result', async () => {
    const provider = new ScriptedProvider([
      JSON.stringify(plan),
      (request) => {
        expect(text(request)).toContain('Nothing on the page matches this locator.');
        expect(text(request)).toContain('button "Add to cart"');
        return JSON.stringify({ steps: [click('button', 'Add to cart', ['AC-1', 'AC-2'])], notes: [] });
      },
      JSON.stringify({ code: testCode('  await page.waitForTimeout(500);\n'), notes: [] }),
      (request) => {
        expect(text(request)).toContain('[no-hard-waits] line 12');
        return JSON.stringify({
          code: `\`\`\`ts\n${testCode()}\`\`\``,
          notes: ['Checked the subtotal in the order summary.'],
        });
      },
    ]);

    const summary = await generate(
      {
        requirement: 'Adding two Monstera Deliciosa to the cart gives a subtotal of $68.00.',
        url,
        outDir: path.join(work, 'tests'),
      },
      { settings: settings(), provider },
    );

    expect(summary.reason).toBeUndefined();
    expect(summary.status).toBe('generated');
    expect(provider.remaining).toBe(0);
    expect(summary.stepRevisions).toBe(1);
    expect(summary.attempts.map((a) => a.passed)).toEqual([false, true]);
    expect(summary.checks?.every((c) => c.passed)).toBe(true);
    expect(summary.calls.calls).toBe(4);
    expect(Object.keys(summary.calls.byPurpose)).toEqual(['plan', 'revise-steps', 'generate']);

    const written = await readFile(summary.testFile ?? '', 'utf8');
    expect(written).toBe(testCode());

    const saved = await readPlanFile(summary.planFile ?? '');
    expect(saved.criteria).toEqual(plan.criteria);
    expect(saved.steps.map((s) => s.target?.name ?? s.path)).toEqual([
      '/',
      'Monstera Deliciosa',
      'Quantity',
      'Add to cart',
    ]);

    const log = (await readFile(path.join(summary.runDir, 'calls.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(log.map((r) => r.purpose)).toEqual(['plan', 'revise-steps', 'generate', 'generate']);
    expect(log[0].prompt).toMatch(/^plan@1#[0-9a-f]{8}$/);
    expect(await readdir(path.join(summary.runDir, 'attempts'))).toEqual([
      '1.findings.json',
      '1.spec.ts',
      '2.findings.json',
      '2.spec.ts',
    ]);
  }, 60_000);

  it('stops before writing a test when the steps cannot be made to work', async () => {
    const provider = new ScriptedProvider([
      JSON.stringify(plan),
      JSON.stringify({ steps: [click('button', 'Put in trolley', ['AC-1', 'AC-2'])], notes: [] }),
    ]);
    const summary = await generate(
      {
        requirement: 'Adding two Monstera Deliciosa to the cart gives a subtotal of $68.00.',
        url,
        outDir: path.join(work, 'none'),
      },
      { settings: settings(), provider },
    );
    expect(summary.status).toBe('failed');
    expect(summary.failedStage).toBe('walk');
    expect(summary.reason).toContain('Step S4 still failed after 1 revision:');
    expect(summary.testFile).toBeUndefined();
  }, 60_000);

  it('fails fast, without calling the model, when the app is not reachable', async () => {
    const provider = new ScriptedProvider([]);
    const summary = await generate(
      { requirement: 'Anything.', url: 'http://127.0.0.1:9/', outDir: path.join(work, 'none') },
      { settings: settings(), provider },
    );
    expect(summary.failedStage).toBe('explore');
    expect(summary.reason).toContain('Could not open http://127.0.0.1:9/');
    expect(summary.calls.calls).toBe(0);
  }, 30_000);
});
