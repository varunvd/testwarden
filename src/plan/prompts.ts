import { describeSnapshot, type PageSnapshot } from '../explore/snapshot.js';
import { stepCode } from '../explore/target.js';
import { definePrompt } from '../llm/prompt.js';
import type { ImagePart } from '../llm/types.js';
import type { Criterion, Step } from './schema.js';

const LOCATOR_RULES = `- Find elements as a user would: by role and accessible name (preferred), by label, by visible text or by placeholder, using names exactly as the snapshot shows them. There are no CSS or XPath selectors.
- Names match as case-insensitive substrings unless exact is true. Set exact to true when the name is also part of another element's name, such as "Cart" and "Add to cart".
- Use within (a role and a name) when the element appears more than once, for example inside a dialog, a form, a table row or a named region.`;

export interface PlanInput {
  requirement: string;
  start: PageSnapshot;
  screenshot?: ImagePart;
}

export const PLAN_PROMPT = definePrompt<PlanInput>({
  id: 'plan',
  version: 1,
  system: `You turn a requirement for a web application into a test plan. A program checks the plan, performs its steps in a real browser, and hands it to a separate step that writes a Playwright test.

You are given the requirement and the start page as a Playwright accessibility snapshot: YAML listing roles, accessible names, states and visible text.

## Acceptance criteria
- Write the fewest observable outcomes that together show the requirement is met, usually one to four, with ids AC-1, AC-2, ...
- An outcome must be visible on the page: a message, a heading, a value in a specific place, the state of a control, the URL path.
- expectedValues are the exact strings a passing test must find on the page. Take them from the requirement, or work them out from the requirement and from data the application shows elsewhere, such as a price on the product list multiplied by a quantity. Never take an expected value from the page that is supposed to show the outcome: the test exists to catch that page being wrong.
- Write values the way the page writes them, for example "$68.00". Leave expectedValues empty when the requirement fixes no exact value.

## Steps
- Steps are what a user does, in order. The first step is a goto to a path on the site, usually the start page's path.
${LOCATOR_RULES}
- You see only the start page. For pages you have not seen, use the names those pages most likely use. Every step is tried in a browser before any test is written, and you will be shown the page and asked to fix any step that fails.
- In checks, list the criteria that can be verified straight after a step. Every criterion is checked after at least one step.
- Add no steps the requirement does not need.

## Notes
List your assumptions, and anything on the page that contradicts the requirement.`,
  build: (input) => [
    ...(input.screenshot ? [input.screenshot] : []),
    {
      type: 'text',
      text: [
        `<requirement>\n${input.requirement}\n</requirement>`,
        describeSnapshot('Start page', input.start),
      ].join('\n\n'),
      cacheBreakpoint: true,
    },
  ],
});

export interface ReviseInput {
  requirement: string;
  criteria: Criterion[];
  verified: { step: Step; code: string }[];
  failed: { step: Step; code: string; error: string; page: PageSnapshot };
  remaining: Step[];
}

export const REVISE_PROMPT = definePrompt<ReviseInput>({
  id: 'revise-steps',
  version: 1,
  system: `You fix the steps of a test plan for a web application. The steps are performed in a real browser, and one of them has just failed.

You are given the requirement, its acceptance criteria (fixed: you cannot change them), the steps that ran successfully, the step that failed and why, the accessibility snapshot of the page at the moment it failed, and the steps planned after it.

Return steps that replace the failed step and every step after it. They continue from the page as it was after the last successful step.
${LOCATOR_RULES}
- When a locator matched several elements, set exact to true or add within.
- Keep checks so that every criterion is still checked after at least one step.
- If the page shows that the requirement cannot be carried out as written, return your best steps and say why in notes.`,
  build: (input) => [
    {
      type: 'text',
      text: [
        `<requirement>\n${input.requirement}\n</requirement>`,
        `Acceptance criteria (fixed):\n${describeCriteria(input.criteria)}`,
        `Steps that ran successfully:\n${
          input.verified.length > 0
            ? input.verified.map((v) => `${v.step.id} (${v.step.intent}): ${v.code}`).join('\n')
            : '(none)'
        }`,
        `Failed step:\n\`\`\`json\n${JSON.stringify(input.failed.step)}\n\`\`\`\nCode: ${input.failed.code}\nWhy it failed: ${input.failed.error}`,
        describeSnapshot('Page when it failed', input.failed.page),
        `Steps planned after it:\n${
          input.remaining.length > 0
            ? `\`\`\`json\n${JSON.stringify(input.remaining, null, 1)}\n\`\`\``
            : '(none)'
        }`,
      ].join('\n\n'),
    },
  ],
});

export function describeCriteria(criteria: readonly Criterion[]): string {
  return criteria
    .map((c) => {
      const values =
        c.expectedValues.length > 0 ? c.expectedValues.map((v) => JSON.stringify(v)).join(', ') : 'none';
      return `- ${c.id}: ${c.description} Expected values: ${values}`;
    })
    .join('\n');
}

export function describeSteps(steps: readonly Step[]): string {
  return steps.map((s) => `${s.id} (${s.intent}): ${stepCode(s)}`).join('\n');
}
