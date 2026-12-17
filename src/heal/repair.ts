import { z } from 'zod';
import { describeSnapshot, type PageSnapshot } from '../explore/snapshot.js';
import { stepCode, targetCode } from '../explore/target.js';
import { definePrompt } from '../llm/prompt.js';
import { AttemptsExhausted, askStructured } from '../llm/structured.js';
import type { LlmProvider } from '../llm/types.js';
import { describeCriteria } from '../plan/prompts.js';
import { TargetSchema, type Criterion, type Step, type Target } from '../plan/schema.js';
import { normalizeText } from '../validate/matchers.js';

/**
 * The model's part in a repair: it looks at the page as it is now and names the element a step
 * or an assertion should use. That is all it is asked. Its answer is checked against the page
 * snapshot it cites, applied to the test by testwarden, guarded and run.
 */

/** The model found nothing that does what the step or assertion is for, or no answer held up. */
export class NoRepair extends Error {
  override name = 'NoRepair';
}

const FIND_RULES = `- Locate the element the way a user would: by role and accessible name, by label, by visible text or by placeholder, with the name exactly as the snapshot shows it.
- Set exact to true, or add within (a container such as a form, a dialog, a row or a named region), when the name is also part of another element's name.
- Copy into evidence the line of the snapshot that shows the element, character for character.`;

export const StepRepairSchema = z.strictObject({
  found: z.boolean().describe('False when nothing on the page does what the step is for.'),
  action: z
    .enum(['click', 'fill', 'select', 'check', 'uncheck', 'press'])
    .describe('The same action, or select instead of fill (and back) when the field became a list.'),
  target: TargetSchema,
  evidence: z.string().describe('The line of the page snapshot that shows the element, copied exactly.'),
  notes: z.array(z.string()),
});

export type StepRepair = z.infer<typeof StepRepairSchema>;

export interface StepRepairInput {
  requirement: string;
  criteria: readonly Criterion[];
  /** Steps that ran successfully before the one that failed. */
  verified: { step: Step; code: string }[];
  failed: { step: Step; code: string; error: string; page: PageSnapshot };
}

export const REPAIR_STEP_PROMPT = definePrompt<StepRepairInput>({
  id: 'repair-step',
  version: 1,
  system: `You repair one step of an end-to-end test after the web application's interface changed. The step used to work; now its element cannot be found or used. You choose the element on the current page that does what the step is for.

A program checks your answer against the page snapshot, performs the step in a real browser and runs the whole test again. It also makes sure the test's assertions stay exactly as they were, so a wrong choice cannot make the test pass; it can only waste a try.

You are given the requirement, its acceptance criteria, the steps that already ran, the step that failed and why, and the accessibility snapshot of the page where the step must now be performed.

Rules:
- Do what the step is for, with the same value. Only the element, and how it is found, may change.
- Keep the action, unless the kind of field changed: use select for a drop-down list (combobox or listbox) and fill for a text box.
${FIND_RULES}
- If nothing on the page does what the step is for, set found to false and say what you looked for in notes. Never choose an element that does something else.`,
  build: (input) => [
    {
      type: 'text',
      text: [
        `<requirement>\n${input.requirement}\n</requirement>`,
        `Acceptance criteria:\n${describeCriteria(input.criteria)}`,
        `Steps that ran successfully:\n${
          input.verified.length > 0
            ? input.verified.map((v) => `${v.step.id} (${v.step.intent}): ${v.code}`).join('\n')
            : '(none)'
        }`,
        `Failed step:\n\`\`\`json\n${JSON.stringify(input.failed.step)}\n\`\`\`\nCode: ${input.failed.code}\nWhy it failed: ${input.failed.error}`,
        describeSnapshot('Page where the step must be performed', input.failed.page),
      ].join('\n\n'),
    },
  ],
});

/** Steps whose action may be swapped for another in the same group. Every other action stays. */
const INTERCHANGEABLE: readonly (readonly Step['action'][])[] = [['fill', 'select']];

/** The step with its element, and between fill and select its action, replaced. Nothing else. */
export function repairedStep(step: Step, answer: Pick<StepRepair, 'action' | 'target'>): Step {
  return { ...step, action: answer.action, target: answer.target };
}

/** Why an answer cannot be used, as sentences for the model's next try. Empty means usable. */
export function stepRepairProblems(step: Step, answer: StepRepair, aria: string): string[] {
  const problems: string[] = [];
  const sameKind =
    answer.action === step.action ||
    INTERCHANGEABLE.some((group) => group.includes(answer.action) && group.includes(step.action));
  if (!sameKind) {
    problems.push(
      `The action must stay ${step.action}; ${answer.action} would make the step do something else.`,
    );
  }
  problems.push(...evidenceProblems(answer.target, answer.evidence, aria));
  if (problems.length === 0 && stepCode(repairedStep(step, answer)) === stepCode(step)) {
    problems.push('That is the step that failed. Choose how to find the element on the page as it is now.');
  }
  return problems;
}

export async function proposeStepRepair(
  provider: LlmProvider,
  input: StepRepairInput,
  options: { maxAttempts: number },
): Promise<{ step: Step; evidence: string; notes: string[] }> {
  const { step, page } = input.failed;
  try {
    const { value } = await askStructured({
      provider,
      purpose: 'repair-step',
      prompt: REPAIR_STEP_PROMPT,
      input,
      schema: StepRepairSchema,
      maxAttempts: options.maxAttempts,
      check: (answer) => (answer.found ? stepRepairProblems(step, answer, page.aria) : []),
    });
    if (!value.found) {
      throw new NoRepair(
        `Nothing on ${page.path} does what ${step.id} is for (${step.intent}).${notesText(value.notes)}`,
      );
    }
    return { step: repairedStep(step, value), evidence: value.evidence.trim(), notes: value.notes };
  } catch (error) {
    if (error instanceof AttemptsExhausted) {
      throw new NoRepair(
        `No usable repair for ${step.id} after ${error.attempts.length} tries. ${lastProblems(error)}`,
      );
    }
    throw error;
  }
}

