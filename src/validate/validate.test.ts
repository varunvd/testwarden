import { describe, expect, it } from 'vitest';
import type { AriaRole, Criterion, Step } from '../plan/schema.js';
import { describeFindings, validateTest, type CheckId } from './index.js';
import { inspect } from './inspect.js';
import { canonical, canonicalSnippet, parseTest } from './source.js';

const criteria: Criterion[] = [
  {
    id: 'AC-1',
    description: 'The order summary shows a subtotal of $68.00.',
    expectedValues: ['Subtotal $68.00'],
  },
  { id: 'AC-2', description: 'The cart shows the added product.', expectedValues: [] },
];

const target = (by: 'role' | 'label', name: string, role: AriaRole | null = null) => ({
  by,
  role,
  name,
  exact: false,
  within: null,
});

const steps: Step[] = [
  { id: 'S1', intent: 'open the shop', action: 'goto', path: '/', target: null, value: null, checks: [] },
  {
    id: 'S2',
    intent: 'open the product',
    action: 'click',
    path: null,
    target: target('role', 'Monstera Deliciosa', 'link'),
    value: null,
    checks: [],
  },
  {
    id: 'S3',
    intent: 'set the quantity',
    action: 'fill',
    path: null,
    target: target('label', 'Quantity'),
    value: '2',
    checks: [],
  },
  {
    id: 'S4',
    intent: 'add to the cart',
    action: 'click',
    path: null,
    target: target('role', 'Add to cart', 'button'),
    value: null,
    checks: ['AC-1', 'AC-2'],
  },
];

const GOOD = `import { test, expect } from '@playwright/test';

test('Two Monstera plants add up in the cart', async ({ page }) => {
  // S1: open the shop
  await page.goto('/');
  // S2: open the product
  await page.getByRole('link', { name: 'Monstera Deliciosa' }).click();
  // S3: set the quantity
  await page.getByLabel('Quantity').fill('2');
  // S4: add to the cart
  await page.getByRole('button', { name: 'Add to cart' }).click();

  const summary = page.getByRole('region', { name: 'Order summary' });
  await expect(summary, 'AC-1 subtotal is two times $34.00').toContainText('Subtotal $68.00');
  await expect(page.getByRole('rowheader', { name: 'Monstera Deliciosa' }), 'AC-2 product listed').toBeVisible();
});
`;

/** GOOD with one piece of text replaced. Fails loudly if the text is not there to replace. */
function variant(from: string, to: string): string {
  if (!GOOD.includes(from)) throw new Error(`fixture does not contain: ${from}`);
  return GOOD.replace(from, to);
}

async function failedChecks(code: string): Promise<CheckId[]> {
  const result = await validateTest(code, { criteria, steps });
  return [...new Set(result.findings.filter((f) => f.severity === 'error').map((f) => f.check))];
}

const SUBTOTAL =
  "await expect(summary, 'AC-1 subtotal is two times $34.00').toContainText('Subtotal $68.00');";
const ADD = "await page.getByRole('button', { name: 'Add to cart' }).click();";

