import { z } from 'zod';
import { describeSnapshot } from '../explore/snapshot.js';
import type { StepOutcome } from '../explore/walk.js';
import { definePrompt } from '../llm/prompt.js';
import { describeCriteria } from '../plan/prompts.js';
import type { Criterion } from '../plan/schema.js';

export const GeneratedTestSchema = z.strictObject({
  code: z.string().describe('The complete test file.'),
  notes: z.array(z.string()).describe('Assumptions made while writing the test.'),
});

export type GeneratedTest = z.infer<typeof GeneratedTestSchema>;

export interface GenerateInput {
  requirement: string;
  title: string;
  criteria: Criterion[];
  /** Steps that all passed together in one walk of the live application. */
  outcomes: StepOutcome[];
}

export const GENERATE_PROMPT = definePrompt<GenerateInput>({
  id: 'generate',
  version: 1,
  system: `You write one Playwright test in TypeScript from a test plan whose steps have already been performed successfully on the live application.

You are given the requirement, the acceptance criteria with the exact values the test must check, each step with the code that performed it, and the accessibility snapshot of the page after each step that has criteria to check.

A program checks the test against these rules and sends it back if any rule is broken:
1. Import only from '@playwright/test': import { test, expect } from '@playwright/test';
2. Exactly one test, test('<title>', async ({ page }) => { ... }), using only the page fixture. No describe blocks, hooks, test.only, test.skip, test.fixme or test.fail.
3. Perform every step, in order, with the code given for it. Put a comment with the step id before each step, such as // S3: add the plant to the cart. You may keep a locator in a const and reuse it.
4. Navigate only with page.goto and a path such as '/cart', never a full URL.
5. Find elements with getByRole, getByLabel, getByText or getByPlaceholder. No page.locator, CSS or XPath selectors. Avoid first(), last() and nth().
6. Check every criterion with at least one awaited web-first assertion, and start the assertion message with the criterion id: await expect(summary, 'AC-1 subtotal').toContainText('Subtotal $68.00'). Every expect names exactly one criterion.
7. Put each expected value of a criterion, character for character, in a string argument of an assertion for that criterion. Use strings, not regular expressions, for expected values.
8. Assert values where they belong: scope the locator to the element that should hold the value, such as a named region, a table row or a dialog, rather than matching the text anywhere on the page. A good assertion fails when the application is wrong.
9. No fixed waits (waitForTimeout, setTimeout), no waitForSelector, no force: true, no try/catch, if, ternaries, loops or .catch(). No page.evaluate, page.route or anything else that changes the application. Web-first assertions wait on their own.
10. No assertions that cannot fail, such as toBeTruthy() or toBeDefined() on a locator.

Return the complete file in code, and any assumptions in notes.`,
  build: (input) => {
    const checkpoints = input.outcomes.filter((o) => o.step.checks.length > 0);
    return [
      {
        type: 'text',
        text: [
          `<requirement>\n${input.requirement}\n</requirement>`,
          `Test title: ${input.title}`,
          `Acceptance criteria:\n${describeCriteria(input.criteria)}`,
          `Steps, each performed successfully on the live application:\n${input.outcomes
            .map((o) => {
              const checks =
                o.step.checks.length > 0 ? ` [check ${o.step.checks.join(', ')} after this step]` : '';
              return `${o.step.id} (${o.step.intent})${checks}: ${o.code}`;
            })
            .join('\n')}`,
          ...checkpoints.map((o) => describeSnapshot(`Page after ${o.step.id}`, o.snapshot)),
        ].join('\n\n'),
        cacheBreakpoint: true,
      },
    ];
  },
});
