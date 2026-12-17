import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../config.js';
import { ScriptedProvider } from '../llm/scripted.js';
import type { LlmRequest } from '../llm/types.js';
import { PlanFileSchema } from '../plan/plan-file.js';
import { MONSTERA_PLAN, MONSTERA_TEST, startDemo, writeTestFiles, type Demo } from '../testing/fixtures.js';
import { heal } from './heal.js';

// heal against real builds of the demo store, with a scripted model. The scripted answers are
// what a model should say; the point is everything around them: classification, the walk,
// patching, the checks, the assertion guard and the decision to write or not.

let v1: Demo;
let v2: Demo;
let v2bug: Demo;
let work: string;
let settings: Settings;
const timeouts = { actionMs: 2_000, expectMs: 2_000 };

beforeAll(async () => {
  [v1, v2, v2bug] = await Promise.all([startDemo(1), startDemo(2), startDemo(2, true)]);
  work = await mkdtemp(path.join(tmpdir(), 'testwarden-heal-'));
  settings = { ...DEFAULT_SETTINGS, runsDir: path.join(work, 'runs') };
});

afterAll(async () => {
  await Promise.all([v1.close(), v2.close(), v2bug.close()]);
  await rm(work, { recursive: true, force: true });
});

/** The answer a model should give for each step v2 changed, checked against what was asked. */
function stepAnswer(request: LlmRequest): string {
  expect(request.purpose).toBe('repair-step');
  const asked = JSON.stringify(request.content);
  if (asked.includes("getByLabel('Quantity')")) {
    return JSON.stringify({
      found: true,
      action: 'select',
      target: { by: 'label', role: null, name: 'Qty', exact: false, within: null },
      evidence: '- combobox "Qty"',
      notes: [],
    });
  }
  if (asked.includes("name: 'Add to cart'")) {
    return JSON.stringify({
      found: true,
      action: 'click',
      target: { by: 'role', role: 'button', name: 'Add to basket', exact: false, within: null },
      evidence: '- button "Add to basket"',
      notes: [],
    });
  }
  throw new Error(`Unexpected repair request: ${asked.slice(0, 200)}`);
}

