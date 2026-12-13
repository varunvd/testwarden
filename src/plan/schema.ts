import { z } from 'zod';

/** ARIA roles that Playwright's getByRole accepts. The schema only allows these. */
export const ARIA_ROLES = [
  'alert',
  'alertdialog',
  'application',
  'article',
  'banner',
  'blockquote',
  'button',
  'caption',
  'cell',
  'checkbox',
  'code',
  'columnheader',
  'combobox',
  'complementary',
  'contentinfo',
  'definition',
  'deletion',
  'dialog',
  'directory',
  'document',
  'emphasis',
  'feed',
  'figure',
  'form',
  'generic',
  'grid',
  'gridcell',
  'group',
  'heading',
  'img',
  'insertion',
  'link',
  'list',
  'listbox',
  'listitem',
  'log',
  'main',
  'marquee',
  'math',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'meter',
  'navigation',
  'none',
  'note',
  'option',
  'paragraph',
  'presentation',
  'progressbar',
  'radio',
  'radiogroup',
  'region',
  'row',
  'rowgroup',
  'rowheader',
  'scrollbar',
  'search',
  'searchbox',
  'separator',
  'slider',
  'spinbutton',
  'status',
  'strong',
  'subscript',
  'superscript',
  'switch',
  'tab',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'textbox',
  'time',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid',
  'treeitem',
] as const;

export type AriaRole = (typeof ARIA_ROLES)[number];

/**
 * How a step finds an element: the way a user would, by role and accessible name, by label, by
 * visible text or by placeholder. There is deliberately no way to express a CSS or XPath selector.
 */
export const TargetSchema = z.strictObject({
  by: z.enum(['role', 'label', 'text', 'placeholder']),
  role: z.enum(ARIA_ROLES).nullable().describe('Required when by is "role".'),
  name: z
    .string()
    .describe('Accessible name, label text, visible text or placeholder, as shown on the page.'),
  exact: z.boolean().describe('True when the name must match exactly, e.g. it is part of another name.'),
  within: z
    .strictObject({ role: z.enum(ARIA_ROLES), name: z.string() })
    .nullable()
    .describe('A container to search inside, such as a dialog, a form or a table row.'),
});

export const StepSchema = z.strictObject({
  id: z.string().describe('S1, S2, ...'),
  intent: z.string().describe('What the user is doing, in a few words.'),
  action: z.enum(['goto', 'click', 'fill', 'select', 'check', 'uncheck', 'press']),
  path: z.string().nullable().describe('For goto: a path relative to the site root, such as "/" or "/cart".'),
  target: TargetSchema.nullable().describe('The element to act on. Null only for goto.'),
  value: z.string().nullable().describe('Text to type, option label to select, or key to press.'),
  checks: z.array(z.string()).describe('Ids of the criteria that can be checked right after this step.'),
});

export const CriterionSchema = z.strictObject({
  id: z.string().describe('AC-1, AC-2, ...'),
  description: z.string().describe('An observable outcome that shows the requirement is met.'),
  expectedValues: z
    .array(z.string())
    .describe('Exact strings a passing test must see, taken or computed from the requirement. May be empty.'),
});

export const PlanSchema = z.strictObject({
  title: z.string().describe('A short test title.'),
  criteria: z.array(CriterionSchema),
  steps: z.array(StepSchema),
  notes: z
    .array(z.string())
    .describe('Assumptions, and any place where the page contradicts the requirement.'),
});

export const StepRevisionSchema = z.strictObject({
  steps: z.array(StepSchema).describe('Replacement steps, starting with the step that failed.'),
  notes: z.array(z.string()),
});

export type Target = z.infer<typeof TargetSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Criterion = z.infer<typeof CriterionSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type StepRevision = z.infer<typeof StepRevisionSchema>;

/**
 * Checks the schema cannot express: criterion ids, references from steps to criteria, and the
 * fields each action needs. Returns problems as sentences the planner can act on; empty means
 * valid. Step ids are not checked: steps are renumbered S1..Sn wherever they are used.
 */
export function planProblems(plan: Pick<Plan, 'criteria' | 'steps'>): string[] {
  const problems: string[] = [];
  const criterionIds = new Set<string>();

  if (plan.criteria.length === 0) problems.push('There are no criteria. Add at least one.');
  for (const c of plan.criteria) {
    if (!/^AC-\d+$/.test(c.id)) problems.push(`Criterion id "${c.id}" must look like AC-1.`);
    if (criterionIds.has(c.id)) problems.push(`Criterion id ${c.id} is used twice.`);
    criterionIds.add(c.id);
  }

  problems.push(...stepProblems(plan.steps, criterionIds, { requireLeadingGoto: true }));

  const checked = new Set(plan.steps.flatMap((s) => s.checks));
  for (const id of criterionIds) {
    if (!checked.has(id)) problems.push(`No step lists ${id} in its checks, so it is never verified.`);
  }
  return problems;
}

export function stepProblems(
  steps: readonly Step[],
  criterionIds: ReadonlySet<string>,
  options: { requireLeadingGoto: boolean },
): string[] {
  const problems: string[] = [];

  if (steps.length === 0) problems.push('There are no steps. Add at least one.');
  if (options.requireLeadingGoto && steps[0] && steps[0].action !== 'goto') {
    problems.push('The first step must be a goto to the start path.');
  }
  steps.forEach((s, i) => {
    const label = `Step ${i + 1} (${s.intent})`;
    if (s.action === 'goto') {
      if (!s.path?.startsWith('/')) problems.push(`${label} is a goto and needs a path starting with "/".`);
    } else if (!s.target) {
      problems.push(`${label} is a ${s.action} and needs a target.`);
    } else {
      if (s.target.by === 'role' && !s.target.role)
        problems.push(`${label} locates by role but gives no role.`);
      if (s.target.name.trim() === '') problems.push(`${label} has an empty target name.`);
    }
    if ((s.action === 'fill' || s.action === 'select' || s.action === 'press') && s.value === null) {
      problems.push(`${label} is a ${s.action} and needs a value.`);
    }
    for (const id of s.checks) {
      if (!criterionIds.has(id)) problems.push(`${label} checks ${id}, which is not a criterion.`);
    }
  });
  return problems;
}

/** Steps numbered S1..Sn in order, whatever ids they came with. */
export function renumberSteps(steps: readonly Step[]): Step[] {
  return steps.map((step, i) => ({ ...step, id: `S${i + 1}` }));
}
