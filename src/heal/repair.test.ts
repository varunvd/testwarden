import { describe, expect, it } from 'vitest';
import type { Step } from '../plan/schema.js';
import { containsValue } from '../validate/matchers.js';
import { assertionTargetProblems, repairedStep, stepRepairProblems, type StepRepair } from './repair.js';

const ARIA = `- main:
  - heading "Monstera Deliciosa" [level=1]
  - combobox "Qty":
    - option "1" [selected]
    - option "2"
  - button "Add to basket"`;

const QUANTITY = { by: 'label', role: null, name: 'Quantity', exact: false, within: null } as const;

const S3: Step = {
  id: 'S3',
  intent: 'Set the quantity to 2',
  action: 'fill',
  path: null,
  target: QUANTITY,
  value: '2',
  checks: [],
};

const answer = (overrides: Partial<StepRepair>): StepRepair => ({
  found: true,
  action: 'select',
  target: { by: 'label', role: null, name: 'Qty', exact: false, within: null },
  evidence: '- combobox "Qty"',
  notes: [],
  ...overrides,
});

describe('step repairs', () => {
  it('accepts a new element for the same purpose, with fill and select interchangeable', () => {
    expect(stepRepairProblems(S3, answer({}), ARIA)).toEqual([]);
    expect(repairedStep(S3, answer({}))).toEqual({ ...S3, action: 'select', target: answer({}).target });
  });

  it('refuses an action that would make the step do something else', () => {
    expect(stepRepairProblems(S3, answer({ action: 'click' }), ARIA)).toEqual([
      'The action must stay fill; click would make the step do something else.',
    ]);
  });

  it('refuses evidence that is not on the page, or does not show the element', () => {
    expect(stepRepairProblems(S3, answer({ evidence: '- spinbutton "Qty"' }), ARIA)[0]).toMatch(
      /^The evidence must be a line copied from the page snapshot/,
    );
    expect(stepRepairProblems(S3, answer({ evidence: '- button "Add to basket"' }), ARIA)).toEqual([
      'The evidence line does not show the name "Qty". Cite the line of the element you chose.',
    ]);
  });

  it('refuses the step that already failed', () => {
    const same = answer({ action: 'fill', target: QUANTITY, evidence: '- textbox "Quantity"' });
    expect(stepRepairProblems(S3, same, `${ARIA}\n  - textbox "Quantity"`)).toEqual([
      'That is the step that failed. Choose how to find the element on the page as it is now.',
    ]);
  });
});

describe('assertion target repairs', () => {
  it('refuses the whole page and the locator that failed', () => {
    const main = {
      found: true,
      target: { by: 'role' as const, role: 'main' as const, name: '', exact: false, within: null },
      evidence: '- main',
      notes: [],
    };
    expect(assertionTargetProblems(main, ARIA, "page.getByRole('region', { name: 'Totals' })")).toEqual([
      'The main landmark is the whole page. Choose the element that holds the value.',
    ]);
    const heading = {
      found: true,
      target: {
        by: 'role' as const,
        role: 'heading' as const,
        name: 'Monstera Deliciosa',
        exact: false,
        within: null,
      },
      evidence: '- heading "Monstera Deliciosa" [level=1]',
      notes: [],
    };
    expect(
      assertionTargetProblems(heading, ARIA, 'page.getByRole("heading", { name: "Monstera Deliciosa" })'),
    ).toEqual(['That is the locator that failed. Choose the element on the page as it is now.']);
  });
});

describe('containsValue', () => {
  it('finds values as whole tokens, with whitespace as Playwright compares it', () => {
    expect(containsValue('Subtotal\n   $68.00', 'Subtotal $68.00')).toBe(true);
    expect(containsValue('Order total $68.00', '$68.00')).toBe(true);
    expect(containsValue('Subtotal $12.00', '2')).toBe(false);
    expect(containsValue('Qty 2 items', '2')).toBe(true);
    expect(containsValue('Shipping Free', 'Free')).toBe(true);
    expect(containsValue('Shipping Freebie', 'Free')).toBe(false);
  });
});
