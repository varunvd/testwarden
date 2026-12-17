import ts from 'typescript';
import { inspect, type AssertionInfo } from '../validate/inspect.js';
import { isWholePage, keepsOrStrengthens, STATE_MATCHERS, subjectNames } from '../validate/matchers.js';
import { parseTest, type TestSource } from '../validate/source.js';

/**
 * The assertion guard. A repair may change how a test finds its elements, never what it checks.
 * It compares every assertion before and after a repair and refuses the repair if any assertion
 * was removed, loosened, inverted, made soft, given another expected value, or put where it can
 * be skipped. It reads the code's syntax tree; it does not ask the model what changed.
 */

export const GUARD_RULES = {
  removed: 'An assertion was removed',
  'matcher-loosened': 'A matcher was swapped for a weaker one',
  'expected-changed': 'An expected value or matcher option changed',
  'negation-changed': '.not was added or removed',
  'made-soft': 'An assertion was made soft or polled',
  'name-changed': 'A state assertion now looks for a different name',
  'whole-page': 'An assertion was moved onto the whole page',
  'can-be-skipped': 'An assertion sits where it can be skipped',
  'not-awaited': 'An assertion is not awaited',
} as const;

export type GuardRule = keyof typeof GUARD_RULES;

export interface GuardViolation {
  rule: GuardRule;
  criterion: string | null;
  /** Line in the repaired test, or in the original for a removed assertion. */
  line: number | null;
  message: string;
}

export interface GuardedAssertion {
  criterion: string | null;
  before: string | null;
  after: string | null;
  /**
   * unchanged, or relocated (same check, element found another way), or strengthened (a matcher
   * that implies the old one), or added. violated and removed refuse the repair.
   */
  change: 'unchanged' | 'relocated' | 'strengthened' | 'added' | 'violated' | 'removed';
}

export interface GuardResult {
  ok: boolean;
  violations: GuardViolation[];
  assertions: GuardedAssertion[];
}

interface Read {
  info: AssertionInfo;
  /** The assertion as written, on one line. */
  text: string;
  /** Why it could be skipped, if it could. */
  skippable: string | null;
}

export function guardAssertions(beforeCode: string, afterCode: string): GuardResult {
  const before = readAssertions(parseTest(beforeCode));
  const after = readAssertions(parseTest(afterCode));
  const violations: GuardViolation[] = [];
  const assertions: GuardedAssertion[] = [];

  // Every assertion before needs its own counterpart after, in the same criterion, that checks
  // the same thing or more.
  const tags = [...new Set([...before, ...after].map((a) => a.info.tag))];
  for (const tag of tags) {
    const old = before.filter((a) => a.info.tag === tag);
    const repaired = after.filter((a) => a.info.tag === tag);
    const partners = pair(old, repaired);
    old.forEach((a, i) => {
      const b = partners[i];
      if (!b) {
        violations.push({
          rule: 'removed',
          criterion: tag,
          line: a.info.line,
          message: `${label(tag)} lost an assertion: ${a.text}`,
        });
        assertions.push({ criterion: tag, before: a.text, after: null, change: 'removed' });
        return;
      }
      const found = compare(a, b);
      violations.push(...found);
      const matcherChanged = a.info.matcher !== b.info.matcher;
      const subjectChanged = a.info.subject !== b.info.subject;
      assertions.push({
        criterion: tag,
        before: a.text,
        after: b.text,
        change:
          found.length > 0
            ? 'violated'
            : matcherChanged
              ? 'strengthened'
              : subjectChanged
                ? 'relocated'
                : 'unchanged',
      });
    });
    for (const b of repaired.filter((r) => !partners.includes(r))) {
      assertions.push({ criterion: tag, before: null, after: b.text, change: 'added' });
    }
  }

  // Wherever it came from, every assertion in the repaired test must run, and be waited for.
  for (const b of after) {
    if (b.skippable) {
      violations.push({
        rule: 'can-be-skipped',
        criterion: b.info.tag,
        line: b.info.line,
        message: `${label(b.info.tag)}: ${b.text} is ${b.skippable}, so it can be skipped.`,
      });
    } else if (!b.info.awaited) {
      violations.push({
        rule: 'not-awaited',
        criterion: b.info.tag,
        line: b.info.line,
        message: `${label(b.info.tag)}: ${b.text} is not awaited, so the test can end before it fails.`,
      });
    }
  }
  return { ok: violations.length === 0, violations, assertions };
}

/**
 * Each assertion before, paired with its version after: an identical assertion if there is one,
 * else one it may have become (the same check of an element found another way, or a stronger
 * matcher), else the next one in order, whose violations then say what was weakened. An
 * assertion the repair inserted or moved is not mistaken for the one it displaced.
 */
