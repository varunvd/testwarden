import ts from 'typescript';

/** A parsed test file plus what the checks need to read it. */
export interface TestSource {
  code: string;
  file: ts.SourceFile;
  /** `const` declarations, so a locator stored in a variable reads the same as one written inline. */
  consts: ReadonlyMap<string, ts.Expression>;
}

export function parseTest(code: string, fileName = 'candidate.spec.ts'): TestSource {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const consts = new Map<string, ts.Expression>();
  walk(file, (node) => {
    if (ts.isVariableDeclarationList(node) && node.flags & ts.NodeFlags.Const) {
      for (const declaration of node.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer &&
          !consts.has(declaration.name.text)
        ) {
          consts.set(declaration.name.text, declaration.initializer);
        }
      }
    }
  });
  return { code, file, consts };
}

export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

export function lineOf(source: TestSource, node: ts.Node): number {
  return source.file.getLineAndCharacterOfPosition(node.getStart(source.file)).line + 1;
}

/** The line a node ends on, 1-based. With lineOf, the span of lines a statement covers. */
export function endLineOf(source: TestSource, node: ts.Node): number {
  return source.file.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
}

/** The name of the function or method a call invokes: `click` for `page.getByRole(...).click()`. */
export function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

/** The identifier at the start of a property chain: `test` for `test.describe.only`. */
export function rootIdentifier(node: ts.Expression): string | undefined {
  let current: ts.Expression = node;
  while (
    ts.isPropertyAccessExpression(current) ||
    ts.isCallExpression(current) ||
    ts.isElementAccessExpression(current)
  ) {
    current = current.expression;
  }
  return ts.isIdentifier(current) ? current.text : undefined;
}

/** True when the expression's value is awaited where it stands. */
export function isAwaited(node: ts.Node): boolean {
  let current = node;
  while (ts.isParenthesizedExpression(current.parent)) current = current.parent;
  return ts.isAwaitExpression(current.parent);
}

/**
 * A canonical text for an expression, so two pieces of code can be compared by meaning rather
 * than by formatting: whitespace, quote style, option order and local consts do not matter.
 */
export function canonical(
  node: ts.Node,
  consts: ReadonlyMap<string, ts.Expression> = new Map(),
  inlined: ReadonlySet<string> = new Set(),
): string {
  const c = (child: ts.Node) => canonical(child, consts, inlined);
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    return c(node.expression);
  }
  if (ts.isAwaitExpression(node)) return `await ${c(node.expression)}`;
  if (ts.isIdentifier(node)) {
    const initializer = consts.get(node.text);
    if (initializer && !inlined.has(node.text))
      return canonical(initializer, consts, new Set([...inlined, node.text]));
    return node.text;
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return JSON.stringify(node.text);
  if (ts.isNumericLiteral(node)) return String(Number(node.text));
  if (node.kind === ts.SyntaxKind.TrueKeyword) return 'true';
  if (node.kind === ts.SyntaxKind.FalseKeyword) return 'false';
  if (node.kind === ts.SyntaxKind.NullKeyword) return 'null';
  if (ts.isRegularExpressionLiteral(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return `${c(node.expression)}.${node.name.text}`;
  if (ts.isElementAccessExpression(node)) return `${c(node.expression)}[${c(node.argumentExpression)}]`;
  if (ts.isCallExpression(node)) return `${c(node.expression)}(${node.arguments.map(c).join(',')})`;
  if (ts.isArrayLiteralExpression(node)) return `[${node.elements.map(c).join(',')}]`;
  if (ts.isObjectLiteralExpression(node)) {
    const properties = node.properties.map((p) => {
      if (ts.isPropertyAssignment(p)) return `${propertyName(p.name)}:${c(p.initializer)}`;
      if (ts.isShorthandPropertyAssignment(p)) return `${p.name.text}:${c(p.name)}`;
      return squash(p.getText());
    });
    return `{${properties.sort().join(',')}}`;
  }
  return squash(node.getText());
}

/** The canonical text of the call in a one-statement snippet such as `await page.goto('/');`. */
export function canonicalSnippet(code: string): string {
  const file = ts.createSourceFile('snippet.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const statement = file.statements[0];
  if (!statement || !ts.isExpressionStatement(statement)) throw new Error(`Not a statement: ${code}`);
  const expression = ts.isAwaitExpression(statement.expression)
    ? statement.expression.expression
    : statement.expression;
  return canonical(expression);
}

/** String values written in an expression, following local consts. */
export function stringsIn(
  node: ts.Node,
  consts: ReadonlyMap<string, ts.Expression>,
  inlined = new Set<string>(),
): string[] {
  const found: string[] = [];
  walk(node, (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) found.push(n.text);
    const isPropertyName = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n;
    if (ts.isIdentifier(n) && !isPropertyName && !inlined.has(n.text)) {
      const initializer = consts.get(n.text);
      if (initializer) found.push(...stringsIn(initializer, consts, new Set([...inlined, n.text])));
    }
  });
  return found;
}

function propertyName(name: ts.PropertyName): string {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return squash(name.getText());
}

function squash(text: string): string {
  return text.replace(/\s+/g, '');
}
