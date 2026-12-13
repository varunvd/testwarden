import { describe, expect, it } from 'vitest';
import {
  PlanSchema,
  planProblems,
  renumberSteps,
  type Criterion,
  type Plan,
  type Step,
  type Target,
} from './schema.js';

const goto: Step = {
  id: 'S1',
  intent: 'open the shop',
  action: 'goto',
  path: '/',
  target: null,
  value: null,
  checks: [],
};
const fill: Step = {
  id: 'S2',
  intent: 'search',
  action: 'fill',
  path: null,
  target: { by: 'label', role: null, name: 'Search', exact: false, within: null },
  value: 'fern',
  checks: [],
};
const searchButton: Target = { by: 'role', role: 'button', name: 'Search', exact: true, within: null };
const submit: Step = {
  id: 'S3',
  intent: 'submit',
  action: 'click',
  path: null,
  target: searchButton,
  value: null,
  checks: ['AC-1'],
};
const ferns: Criterion = { id: 'AC-1', description: 'Results mention ferns.', expectedValues: ['fern'] };
const plan: Plan = {
  title: 'Search finds ferns',
  criteria: [ferns],
  steps: [goto, fill, submit],
  notes: [],
};

describe('planProblems', () => {
  it('accepts a consistent plan', () => {
    expect(PlanSchema.parse(plan)).toEqual(plan);
    expect(planProblems(plan)).toEqual([]);
  });

  const broken: [string, Partial<Plan>, string][] = [
    [
      'no criteria',
      { criteria: [], steps: [goto, fill, { ...submit, checks: [] }] },
      'There are no criteria',
    ],
    [
      'a malformed criterion id',
      { criteria: [{ ...ferns, id: 'C1' }], steps: [goto, fill, { ...submit, checks: ['C1'] }] },
      'must look like AC-1',
    ],
    ['a duplicated criterion id', { criteria: [ferns, ferns] }, 'AC-1 is used twice'],
    ['a criterion no step checks', { steps: [goto, fill, { ...submit, checks: [] }] }, 'never verified'],
    ['a first step that is not a goto', { steps: [fill, submit] }, 'first step must be a goto'],
    ['a goto without a path', { steps: [{ ...goto, path: 'cart' }, fill, submit] }, 'path starting with "/"'],
    ['a click without a target', { steps: [goto, fill, { ...submit, target: null }] }, 'needs a target'],
    [
      'a role locator without a role',
      { steps: [goto, fill, { ...submit, target: { ...searchButton, role: null } }] },
      'gives no role',
    ],
    ['a fill without a value', { steps: [goto, { ...fill, value: null }, submit] }, 'needs a value'],
    [
      'a check of an unknown criterion',
      { steps: [goto, fill, { ...submit, checks: ['AC-1', 'AC-7'] }] },
      'AC-7, which is not a criterion',
    ],
  ];

  it.each(broken)('reports %s', (_name, patch, message) => {
    expect(planProblems({ ...plan, ...patch }).join('\n')).toContain(message);
  });

  it('does not care what the steps are called', () => {
    expect(planProblems({ ...plan, steps: [goto, { ...fill, id: 'S1' }, { ...submit, id: 'x' }] })).toEqual(
      [],
    );
  });
});

describe('renumberSteps', () => {
  it('numbers steps S1..Sn in order', () => {
    expect(renumberSteps([submit, goto, { ...fill, id: 'weird' }]).map((s) => s.id)).toEqual([
      'S1',
      'S2',
      'S3',
    ]);
  });
});
