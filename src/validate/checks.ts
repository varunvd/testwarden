import ts from 'typescript';
import { stepCode } from '../explore/target.js';
import type { Criterion, Step } from '../plan/schema.js';
import { STEP_METHODS, WEB_FIRST_MATCHERS, type ActionInfo, type Inspection } from './inspect.js';
import { calleeName, canonicalSnippet, lineOf, rootIdentifier, walk, type TestSource } from './source.js';

/** Every check the validator runs, with the sentence the report shows for it. */
export const CHECKS = {
  typescript: 'Type-checks against the Playwright types',
  lint: 'Passes ESLint with the Playwright plugin',
  structure: "One test, nothing imported but '@playwright/test', only the page fixture",
  'steps-intact': 'Performs every verified step, in order',
  'stable-locators': 'Finds elements by role, label, text or placeholder: no CSS, XPath or nth-child',
  'no-hard-waits': 'No fixed waits such as waitForTimeout',
  'no-focused-or-skipped': 'No test.only, test.skip, test.fixme or test.fail',
  'no-app-tampering': 'Does not route, mock, evaluate in or rewrite the application',
  'relative-navigation': 'Navigates by path, so the same test runs against any deployment',
  awaited: 'Awaits every action and assertion',
  'no-conditional-logic': 'No try/catch, conditionals or loops that could skip a check',
  'no-weak-assertions': 'No assertions that cannot fail',
  'criteria-covered': 'Every assertion names a criterion, and every criterion has an assertion',
  'expected-values-asserted': 'Asserts every expected value from the plan',
} as const;

export type CheckId = keyof typeof CHECKS;

export interface Finding {
  check: CheckId;
  severity: 'error' | 'warning';
  line?: number;
  message: string;
}

export interface CheckContext {
  criteria: readonly Criterion[];
  steps: readonly Step[];
}

type StaticCheck = (source: TestSource, found: Inspection, context: CheckContext) => Finding[];

const structure: StaticCheck = (source, found) => {
  const findings: Finding[] = [];
  const error = (message: string, node?: ts.Node): Finding => ({
    check: 'structure',
    severity: 'error',
    ...(node ? { line: lineOf(source, node) } : {}),
    message,
  });

  for (const statement of source.file.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const from = statement.moduleSpecifier.text;
      if (from !== '@playwright/test')
        findings.push(error(`Import only from '@playwright/test', not '${from}'.`, statement));
    }
    const exported =
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement) ||
      (ts.canHaveModifiers(statement) &&
        (ts.getModifiers(statement) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
    if (exported) findings.push(error('A test file exports nothing.', statement));
  }

  if (found.tests.length === 0) findings.push(error('There is no test(...) call.'));
  if (found.tests.length > 1)
    findings.push(error(`Write exactly one test; this file has ${found.tests.length}.`, found.tests[1]));

  for (const call of found.calls) {
    const callee = call.expression;
    if (
      ts.isPropertyAccessExpression(callee) &&
      rootIdentifier(callee) === 'test' &&
      ['beforeEach', 'afterEach', 'beforeAll', 'afterAll', 'describe', 'use'].includes(callee.name.text)
    ) {
      findings.push(
        error(`Do not use test.${callee.name.text}: everything goes in the one test, top to bottom.`, call),
      );
    }
  }

  for (const test of found.tests) {
    const body = test.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
    const parameter =
      body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body)) ? body.parameters[0] : undefined;
    if (!parameter) continue;
    if (!ts.isObjectBindingPattern(parameter.name)) {
      findings.push(error('Destructure the fixtures: async ({ page }) => { ... }.', parameter));
      continue;
    }
    for (const element of parameter.name.elements) {
      const name = element.propertyName?.getText(source.file) ?? element.name.getText(source.file);
      if (name !== 'page') findings.push(error(`Use only the page fixture, not ${name}.`, element));
    }
  }
  return findings;
};

export interface AlignedStep {
  step: Step;
  /** The step's verified code, as the walk ran it. */
  code: string;
  /** The action in the test that performs it, if there is one. */
  action: ActionInfo | undefined;
}

/**
 * Pairs each planned step with the action that performs it: the first action after the previous
 * step's whose code is the step's verified code. A step with no such action is missing.
 */
export function alignSteps(actions: readonly ActionInfo[], steps: readonly Step[]): AlignedStep[] {
  const performed = actions.filter((a) => STEP_METHODS.has(a.method));
  let cursor = 0;
  return steps.map((step) => {
    const code = stepCode(step);
    const expected = canonicalSnippet(code);
    const index = performed.findIndex((action, i) => i >= cursor && action.call === expected);
    if (index === -1) return { step, code, action: undefined };
    cursor = index + 1;
    return { step, code, action: performed[index] };
  });
}