function pair(old: Read[], repaired: Read[]): (Read | undefined)[] {
  const partners: (Read | undefined)[] = old.map(() => undefined);
  const free = new Set(repaired);
  const passes: ((a: Read, b: Read) => boolean)[] = [
    (a, b) =>
      (['kind', 'negated', 'matcher', 'args', 'subject'] as const).every(
        (key) => a.info[key] === b.info[key],
      ),
    (a, b) => compare(a, b).length === 0,
    () => true,
  ];
  for (const matches of passes) {
    old.forEach((a, i) => {
      if (partners[i]) return;
      const b = repaired.find((r) => free.has(r) && matches(a, r));
      if (b) {
        partners[i] = b;
        free.delete(b);
      }
    });
  }
  return partners;
}

/** What changed between an assertion and its repaired version that a repair may not change. */
function compare(a: Read, b: Read): GuardViolation[] {
  const tag = a.info.tag;
  const violation = (rule: GuardRule, message: string): GuardViolation => ({
    rule,
    criterion: tag,
    line: b.info.line,
    message: `${label(tag)}: ${message}`,
  });
  const found: GuardViolation[] = [];

  if (a.info.kind !== b.info.kind && !(a.info.kind === 'soft' && b.info.kind === 'expect')) {
    found.push(violation('made-soft', `expect became expect.${b.info.kind}: ${b.text}`));
  }
  if (a.info.negated !== b.info.negated) {
    found.push(
      violation('negation-changed', `${b.info.negated ? '.not was added' : '.not was removed'}: ${b.text}`),
    );
  }
  if (!keepsOrStrengthens(a.info.matcher, b.info.matcher)) {
    found.push(
      violation(
        'matcher-loosened',
        `${a.info.matcher} became ${b.info.matcher}, which checks less or something else.`,
      ),
    );
  }
  if (a.info.args !== b.info.args) {
    found.push(
      violation('expected-changed', `the expected value changed from (${a.info.args}) to (${b.info.args}).`),
    );
  }
  if (a.info.subject !== b.info.subject) {
    if (STATE_MATCHERS.has(a.info.matcher)) {
      const was = subjectNames(a.info.subjectStrings);
      const now = subjectNames(b.info.subjectStrings);
      if (JSON.stringify(was) !== JSON.stringify(now)) {
        found.push(
          violation(
            'name-changed',
            `${a.info.matcher} checks the element itself, so its name is the expected value: ${quoteAll(was)} became ${quoteAll(now)}.`,
          ),
        );
      }
    }
    if (isWholePage(b.info.subject) && !isWholePage(a.info.subject)) {
      found.push(violation('whole-page', `${b.text} checks the whole page instead of one element.`));
    }
  }
  return found;
}

function readAssertions(source: TestSource): Read[] {
  return inspect(source).assertions.map((info) => ({
    info,
    text: oneLine(statementOf(info.node).getText(source.file)),
    skippable: skippableBecause(info.node),
  }));
}

function statementOf(node: ts.Node): ts.Node {
  let current = node;
  while (current.parent && !ts.isBlock(current.parent) && !ts.isSourceFile(current.parent)) {
    current = current.parent;
  }
  return current;
}

/**
 * Why the assertion might not run, looking outwards to the test body: a branch, a loop, a try
 * block, a short-circuit, a .catch(), or a function that is not the test itself or a test.step.
 */
function skippableBecause(node: ts.Node): string | null {
  for (let child = node, current = node.parent; current; child = current, current = current.parent) {
    if (ts.isIfStatement(current) || ts.isConditionalExpression(current) || ts.isSwitchStatement(current)) {
      return 'inside a condition';
    }
    if (ts.isTryStatement(current) || ts.isCatchClause(current)) return 'inside try/catch';
    if (
      ts.isForStatement(current) ||
      ts.isForInStatement(current) ||
      ts.isForOfStatement(current) ||
      ts.isWhileStatement(current) ||
      ts.isDoStatement(current)
    ) {
      return 'inside a loop';
    }
    if (
      ts.isBinaryExpression(current) &&
      current.right === child &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(current.operatorToken.kind)
    ) {
      return 'on the right of a short-circuit';
    }
    if (
      ts.isPropertyAccessExpression(current) &&
      current.expression === child &&
      current.name.text === 'catch'
    ) {
      return 'followed by .catch()';
    }
    if (
      ts.isArrowFunction(current) ||
      ts.isFunctionExpression(current) ||
      ts.isFunctionDeclaration(current)
    ) {
      return isTestBody(current) ? null : 'inside a callback';
    }
  }
  return null;
}

/** The callback of test(...) or of test.step(...). */
function isTestBody(fn: ts.Node): boolean {
  const call = fn.parent;
  if (!call || !ts.isCallExpression(call) || !call.arguments.includes(fn as ts.Expression)) return false;
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text === 'test';
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'test' &&
    callee.name.text === 'step'
  );
}

function label(tag: string | null): string {
  return tag ?? 'An assertion without a criterion';
}

function quoteAll(names: readonly string[]): string {
  return names.length > 0 ? names.map((n) => JSON.stringify(n)).join(', ') : '(no name)';
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim();
}
