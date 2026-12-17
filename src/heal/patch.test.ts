import { describe, expect, it } from 'vitest';
import type { Step } from '../plan/schema.js';
import { MONSTERA_PLAN, MONSTERA_TEST } from '../testing/fixtures.js';
import { unifiedDiff } from './diff.js';
import { assertionSubjectCode, patchAssertionSubject, patchSteps, PatchError } from './patch.js';

const steps = MONSTERA_PLAN.steps;
const renamed = (step: Step, name: string): Step['target'] => {
  if (!step.target) throw new Error(`${step.id} has no target`);
  return { ...step.target, name };
};
const v2Steps: Step[] = steps.map((s) => {
  if (s.id === 'S3') return { ...s, action: 'select', target: renamed(s, 'Qty') };
  if (s.id === 'S4') return { ...s, target: renamed(s, 'Add to basket') };
  return s;
});

describe('patchSteps', () => {
  it('rewrites only the statements of the steps that changed, keeping their comments', () => {
    expect(patchSteps(MONSTERA_TEST, steps, v2Steps)).toBe(
      MONSTERA_TEST.replace(
        "await page.getByLabel('Quantity').fill('2');",
        "await page.getByLabel('Qty').selectOption('2');",
      ).replace("{ name: 'Add to cart' }", "{ name: 'Add to basket' }"),
    );
  });

  it('removes a const that only the old step used', () => {
    const code = MONSTERA_TEST.replace(
      "  await page.getByLabel('Quantity').fill('2');",
      "  const quantity = page.getByLabel('Quantity');\n  await quantity.fill('2');",
    );
    const patched = patchSteps(code, steps, v2Steps);
    expect(patched).not.toContain('const quantity');
    expect(patched).toContain(
      "  // S3: set the quantity to 2\n  await page.getByLabel('Qty').selectOption('2');\n",
    );
  });

  it('refuses to change the number of steps, or a step the test does not perform', () => {
    expect(() => patchSteps(MONSTERA_TEST, steps, v2Steps.slice(1))).toThrow(PatchError);
    const missing = MONSTERA_TEST.replace("  await page.getByLabel('Quantity').fill('2');\n", '');
    expect(() => patchSteps(missing, steps, v2Steps)).toThrow('S3 is not in the test as planned');
  });
});

describe('patchAssertionSubject', () => {
  const region = "page.getByRole('region', { name: 'Totals' })";

  it('changes a const that only assertions use where it is defined', () => {
    expect(assertionSubjectCode(MONSTERA_TEST, 19)).toBe(
      "page.getByRole('region', { name: 'Order summary' })",
    );
    expect(patchAssertionSubject(MONSTERA_TEST, 19, region)).toBe(
      MONSTERA_TEST.replace("page.getByRole('region', { name: 'Order summary' })", region),
    );
  });

  it('changes only the failing assertion when a step uses the same const', () => {
    const declaration = "  const summary = page.getByRole('region', { name: 'Order summary' });\n";
    const shared = MONSTERA_TEST.replace(declaration, `${declaration}  await summary.click();\n`);
    const patched = patchAssertionSubject(shared, 20, region);
    expect(patched).toBe(
      shared.replace("expect(summary, 'AC-1 subtotal')", `expect(${region}, 'AC-1 subtotal')`),
    );
  });

  it('replaces a subject written inline', () => {
    const inline = MONSTERA_TEST.replace(
      "await expect(summary, 'AC-1 subtotal')",
      "await expect(page.getByText('Subtotal $68.00'), 'AC-1 subtotal')",
    );
    expect(patchAssertionSubject(inline, 19, region)).toContain(`await expect(${region}, 'AC-1 subtotal')`);
    expect(() => patchAssertionSubject(inline, 4, region)).toThrow('There is no assertion on line 4.');
  });
});

describe('unifiedDiff', () => {
  it('shows each change with a little context, in hunks', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].join('\n');
    const after = ['a', 'b', 'C', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join('\n');
    expect(unifiedDiff(before, after, 1)).toBe(
      ['@@ -2,3 +2,3 @@', ' b', '-c', '+C', ' d', '@@ -9,1 +9,2 @@', ' i', '+j'].join('\n'),
    );
    expect(unifiedDiff(before, before)).toBe('');
  });
});