const stepsIntact: StaticCheck = (_source, found, context) => {
  const aligned = alignSteps(found.actions, context.steps);
  const findings: Finding[] = aligned
    .filter((a) => !a.action)
    .map(({ step, code }) => ({
      check: 'steps-intact',
      severity: 'error',
      message: `Step ${step.id} (${step.intent}) is missing, changed or out of order. Perform it with its verified code: ${code}`,
    }));
  const planned = new Set(aligned.map((a) => a.action));
  for (const action of found.actions) {
    if (STEP_METHODS.has(action.method) && !planned.has(action)) {
      findings.push({
        check: 'steps-intact',
        severity: 'warning',
        line: action.line,
        message:
          'This action is not one of the verified steps, so it was never tried on the live application.',
      });
    }
  }
  return findings;
};

const RAW_SELECTOR_METHODS = new Set([
  'locator',
  '$',
  '$$',
  '$eval',
  '$$eval',
  'waitForSelector',
  'frameLocator',
  'querySelector',
  'querySelectorAll',
]);
const SELECTOR_TEXT = /nth-child|nth-of-type|xpath=|css=|>>|^\/\//;

const stableLocators: StaticCheck = (source, found) => {
  const findings: Finding[] = [];
  for (const call of found.calls) {
    const name = calleeName(call);
    if (!name || !ts.isPropertyAccessExpression(call.expression)) continue;
    const line = lineOf(source, call);
    if (RAW_SELECTOR_METHODS.has(name)) {
      findings.push({
        check: 'stable-locators',
        severity: 'error',
        line,
        message: `${name}() takes a CSS or XPath selector, which breaks when markup changes. Use getByRole, getByLabel, getByText or getByPlaceholder.`,
      });
    } else if (name === 'getByTestId') {
      findings.push({
        check: 'stable-locators',
        severity: 'warning',
        line,
        message: 'getByTestId relies on test ids rather than what users see. Prefer getByRole or getByLabel.',
      });
    } else if (name === 'nth' || name === 'first' || name === 'last') {
      findings.push({
        check: 'stable-locators',
        severity: 'warning',
        line,
        message: `${name}() picks an element by position, which breaks when the order changes. Narrow by name or by a container instead.`,
      });
    }
  }
  walk(source.file, (node) => {
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      SELECTOR_TEXT.test(node.text)
    ) {
      findings.push({
        check: 'stable-locators',
        severity: 'error',
        line: lineOf(source, node),
        message: `"${node.text}" looks like a CSS or XPath selector. Find the element by role, label or text instead.`,
      });
    }
  });
  return findings;
};

const noHardWaits: StaticCheck = (source, found) =>
  found.calls
    .filter((call) => ['waitForTimeout', 'setTimeout', 'setInterval'].includes(calleeName(call) ?? ''))
    .map((call) => ({
      check: 'no-hard-waits',
      severity: 'error',
      line: lineOf(source, call),
      message: `${calleeName(call)}() waits a fixed time: slow when the app is fast, flaky when it is slow. Wait for what the user would see with a web-first assertion.`,
    }));

const noFocusedOrSkipped: StaticCheck = (source) => {
  const findings: Finding[] = [];
  walk(source.file, (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ['only', 'skip', 'fixme', 'fail'].includes(node.name.text) &&
      ['test', 'describe', 'it'].includes(rootIdentifier(node.expression) ?? '')
    ) {
      findings.push({
        check: 'no-focused-or-skipped',
        severity: 'error',
        line: lineOf(source, node),
        message: `.${node.name.text} changes which tests run or what counts as passing. Remove it.`,
      });
    }
  });
  return findings;
};

const TAMPERING_METHODS = new Set([
  'route',
  'unroute',
  'unrouteAll',
  'routeFromHAR',
  'routeWebSocket',
  'evaluate',
  'evaluateHandle',
  'evaluateAll',
  'addInitScript',
  'addScriptTag',
  'addStyleTag',
  'setContent',
  'exposeFunction',
  'exposeBinding',
  'setExtraHTTPHeaders',
  'setOffline',
]);

const noAppTampering: StaticCheck = (source, found) =>
  found.calls
    .filter(
      (call) =>
        ts.isPropertyAccessExpression(call.expression) && TAMPERING_METHODS.has(calleeName(call) ?? ''),
    )
    .map((call) => ({
      check: 'no-app-tampering',
      severity: 'error',
      line: lineOf(source, call),
      message: `${calleeName(call)}() changes or reaches inside the application, so the test could pass while the real application is broken. Use the page only as a user would.`,
    }));

const relativeNavigation: StaticCheck = (source, found) => {
  const findings: Finding[] = [];
  for (const call of found.calls) {
    if (calleeName(call) !== 'goto' || !ts.isPropertyAccessExpression(call.expression)) continue;
    const [target] = call.arguments;
    const path =
      target && (ts.isStringLiteral(target) || ts.isNoSubstitutionTemplateLiteral(target))
        ? target.text
        : null;
    if (path === null || !path.startsWith('/')) {
      findings.push({
        check: 'relative-navigation',
        severity: 'error',
        line: lineOf(source, call),
        message:
          "page.goto must take a literal path such as '/cart', so the configured baseURL decides which deployment is tested.",
      });
    }
  }
  return findings;
};