describe('validateTest', () => {
  it('passes a test that follows every rule', async () => {
    const result = await validateTest(GOOD, { criteria, steps });
    expect(result.findings).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.checks.every((c) => c.passed)).toBe(true);
  });

  it('accepts other formatting, quote styles and locators kept in consts', async () => {
    const code = variant(
      ADD,
      `const add = page.getByRole("button", {\n    name: "Add to cart",\n  });\n  await add.click();`,
    );
    expect(await failedChecks(code)).toEqual([]);
  });

  const cases: [string, string, string, CheckId][] = [
    ['a type error', ADD, ADD.replace('.click()', '.clik()'), 'typescript'],
    ['a forgotten page.pause()', ADD, `${ADD}\n  await page.pause();`, 'lint'],
    ['a forced click', ADD, ADD.replace('.click()', '.click({ force: true })'), 'lint'],
    ['a fixed wait', ADD, `${ADD}\n  await page.waitForTimeout(500);`, 'no-hard-waits'],
    [
      'a CSS locator',
      "page.getByRole('region', { name: 'Order summary' })",
      "page.locator('#summary')",
      'stable-locators',
    ],
    [
      'an nth-child selector in text',
      "'Subtotal $68.00')",
      "'Subtotal $68.00', { ignoreCase: false });\n  await expect(page.getByText('li:nth-child(2)'), 'AC-2 x').toBeVisible()",
      'stable-locators',
    ],
    ['test.only', "test('Two", "test.only('Two", 'no-focused-or-skipped'],
    ['a skipped test', "test('Two", "test.skip('Two", 'no-focused-or-skipped'],
    [
      'a mocked route',
      ADD,
      `await page.route('**/cart', (route) => route.fulfill({ body: 'ok' }));\n  ${ADD}`,
      'no-app-tampering',
    ],
    ['page.evaluate', ADD, `${ADD}\n  await page.evaluate(() => localStorage.clear());`, 'no-app-tampering'],
    [
      'an absolute URL',
      "await page.goto('/');",
      "await page.goto('http://localhost:3001/');",
      'relative-navigation',
    ],
    ['an assertion without await', SUBTOTAL, SUBTOTAL.replace('await ', ''), 'awaited'],
    ['an action without await', ADD, ADD.replace('await ', ''), 'awaited'],
    [
      'an assertion inside if',
      SUBTOTAL,
      `if (await summary.isVisible()) {\n    ${SUBTOTAL}\n  }`,
      'no-conditional-logic',
    ],
    [
      'try/catch',
      SUBTOTAL,
      `try {\n    ${SUBTOTAL}\n  } catch {\n    // ignore\n  }`,
      'no-conditional-logic',
    ],
    ['.catch()', ADD, ADD.replace('.click()', '.click().catch(() => undefined)'), 'no-conditional-logic'],
    [
      'a loop',
      SUBTOTAL,
      `for (const text of ['Subtotal $68.00']) {\n    await expect(summary, 'AC-1 x').toContainText(text);\n  }`,
      'no-conditional-logic',
    ],
    [
      'toBeTruthy on a locator',
      SUBTOTAL,
      `${SUBTOTAL}\n  expect(summary, 'AC-1 exists').toBeTruthy();`,
      'no-weak-assertions',
    ],
    [
      'an assertion on a constant',
      SUBTOTAL,
      `${SUBTOTAL}\n  expect(true, 'AC-1 always').toBe(true);`,
      'no-weak-assertions',
    ],
    ['an untagged assertion', "'AC-2 product listed'", "'product listed'", 'criteria-covered'],
    ['an unknown criterion', "'AC-2 product listed'", "'AC-9 product listed'", 'criteria-covered'],
    [
      'a value from the page instead of the requirement',
      "toContainText('Subtotal $68.00')",
      "toContainText('Subtotal $34.00')",
      'expected-values-asserted',
    ],
    [
      'the expected value only in a negated assertion',
      SUBTOTAL,
      "await expect(summary, 'AC-1 x').not.toContainText('Subtotal $68.00');",
      'expected-values-asserted',
    ],
    [
      'the expected value as a regular expression',
      "toContainText('Subtotal $68.00')",
      'toContainText(/Subtotal \\$68\\.00/)',
      'expected-values-asserted',
    ],
    ['a missing step', "  await page.getByLabel('Quantity').fill('2');\n", '', 'steps-intact'],
    ['a changed step', "fill('2')", "fill('3')", 'steps-intact'],
    ['an extra fixture', 'async ({ page })', 'async ({ page, request })', 'structure'],
    [
      'an extra import',
      "import { test, expect } from '@playwright/test';",
      "import { test, expect } from '@playwright/test';\nimport fs from 'node:fs';",
      'structure',
    ],
    [
      'a hook',
      "test('Two",
      "test.beforeEach(async ({ page }) => {\n  await page.goto('/');\n});\n\ntest('Two",
      'structure',
    ],
  ];

  it.each(cases)('rejects %s', async (_name, from, to, check) => {
    expect(await failedChecks(variant(from, to))).toContain(check);
  });

  it('reports a missing criterion without a line number', async () => {
    const code = variant(
      "  await expect(page.getByRole('rowheader', { name: 'Monstera Deliciosa' }), 'AC-2 product listed').toBeVisible();\n",
      '',
    );
    const result = await validateTest(code, { criteria, steps });
    expect(result.findings).toContainEqual(
      expect.objectContaining({ check: 'criteria-covered', message: expect.stringContaining('AC-2') }),
    );
  });

  it('only warns about positional locators and unplanned actions', async () => {
    const code = variant(ADD, `${ADD}\n  await page.getByRole('link', { name: 'Cart' }).first().click();`);
    const result = await validateTest(code, { criteria, steps });
    expect(result.passed).toBe(true);
    expect(result.findings.map((f) => [f.check, f.severity])).toEqual([
      ['steps-intact', 'warning'],
      ['stable-locators', 'warning'],
    ]);
  });
});

describe('describeFindings', () => {
  it('quotes the offending line', () => {
    const lines = describeFindings(
      [{ check: 'no-hard-waits', severity: 'error', line: 2, message: 'No waits.' }],
      'a\n  await page.waitForTimeout(1);\n',
    );
    expect(lines).toEqual(['[no-hard-waits] line 2: No waits.\n    2 | await page.waitForTimeout(1);']);
  });
});

describe('canonical', () => {
  it('ignores formatting, quotes and option order, and inlines consts', () => {
    const source = parseTest(
      `const dialog = page.getByRole("dialog", { name: "Sign in" });\nawait dialog.getByLabel('Email', { exact: true }).fill("a");`,
    );
    const call = inspect(source).actions[0];
    expect(call?.call).toBe(
      canonicalSnippet(
        `await page.getByRole('dialog', { name: 'Sign in' }).getByLabel('Email', {exact: true}).fill('a');`,
      ),
    );
  });

  it('keeps different values apart', () => {
    const a = parseTest(`f({ name: 'Cart', exact: true })`).file.statements[0];
    const b = parseTest(`f({ name: 'Cart' })`).file.statements[0];
    expect(a && b && canonical(a)).not.toBe(a && b && canonical(b));
  });
});

describe('inspect', () => {
  it('reads tags, negation, soft assertions and subjects', () => {
    const source = parseTest(`
      await expect(page.getByRole('status'), 'AC-3 confirmation').toHaveText('Order placed');
      await expect.soft(page.getByText('Error'), 'AC-4 no error').not.toBeVisible();
    `);
    const [first, second] = inspect(source).assertions;
    expect(first).toMatchObject({
      tag: 'AC-3',
      matcher: 'toHaveText',
      negated: false,
      kind: 'expect',
      expectedStrings: ['Order placed'],
    });
    expect(second).toMatchObject({
      tag: 'AC-4',
      matcher: 'toBeVisible',
      negated: true,
      kind: 'soft',
      subjectStrings: ['Error'],
    });
  });
});