export const AssertionTargetSchema = z.strictObject({
  found: z.boolean().describe('False when the expected text is not on the page.'),
  target: TargetSchema,
  evidence: z.string().describe('The line of the page snapshot that shows the element, copied exactly.'),
  notes: z.array(z.string()),
});

export type AssertionTarget = z.infer<typeof AssertionTargetSchema>;

export interface AssertionTargetInput {
  requirement: string;
  criterion: Criterion;
  /** The assertion statement as written in the test. */
  assertion: string;
  /** The locator it uses now. */
  locator: string;
  error: string;
  page: { path: string; aria: string };
}

export const REPAIR_ASSERTION_PROMPT = definePrompt<AssertionTargetInput>({
  id: 'repair-assertion-target',
  version: 1,
  system: `You repair where one assertion of an end-to-end test looks, after the web application's interface changed. What the assertion checks is fixed: the same matcher and the same expected text. Only the element it checks may change.

A program applies your answer to the test, refuses it if the assertion would check less than before, and runs the test again.

You are given the requirement, the acceptance criterion the assertion checks, the assertion, why it failed, and the accessibility snapshot of the page where it runs.

Rules:
- Choose the element that should hold the expected text: the smallest named element that contains it, such as a region, a list item, a table row, a dialog or a status message. Never the whole page or the main landmark.
${FIND_RULES}
- If the page does not show the expected text, set found to false. Never choose an element only because the assertion would pass on it.`,
  build: (input) => [
    {
      type: 'text',
      text: [
        `<requirement>\n${input.requirement}\n</requirement>`,
        `Criterion the assertion checks:\n${describeCriteria([input.criterion])}`,
        `Assertion:\n\`\`\`ts\n${input.assertion}\n\`\`\`\nIts element is located with: ${input.locator}\nWhy it failed: ${input.error}`,
        `Page where the assertion runs (path ${input.page.path}):\n\`\`\`yaml\n${input.page.aria}\n\`\`\``,
      ].join('\n\n'),
    },
  ],
});

const WHOLE_PAGE_ROLES: ReadonlySet<string> = new Set(['main', 'document', 'application']);

export function assertionTargetProblems(
  answer: AssertionTarget,
  aria: string,
  currentLocator: string,
): string[] {
  const problems = evidenceProblems(answer.target, answer.evidence, aria);
  if (answer.target.by === 'role' && answer.target.role && WHOLE_PAGE_ROLES.has(answer.target.role)) {
    problems.push(
      `The ${answer.target.role} landmark is the whole page. Choose the element that holds the value.`,
    );
  }
  if (problems.length === 0 && squash(targetCode(answer.target)) === squash(currentLocator)) {
    problems.push('That is the locator that failed. Choose the element on the page as it is now.');
  }
  return problems;
}

/**
 * Asks for the element an assertion should check. `verify` applies the answer to the test and
 * returns the assertion guard's objections, which go back to the model like any other problem.
 */
export async function proposeAssertionTarget(
  provider: LlmProvider,
  input: AssertionTargetInput,
  options: { maxAttempts: number; verify: (target: Target) => string[] },
): Promise<{ target: Target; evidence: string; notes: string[] }> {
  try {
    const { value } = await askStructured({
      provider,
      purpose: 'repair-assertion-target',
      prompt: REPAIR_ASSERTION_PROMPT,
      input,
      schema: AssertionTargetSchema,
      maxAttempts: options.maxAttempts,
      check: (answer) => {
        if (!answer.found) return [];
        const problems = assertionTargetProblems(answer, input.page.aria, input.locator);
        return problems.length > 0 ? problems : options.verify(answer.target);
      },
    });
    if (!value.found) {
      throw new NoRepair(
        `The page does not show what ${input.criterion.id} expects, so there is nothing to point the assertion at.${notesText(value.notes)}`,
      );
    }
    return { target: value.target, evidence: value.evidence.trim(), notes: value.notes };
  } catch (error) {
    if (error instanceof AttemptsExhausted) {
      throw new NoRepair(
        `No usable repair for ${input.criterion.id} after ${error.attempts.length} tries. ${lastProblems(error)}`,
      );
    }
    throw error;
  }
}

/** The cited line must be on the page, and must show the name the locator uses. */
function evidenceProblems(target: Target, evidence: string, aria: string): string[] {
  const cited = normalizeText(evidence);
  if (cited === '' || !normalizeText(aria).includes(cited)) {
    return [
      `The evidence must be a line copied from the page snapshot, and this is not in it: ${JSON.stringify(evidence)}`,
    ];
  }
  if (!cited.includes(normalizeText(target.name))) {
    return [
      `The evidence line does not show the name "${target.name}". Cite the line of the element you chose.`,
    ];
  }
  if (target.by === 'role' && !target.role) return ['A target located by role needs a role.'];
  return [];
}

function lastProblems(error: AttemptsExhausted): string {
  const problems = error.attempts.at(-1)?.problems ?? [];
  return problems.length > 0 ? `Last problems: ${problems.join(' ')}` : '';
}

function notesText(notes: readonly string[]): string {
  return notes.length > 0 ? ` ${notes.join(' ')}` : '';
}

function squash(code: string): string {
  return code.replace(/\s+/g, '').replace(/"/g, "'");
}