describe('heal', () => {
  it('repairs the steps v2 changed, keeps every assertion, and writes the test', async () => {
    const { testFile, planFile } = await writeTestFiles();
    const provider = new ScriptedProvider([stepAnswer, stepAnswer]);
    const summary = await heal({ testFile, url: v2.url, timeouts }, { settings, provider });

    expect(summary.verdict).toEqual({
      outcome: 'healed',
      headline: `Healed S3 and S4: the test passes on ${v2.url}, 2 of 2 acceptance criteria met.`,
    });
    expect(
      summary.rounds.map((r) => [r.status, r.diagnosis?.class ?? null, r.diagnosis?.rule ?? null]),
    ).toEqual([
      ['failed', 'TEST_BUG', 'step-locator'],
      ['passed', null, null],
    ]);
    expect(summary.repairs.map((r) => [r.id, r.after])).toEqual([
      ['S3', "await page.getByLabel('Qty').selectOption('2');"],
      ['S4', "await page.getByRole('button', { name: 'Add to basket' }).click();"],
    ]);
    expect(summary.guard?.ok).toBe(true);
    expect(summary.guard?.assertions.map((a) => a.change)).toEqual(['unchanged', 'unchanged']);
    expect(provider.remaining).toBe(0);

    const healed = await readFile(testFile, 'utf8');
    expect(healed).toBe(
      MONSTERA_TEST.replace(
        "await page.getByLabel('Quantity').fill('2');",
        "await page.getByLabel('Qty').selectOption('2');",
      ).replace("{ name: 'Add to cart' }", "{ name: 'Add to basket' }"),
    );
    const plan = PlanFileSchema.parse(JSON.parse(await readFile(planFile, 'utf8')));
    expect(plan.criteria).toEqual(MONSTERA_PLAN.criteria);
    expect(plan.steps[2]).toMatchObject({
      action: 'select',
      value: '2',
      target: { by: 'label', name: 'Qty' },
    });
    expect(plan.healed?.[0]?.repairs).toHaveLength(2);

    const report = await readFile(summary.report.markdown, 'utf8');
    expect(report).toContain('## Repairs');
    expect(report).toContain('✅ Every assertion checks what it checked before (2 compared).');
    expect(report).toContain("+  await page.getByLabel('Qty').selectOption('2');");
  }, 120_000);

  it('repairs the steps, then reports the planted bug instead of healing it', async () => {
    const { testFile } = await writeTestFiles();
    const provider = new ScriptedProvider([stepAnswer, stepAnswer]);
    const summary = await heal({ testFile, url: v2bug.url, timeouts }, { settings, provider });

    expect(summary.verdict.outcome).toBe('failed');
    expect(summary.verdict.class).toBe('APP_BUG');
    expect(summary.verdict.headline).toBe(
      `App bug at AC-1 (line 19) on ${v2bug.url}: AC-1 expects "$68.00", from the requirement, but the page shows "Order summary Subtotal $34.00 Shipping $5.95 Order total $39.95 Promo code Redeem Checkout". Not healed: testwarden reports app bugs instead of changing the test. S3 and S4 were repaired first.`,
    );
    expect(summary.diagnosis).toMatchObject({
      class: 'APP_BUG',
      rule: 'expected-value-missing',
      repair: null,
    });
    // The repaired steps are right for v2, and the test now fails where the bug is.
    expect(summary.written).toBe(testFile);
    expect(await readFile(testFile, 'utf8')).toContain("toContainText('Subtotal $68.00')");
  }, 120_000);

  it('leaves a passing test alone without asking the model anything', async () => {
    const { testFile } = await writeTestFiles();
    const provider = new ScriptedProvider([]);
    const summary = await heal({ testFile, url: v1.url, timeouts }, { settings, provider });

    expect(summary.verdict).toEqual({
      outcome: 'passed',
      headline: `Passes on ${v1.url}, 2 of 2 acceptance criteria met. Nothing to heal.`,
    });
    expect(summary.calls.calls).toBe(0);
    expect(summary.written).toBeNull();
    expect(await readFile(testFile, 'utf8')).toBe(MONSTERA_TEST);
  }, 60_000);

  it('moves an assertion onto the element that holds its value, refusing the whole page first', async () => {
    const lost = MONSTERA_TEST.replace("{ name: 'Order summary' }", "{ name: 'Basket summary' }");
    const { testFile } = await writeTestFiles(lost);
    const answer = (name: string, role: string) =>
      JSON.stringify({
        found: true,
        target: { by: 'role', role, name, exact: false, within: null },
        evidence: name === '' ? '- main' : `- region "${name}"`,
        notes: [],
      });
    const provider = new ScriptedProvider([answer('', 'main'), answer('Order summary', 'region')]);
    const summary = await heal({ testFile, url: v1.url, write: false, timeouts }, { settings, provider });

    expect(summary.rounds[0]?.diagnosis).toMatchObject({ class: 'TEST_BUG', rule: 'assertion-locator' });
    expect(summary.verdict.outcome).toBe('healed');
    expect(summary.repairs).toEqual([
      expect.objectContaining({
        id: 'AC-1',
        before: "page.getByRole('region', { name: 'Basket summary' })",
        after: "page.getByRole('region', { name: 'Order summary' })",
      }),
    ]);
    // Both assertions share the const, so both now look in the right region, checking the same.
    expect(summary.guard?.assertions.map((a) => a.change)).toEqual(['relocated', 'relocated']);
    // The first answer was sent back with the reason.
    expect(JSON.stringify(provider.requests[1]?.content)).toContain('The main landmark is the whole page.');
    // --no-write: the original stays, the repaired test is kept in the run folder.
    expect(summary.written).toBeNull();
    expect(await readFile(testFile, 'utf8')).toBe(lost);
    expect(await readFile(path.join(summary.runDir, 'repaired.spec.ts'), 'utf8')).toBe(MONSTERA_TEST);
  }, 120_000);

  it('reports an application that does not answer as an environment error', async () => {
    const closed = await new Promise<number>((resolve) => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        const address = server.address();
        server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
      });
    });
    const { testFile } = await writeTestFiles();
    const summary = await heal(
      { testFile, url: `http://127.0.0.1:${closed}`, timeouts },
      { settings, provider: new ScriptedProvider([]) },
    );
    expect(summary.verdict.outcome).toBe('error');
    expect(summary.diagnosis).toMatchObject({ class: 'ENV_ERROR', rule: 'app-unreachable' });
    expect(summary.written).toBeNull();
  }, 60_000);
});
