import { describe, expect, it } from 'vitest';
import { IMPLIED_BY, isWholePage, keepsOrStrengthens } from '../validate/matchers.js';
import { guardAssertions } from './guard.js';

const testFile = (...lines: string[]) =>
  [
    "import { test, expect } from '@playwright/test';",
    '',
    "test('order summary', async ({ page }) => {",
    "  await page.goto('/cart');",
    "  const summary = page.getByRole('region', { name: 'Order summary' });",
    ...lines.map((line) => `  ${line}`),
    '});',
    '',
  ].join('\n');

const BEFORE = testFile(
  "await expect(summary, 'AC-1 subtotal').toContainText('Subtotal $68.00');",
  "await expect(summary, 'AC-2 shipping').toHaveText(/Shipping Free/);",
  "await expect(page.getByText('Free shipping applied'), 'AC-3 banner').toBeVisible();",
);

/** BEFORE with one line replaced, as a repair would leave it. */
const repaired = (from: string, to: string) => {
  expect(BEFORE).toContain(from);
  return BEFORE.replace(from, to);
};

const rules = (after: string) => guardAssertions(BEFORE, after).violations.map((v) => v.rule);

describe('matcher strength', () => {
  it('allows a matcher to be kept or replaced by one that implies it, and nothing else', () => {
    expect(keepsOrStrengthens('toContainText', 'toContainText')).toBe(true);
    expect(keepsOrStrengthens('toContainText', 'toHaveText')).toBe(true);
    expect(keepsOrStrengthens('toHaveText', 'toContainText')).toBe(false);
    expect(keepsOrStrengthens('toBeAttached', 'toBeVisible')).toBe(true);
    expect(keepsOrStrengthens('toBeVisible', 'toBeAttached')).toBe(false);
    expect(keepsOrStrengthens('toHaveText', 'toHaveValue')).toBe(false);
    expect(keepsOrStrengthens('toHaveCount', 'toBeVisible')).toBe(false);
  });

  it('only lists stronger matchers that really imply the weaker one', () => {
    expect(IMPLIED_BY).toEqual({ toContainText: ['toHaveText'], toBeAttached: ['toBeVisible'] });
  });

  it('knows which subjects are the whole page', () => {
    expect(isWholePage('page')).toBe(true);
    expect(isWholePage('page.locator("body")')).toBe(true);
    expect(isWholePage('page.getByRole("main")')).toBe(true);
    expect(isWholePage('page.getByRole("region",{name:"Order summary"})')).toBe(false);
  });
});

