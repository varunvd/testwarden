import ts from 'typescript';
import { calleeName, canonical, isAwaited, lineOf, stringsIn, walk, type TestSource } from './source.js';

/** Matchers that retry until the page matches. They return promises and must be awaited. */
export const WEB_FIRST_MATCHERS: ReadonlySet<string> = new Set([
  'toBeAttached',
  'toBeChecked',
  'toBeDisabled',
  'toBeEditable',
  'toBeEmpty',
  'toBeEnabled',
  'toBeFocused',
  'toBeHidden',
  'toBeInViewport',
  'toBeVisible',
  'toContainClass',
  'toContainText',
  'toHaveAccessibleDescription',
  'toHaveAccessibleErrorMessage',
  'toHaveAccessibleName',
  'toHaveAttribute',
  'toHaveClass',
  'toHaveCount',
  'toHaveCSS',
  'toHaveId',
  'toHaveJSProperty',
  'toHaveRole',
  'toHaveScreenshot',
  'toHaveText',
  'toHaveTitle',
  'toHaveURL',
  'toHaveValue',
  'toHaveValues',
  'toMatchAriaSnapshot',
  'toBeOK',
  'toPass',
]);

/** Steps the plan can contain, by the method that performs them. */
export const STEP_METHODS: ReadonlySet<string> = new Set([
  'goto',
  'click',
  'fill',
  'selectOption',
  'check',
  'uncheck',
  'press',
]);

/** Playwright calls that return promises. Not awaiting one means the test races ahead of it. */
export const ASYNC_PAGE_METHODS: ReadonlySet<string> = new Set([
  ...STEP_METHODS,
  'blur',
  'clear',
  'dblclick',
  'dragTo',
  'focus',
  'goBack',
  'goForward',
  'hover',
  'pressSequentially',
  'reload',
  'selectText',
  'setChecked',
  'setInputFiles',
  'tap',
  'type',
  'waitForLoadState',
  'waitForURL',
  'allInnerTexts',
  'allTextContents',
  'count',
  'getAttribute',
  'innerText',
  'inputValue',
  'isChecked',
  'isDisabled',
  'isEnabled',
  'isHidden',
  'isVisible',
  'textContent',
]);

export interface AssertionInfo {
  node: ts.CallExpression;
  line: number;
  kind: 'expect' | 'soft' | 'poll';
  /** The criterion id the message starts with, such as AC-2. */
  tag: string | null;
  message: string | null;
  /** Canonical text of what is checked, e.g. page.getByRole("region",{name:"Order summary"}). */
  subject: string;
  matcher: string;
  negated: boolean;
  /** Canonical text of the matcher's arguments. */
  args: string;
  /** String values in the matcher's arguments. */
  expectedStrings: string[];
  /** String values in the subject, such as the name in getByRole. */
  subjectStrings: string[];
  awaited: boolean;
}

export interface ActionInfo {
  node: ts.CallExpression;
  line: number;
  method: string;
  /** Canonical text of the whole call, e.g. page.getByLabel("Quantity").fill("2"). */
  call: string;
  awaited: boolean;
}

export interface Inspection {
  calls: ts.CallExpression[];
  assertions: AssertionInfo[];
  actions: ActionInfo[];
  /** Calls of `test(...)` itself. */
  tests: ts.CallExpression[];
}

const TAG = /^\s*(AC-\d+)\b/;

export function inspect(source: TestSource): Inspection {
  const calls: ts.CallExpression[] = [];
  walk(source.file, (node) => {
    if (ts.isCallExpression(node)) calls.push(node);
  });

  const assertions: AssertionInfo[] = [];
  const actions: ActionInfo[] = [];
  for (const call of calls) {
    const assertion = asAssertion(source, call);
    if (assertion) {
      assertions.push(assertion);
      continue;
    }
    const method = calleeName(call);
    if (method && ASYNC_PAGE_METHODS.has(method) && ts.isPropertyAccessExpression(call.expression)) {
      actions.push({
        node: call,
        line: lineOf(source, call),
        method,
        call: canonical(call, source.consts),
        awaited: isAwaited(call),
      });
    }
  }
  const tests = calls.filter((call) => ts.isIdentifier(call.expression) && call.expression.text === 'test');
  return { calls, assertions, actions, tests };
}

/** Reads `expect(subject, 'AC-1 ...').not.toHaveText('...')` and its soft and poll forms. */
function asAssertion(source: TestSource, call: ts.CallExpression): AssertionInfo | undefined {
  if (!ts.isPropertyAccessExpression(call.expression)) return undefined;
  const matcher = call.expression.name.text;
  let target: ts.Expression = call.expression.expression;
  let negated = false;
  while (ts.isPropertyAccessExpression(target) && ['not', 'resolves', 'rejects'].includes(target.name.text)) {
    if (target.name.text === 'not') negated = !negated;
    target = target.expression;
  }
  if (!ts.isCallExpression(target)) return undefined;
  const kind = expectKind(target.expression);
  if (!kind) return undefined;

  const [subject, messageArg] = target.arguments;
  const message =
    messageArg && (ts.isStringLiteral(messageArg) || ts.isNoSubstitutionTemplateLiteral(messageArg))
      ? messageArg.text
      : (messageArg?.getText(source.file) ?? null);
  return {
    node: call,
    line: lineOf(source, call),
    kind,
    tag: message ? (TAG.exec(message)?.[1] ?? null) : null,
    message,
    subject: subject ? canonical(subject, source.consts) : '',
    matcher,
    negated,
    args: call.arguments.map((a) => canonical(a, source.consts)).join(','),
    expectedStrings: call.arguments.flatMap((a) => stringsIn(a, source.consts)),
    subjectStrings: subject ? stringsIn(subject, source.consts) : [],
    awaited: isAwaited(call),
  };
}

function expectKind(callee: ts.Expression): AssertionInfo['kind'] | undefined {
  if (ts.isIdentifier(callee) && callee.text === 'expect') return 'expect';
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'expect'
  ) {
    if (callee.name.text === 'soft') return 'soft';
    if (callee.name.text === 'poll') return 'poll';
  }
  return undefined;
}