const awaited: StaticCheck = (_source, found) => {
  const findings: Finding[] = [];
  for (const a of found.assertions) {
    if (!a.awaited && (WEB_FIRST_MATCHERS.has(a.matcher) || a.kind === 'poll')) {
      findings.push({
        check: 'awaited',
        severity: 'error',
        line: a.line,
        message: `${a.matcher}() retries until the page matches, but only if awaited. Add await.`,
      });
    }
  }
  for (const action of found.actions) {
    if (!action.awaited) {
      findings.push({
        check: 'awaited',
        severity: 'error',
        line: action.line,
        message: `${action.method}() returns a promise that is not awaited, so the test runs ahead of the page. Add await.`,
      });
    }
  }
  return findings;
};

const noConditionalLogic: StaticCheck = (source) => {
  const findings: Finding[] = [];
  const flag = (node: ts.Node, message: string) =>
    findings.push({ check: 'no-conditional-logic', severity: 'error', line: lineOf(source, node), message });
  walk(source.file, (node) => {
    if (ts.isTryStatement(node)) flag(node, 'try/catch can swallow a failed assertion. Remove it.');
    else if (ts.isIfStatement(node) || ts.isSwitchStatement(node) || ts.isConditionalExpression(node)) {
      flag(node, 'A test takes one path. Conditionals let it skip checks depending on what the page shows.');
    } else if (
      ts.isForStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) {
      flag(
        node,
        'Write each step and assertion out instead of looping, so every check is visible and counted.',
      );
    } else if (ts.isCallExpression(node) && calleeName(node) === 'catch') {
      flag(node, '.catch() can swallow a failure. Remove it.');
    } else if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(node.operatorToken.kind) &&
      containsCall(node)
    ) {
      flag(node, 'A logical operator can skip a call depending on what the page shows. Write the steps out.');
    }
  });
  return findings;
};

function containsCall(node: ts.Node): boolean {
  let found = false;
  walk(node, (n) => {
    if (ts.isCallExpression(n)) found = true;
  });
  return found;
}

const WEAK_MATCHERS = new Set([
  'toBeTruthy',
  'toBeFalsy',
  'toBeDefined',
  'toBeUndefined',
  'toBeNull',
  'toBeNaN',
]);

const noWeakAssertions: StaticCheck = (_source, found) => {
  const findings: Finding[] = [];
  for (const a of found.assertions) {
    if (WEAK_MATCHERS.has(a.matcher)) {
      findings.push({
        check: 'no-weak-assertions',
        severity: 'error',
        line: a.line,
        message: `${a.matcher}() cannot fail on a locator and says little about the page. Assert visible text, a value or a state.`,
      });
    }
    if (/^(".*"|-?\d+(\.\d+)?|true|false|null)$/.test(a.subject)) {
      findings.push({
        check: 'no-weak-assertions',
        severity: 'error',
        line: a.line,
        message: 'This assertion checks a constant, not the page.',
      });
    }
  }
  return findings;
};

const criteriaCovered: StaticCheck = (_source, found, context) => {
  const findings: Finding[] = [];
  const ids = context.criteria.map((c) => c.id);
  const example = ids[0] ?? 'AC-1';
  for (const a of found.assertions) {
    if (!a.tag) {
      findings.push({
        check: 'criteria-covered',
        severity: 'error',
        line: a.line,
        message: `Every expect names the criterion it checks: start its message with the id, as in expect(locator, '${example} ...').`,
      });
    } else if (!ids.includes(a.tag)) {
      findings.push({
        check: 'criteria-covered',
        severity: 'error',
        line: a.line,
        message: `${a.tag} is not a criterion. The criteria are ${ids.join(', ')}.`,
      });
    }
  }
  for (const c of context.criteria) {
    if (!found.assertions.some((a) => a.tag === c.id)) {
      findings.push({
        check: 'criteria-covered',
        severity: 'error',
        message: `${c.id} (${c.description}) has no assertion.`,
      });
    }
  }
  return findings;
};

const expectedValuesAsserted: StaticCheck = (_source, found, context) => {
  const findings: Finding[] = [];
  for (const c of context.criteria) {
    const strings = found.assertions
      .filter((a) => a.tag === c.id && !a.negated)
      .flatMap((a) => [...a.expectedStrings, ...a.subjectStrings])
      .map(normalizeSpace);
    for (const value of c.expectedValues) {
      const wanted = normalizeSpace(value);
      if (wanted === '' || strings.some((s) => s.includes(wanted))) continue;
      findings.push({
        check: 'expected-values-asserted',
        severity: 'error',
        message: `${c.id} expects ${JSON.stringify(value)}, but no ${c.id} assertion contains that text. Assert it as a string, character for character.`,
      });
    }
  }
  return findings;
};

function normalizeSpace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export const STATIC_CHECKS: readonly StaticCheck[] = [
  structure,
  stepsIntact,
  stableLocators,
  noHardWaits,
  noFocusedOrSkipped,
  noAppTampering,
  relativeNavigation,
  awaited,
  noConditionalLogic,
  noWeakAssertions,
  criteriaCovered,
  expectedValuesAsserted,
];
