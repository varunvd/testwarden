import ts from 'typescript';
import { stepCode } from '../explore/target.js';
import type { Step } from '../plan/schema.js';
import { alignSteps } from '../validate/index.js';
import { inspect } from '../validate/inspect.js';
import { endLineOf, lineOf, parseTest, walk, type TestSource } from '../validate/source.js';

/**
 * Repairs are applied to the test by testwarden, not written by the model: the model names an
 * element, and these functions put its locator where the old one was. Everything else in the
 * file stays byte for byte as it was, which the assertion guard then confirms.
 */

export class PatchError extends Error {
  override name = 'PatchError';
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** Rewrites the statement of every step whose code changed. Steps keep their order and number. */
export function patchSteps(code: string, before: readonly Step[], after: readonly Step[]): string {
  if (before.length !== after.length) throw new PatchError('A repair must keep the same number of steps.');
  const source = parseTest(code);
  const edits: Edit[] = [];
  alignSteps(inspect(source).actions, before).forEach(({ step, action }, i) => {
    const repaired = after[i];
    if (!repaired || stepCode(repaired) === stepCode(step)) return;
    if (!action)
      throw new PatchError(`${step.id} is not in the test as planned, so it cannot be repaired in place.`);
    const statement = action.node.parent.parent;
    if (!ts.isAwaitExpression(action.node.parent) || !ts.isExpressionStatement(statement)) {
      throw new PatchError(`${step.id} is not a statement of its own, so it cannot be repaired in place.`);
    }
    edits.push({ start: statement.getStart(source.file), end: statement.getEnd(), text: stepCode(repaired) });
  });
  return withoutNewlyUnused(code, apply(code, edits));
}

/**
 * Points the assertion on `line` at another element. Its matcher and expected values are not
 * touched. A locator kept in a const that no step uses is changed where it is defined, so the
 * other assertions that share it move with it.
 */
export function patchAssertionSubject(code: string, line: number, subject: string): string {
  const source = parseTest(code);
  const found = inspect(source);
  const assertion = found.assertions.find(
    (a) => lineOf(source, a.node) <= line && line <= endLineOf(source, a.node),
  );
  if (!assertion) throw new PatchError(`There is no assertion on line ${line}.`);
  const current = expectCallOf(assertion.node)?.arguments[0];
  if (!current) throw new PatchError(`The assertion on line ${line} has no subject.`);

  if (ts.isIdentifier(current)) {
    const declaration = constDeclaration(source, current.text);
    const usedBySteps = found.actions.some((a) => mentions(a.node, current.text));
    if (declaration?.initializer && !usedBySteps) {
      const init = declaration.initializer;
      return apply(code, [{ start: init.getStart(source.file), end: init.getEnd(), text: subject }]);
    }
  }
  return withoutNewlyUnused(
    code,
    apply(code, [{ start: current.getStart(source.file), end: current.getEnd(), text: subject }]),
  );
}

/** The source text of the subject of the assertion on `line`, e.g. summary or page.getByRole(...). */
export function assertionSubjectCode(code: string, line: number): string | null {
  const source = parseTest(code);
  const assertion = inspect(source).assertions.find(
    (a) => lineOf(source, a.node) <= line && line <= endLineOf(source, a.node),
  );
  const subject = assertion ? expectCallOf(assertion.node)?.arguments[0] : undefined;
  if (!subject) return null;
  if (ts.isIdentifier(subject)) {
    const init = constDeclaration(source, subject.text)?.initializer;
    if (init) return init.getText(source.file);
  }
  return subject.getText(source.file);
}

/** The expect(...) call inside `expect(x).not.toHaveText(...)` and its soft and poll forms. */
function expectCallOf(matcherCall: ts.CallExpression): ts.CallExpression | undefined {
  let node: ts.Expression = matcherCall.expression;
  while (ts.isPropertyAccessExpression(node)) node = node.expression;
  return ts.isCallExpression(node) ? node : undefined;
}

function constDeclaration(source: TestSource, name: string): ts.VariableDeclaration | undefined {
  let found: ts.VariableDeclaration | undefined;
  walk(source.file, (node) => {
    if (
      !found &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      ts.isVariableDeclarationList(node.parent) &&
      node.parent.flags & ts.NodeFlags.Const
    ) {
      found = node;
    }
  });
  return found;
}

function mentions(node: ts.Node, name: string): boolean {
  let found = false;
  walk(node, (n) => {
    if (ts.isIdentifier(n) && n.text === name && !isPropertyName(n)) found = true;
  });
  return found;
}

function isPropertyName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node)
  );
}

function apply(code: string, edits: readonly Edit[]): string {
  return [...edits]
    .sort((a, b) => b.start - a.start)
    .reduce((text, e) => text.slice(0, e.start) + e.text + text.slice(e.end), code);
}

/** Removes const declarations that the patch left unused, and only those. */
function withoutNewlyUnused(original: string, patched: string): string {
  const before = new Set(unusedConsts(parseTest(original)).map((d) => d.name));
  const source = parseTest(patched);
  const edits: Edit[] = [];
  for (const { name, statement } of unusedConsts(source)) {
    if (before.has(name)) continue;
    // The whole line, so no blank line is left where it was.
    const start = patched.lastIndexOf('\n', statement.getStart(source.file) - 1) + 1;
    const newline = patched.indexOf('\n', statement.getEnd());
    edits.push({ start, end: newline === -1 ? patched.length : newline + 1, text: '' });
  }
  return apply(patched, edits);
}

function unusedConsts(source: TestSource): { name: string; statement: ts.VariableStatement }[] {
  const unused: { name: string; statement: ts.VariableStatement }[] = [];
  walk(source.file, (node) => {
    if (!ts.isVariableStatement(node) || !(node.declarationList.flags & ts.NodeFlags.Const)) return;
    const [declaration, ...others] = node.declarationList.declarations;
    if (!declaration || others.length > 0 || !ts.isIdentifier(declaration.name)) return;
    const name = declaration.name.text;
    let uses = 0;
    walk(source.file, (n) => {
      if (ts.isIdentifier(n) && n.text === name && n !== declaration.name && !isPropertyName(n)) uses++;
    });
    if (uses === 0) unused.push({ name, statement: node });
  });
  return unused;
}