describe('guardAssertions', () => {
  it('accepts a test whose assertions are untouched', () => {
    const result = guardAssertions(BEFORE, BEFORE);
    expect(result.ok).toBe(true);
    expect(result.assertions.map((a) => a.change)).toEqual(['unchanged', 'unchanged', 'unchanged']);
  });

  it('accepts finding the element another way, which is all a repair may change', () => {
    const result = guardAssertions(
      BEFORE,
      repaired("{ name: 'Order summary' }", "{ name: 'Basket summary' }").replace(
        "page.getByText('Free shipping applied')",
        "page.getByRole('status').getByText('Free shipping applied')",
      ),
    );
    expect(result.violations).toEqual([]);
    expect(result.assertions.map((a) => a.change)).toEqual(['relocated', 'relocated', 'relocated']);
  });

  it('accepts a stronger matcher and an added assertion', () => {
    const result = guardAssertions(
      BEFORE,
      repaired(
        ".toContainText('Subtotal $68.00');",
        ".toHaveText('Subtotal $68.00');\n  await expect(summary, 'AC-1 subtotal').toContainText('$68.00');",
      ),
    );
    expect(result.ok).toBe(true);
    expect(result.assertions.map((a) => a.change)).toEqual([
      'strengthened',
      'added',
      'unchanged',
      'unchanged',
    ]);
  });

  it('compares an assertion with the one it became, not the one that took its place', () => {
    const inserted = repaired(
      "  await expect(summary, 'AC-1 subtotal')",
      "  await expect(page.getByRole('heading', { name: 'Your cart' }), 'AC-1 subtotal').toBeVisible();\n  await expect(summary, 'AC-1 subtotal')",
    );
    const result = guardAssertions(BEFORE, inserted);
    expect(result.violations).toEqual([]);
    expect(result.assertions.map((a) => a.change)).toEqual(['unchanged', 'added', 'unchanged', 'unchanged']);
    // Swapping a stronger and a weaker check of the same value still keeps one of each.
    const swapped = repaired(
      ".toContainText('Subtotal $68.00');",
      ".toContainText('$68.00');\n  await expect(summary, 'AC-1 subtotal').toHaveText('Subtotal $68.00');",
    );
    expect(guardAssertions(BEFORE, swapped).assertions.map((a) => a.change)).toEqual([
      'strengthened',
      'added',
      'unchanged',
      'unchanged',
    ]);
  });

  it('refuses a removed assertion, even if its criterion keeps another', () => {
    expect(
      rules(repaired("  await expect(summary, 'AC-1 subtotal').toContainText('Subtotal $68.00');\n", '')),
    ).toEqual(['removed']);
  });

  it('refuses an assertion moved to another criterion', () => {
    expect(rules(repaired("summary, 'AC-1 subtotal'", "summary, 'AC-2 subtotal'"))).toEqual(['removed']);
  });

  it('refuses a new expected value, a regular expression for a string, and new matcher options', () => {
    expect(rules(repaired("'Subtotal $68.00'", "'Subtotal $34.00'"))).toEqual(['expected-changed']);
    expect(rules(repaired("'Subtotal $68.00'", '/Subtotal/'))).toEqual(['expected-changed']);
    expect(rules(repaired("'Subtotal $68.00')", "'Subtotal $68.00', { ignoreCase: true })"))).toEqual([
      'expected-changed',
    ]);
  });

  it('refuses a weaker matcher', () => {
    expect(rules(repaired('.toHaveText(/Shipping Free/)', '.toContainText(/Shipping Free/)'))).toEqual([
      'matcher-loosened',
    ]);
    expect(rules(repaired('.toBeVisible()', '.toBeAttached()'))).toEqual(['matcher-loosened']);
  });

  it('refuses .not added or removed, and soft or polled assertions', () => {
    expect(rules(repaired('.toBeVisible()', '.not.toBeVisible()'))).toEqual(['negation-changed']);
    expect(rules(repaired("await expect(summary, 'AC-1", "await expect.soft(summary, 'AC-1"))).toEqual([
      'made-soft',
    ]);
  });

  it('refuses a state assertion that now looks for a different name', () => {
    expect(rules(repaired("getByText('Free shipping applied')", "getByText('Shipping')"))).toEqual([
      'name-changed',
    ]);
    // The same name under another role is the same expectation, found another way.
    expect(
      rules(
        repaired(
          "getByText('Free shipping applied')",
          "getByRole('status', { name: 'Free shipping applied' })",
        ),
      ),
    ).toEqual([]);
  });

  it('refuses an assertion moved onto the whole page', () => {
    expect(
      rules(
        repaired(
          "const summary = page.getByRole('region', { name: 'Order summary' });",
          "const summary = page.getByRole('main');",
        ),
      ),
    ).toEqual(['whole-page', 'whole-page']);
  });

  it('refuses an assertion that can be skipped or is not awaited', () => {
    const line = "await expect(summary, 'AC-1 subtotal').toContainText('Subtotal $68.00');";
    expect(rules(repaired(line, `if (await summary.isVisible()) ${line}`))).toEqual(['can-be-skipped']);
    expect(rules(repaired(line, `try { ${line} } catch {}`))).toEqual(['can-be-skipped']);
    expect(rules(repaired(line, `${line.slice(0, -1)}.catch(() => undefined);`))).toEqual(['can-be-skipped']);
    expect(rules(repaired(line, `[summary].forEach(async (s) => { ${line} });`))).toEqual(['can-be-skipped']);
    expect(rules(repaired(line, line.replace('await ', '')))).toEqual(['not-awaited']);
  });

  it('accepts assertions inside test.step', () => {
    const line = "await expect(summary, 'AC-1 subtotal').toContainText('Subtotal $68.00');";
    expect(rules(repaired(line, `await test.step('subtotal', async () => { ${line} });`))).toEqual([]);
  });

  it('says what was weakened, by criterion and line', () => {
    const result = guardAssertions(BEFORE, repaired("'Subtotal $68.00'", "'Subtotal $34.00'"));
    expect(result.violations).toEqual([
      {
        rule: 'expected-changed',
        criterion: 'AC-1',
        line: 6,
        message: 'AC-1: the expected value changed from ("Subtotal $68.00") to ("Subtotal $34.00").',
      },
    ]);
  });
});
