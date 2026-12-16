import type { RawError } from './raw.js';

/**
 * What went wrong, read from Playwright's error. These are facts about the failure only. Whether
 * the test or the application is at fault is a separate decision, made later with more evidence.
 */
export type FailureKind =
  /** The element was there, but its text, value or state was not what the assertion expects. */
  | 'assertion'
  /** Nothing on the page matched the locator before the timeout. */
  | 'element-missing'
  /** The locator matched several elements, so Playwright could not tell which one to use. */
  | 'element-ambiguous'
  /** The element was found but never became visible, enabled and stable enough to use. */
  | 'element-unusable'
  /** A page did not load. */
  | 'navigation'
  /** The test ran out of time. */
  | 'timeout'
  /** Playwright could not run the test at all, e.g. the file does not compile. */
  | 'run-error'
  | 'other';

export interface FailureFacts {
  kind: FailureKind;
  /** One sentence, for people. */
  summary: string;
  /** The error without terminal colour codes. */
  message: string;
  /** The locator involved, as Playwright prints it: getByLabel('Quantity'). */
  locator?: string;
  /** For assertions: what was expected, and what the page had, with whitespace collapsed. */
  expected?: string;
  received?: string;
  /** For an ambiguous locator: how many elements it matched. */
  matches?: number;
}

const STRICT_MODE = /strict mode violation: (.+?) resolved to (\d+) elements/;
const LOCATOR_LINE = /^Locator: (.+)$/m;
const WAITING_FOR = /^\s*- waiting for (.+)$/m;
const RESOLVED = /locator resolved to/;
const NOT_FOUND = /element\(s\) not found/;
const TIMED_OUT = /Timeout \d+ms exceeded|Test timeout of \d+ms exceeded/;
const TEST_TIMEOUT = /Test timeout of (\d+)ms exceeded/;
const NAVIGATION = /page\.(goto|reload|goBack|goForward): /;
const EXPECT_CALL = /^\s*expect(\.\w+)?\(\w+\)(\.not)?\.\w+\(/m;

/** Reads a Playwright error. `origin: 'run'` is for errors that stopped the test from running. */
export function readFailure(error: RawError, origin: 'test' | 'run' = 'test'): FailureFacts {
  const message = error.message.trim();
  const first = firstLine(message);
  if (origin === 'run') {
    return { kind: 'run-error', message, summary: `Playwright could not run the test: ${first}` };
  }

  const strict = STRICT_MODE.exec(message);
  const locator =
    strict?.[1] ?? LOCATOR_LINE.exec(message)?.[1]?.trim() ?? WAITING_FOR.exec(message)?.[1]?.trim();
  const facts = { message, ...(locator ? { locator } : {}) };

  if (strict) {
    return {
      ...facts,
      kind: 'element-ambiguous',
      matches: Number(strict[2]),
      summary: `${strict[1]} matched ${strict[2]} elements, so Playwright could not tell which one to use.`,
    };
  }
  if (NAVIGATION.test(first)) {
    const reason = first.replace(/^.*?page\.\w+: /, '').replace(/\.$/, '');
    return { ...facts, kind: 'navigation', summary: `The page did not load: ${reason}.` };
  }
  if (NOT_FOUND.test(message) || (TIMED_OUT.test(message) && locator && !RESOLVED.test(message))) {
    return {
      ...facts,
      kind: 'element-missing',
      summary: `Nothing on the page matched ${locator ?? 'the locator'}.`,
    };
  }
  if (EXPECT_CALL.test(message)) {
    const { expected, received } = expectedAndReceived(message);
    return {
      ...facts,
      kind: 'assertion',
      ...(expected !== undefined ? { expected } : {}),
      ...(received !== undefined ? { received } : {}),
      summary:
        expected !== undefined && received !== undefined
          ? `Expected ${quote(expected)}, but the page had ${quote(shorten(received))}.`
          : `The assertion failed: ${first}`,
    };
  }
  if (TIMED_OUT.test(message) && RESOLVED.test(message)) {
    return {
      ...facts,
      kind: 'element-unusable',
      summary: `${locator ?? 'The element'} was on the page but never became visible, enabled and stable.`,
    };
  }
  const testTimeout = TEST_TIMEOUT.exec(message);
  if (testTimeout) {
    return {
      ...facts,
      kind: 'timeout',
      summary: `The test ran out of time after ${Number(testTimeout[1]) / 1000} s.`,
    };
  }
  return { ...facts, kind: 'other', summary: first };
}

/**
 * Playwright prints short values inline (`Expected substring: "Subtotal $68.00"`) and values that
 * span lines as a diff (`- Expected substring - 1`, `+ Received string + 19`, then - and + lines).
 */
function expectedAndReceived(message: string): { expected?: string; received?: string } {
  const lines = message.split('\n');
  const inline = (label: string) => {
    const line = lines.find((l) => new RegExp(`^${label}(?: [a-z ]+)?: `).test(l));
    return line === undefined ? undefined : unquote(line.slice(line.indexOf(': ') + 2));
  };
  let expected = inline('Expected');
  let received = inline('Received');

  const header = lines.findIndex((l) => l.startsWith('- Expected'));
  if (header >= 0 && lines[header + 1]?.startsWith('+ Received')) {
    const body: string[] = [];
    for (const line of lines.slice(header + 2)) {
      if (line.startsWith('Call log:')) break;
      body.push(line);
    }
    const side = (sign: string) =>
      collapse(
        body
          .filter((l) => l.startsWith(sign))
          .map((l) => l.slice(1))
          .join('\n'),
      );
    expected ??= side('-');
    received ??= side('+');
  }
  return {
    ...(expected !== undefined ? { expected } : {}),
    ...(received !== undefined ? { received } : {}),
  };
}

export interface FailureSnapshot {
  /** The whole page (after a failed action) or the element a failed assertion checked. */
  scope: 'page' | 'element';
  yaml: string;
}

/** The accessibility tree Playwright saved in error-context.md when the test failed. */
export function snapshotFrom(errorContext: string): FailureSnapshot | undefined {
  const match = /```yaml\n([\s\S]*?)\n```/.exec(errorContext);
  if (!match?.[1]) return undefined;
  const heading = [...errorContext.slice(0, match.index).matchAll(/^# (.+)$/gm)].at(-1)?.[1];
  return {
    scope: heading === 'Page snapshot' ? 'page' : 'element',
    yaml: match[1].replace(/ \[ref=[^\]]*\]/g, '').replace(/ \[cursor=pointer\]/g, ''),
  };
}

function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return collapse(JSON.parse(value) as string);
    } catch {
      // not JSON after all; keep it as printed
    }
  }
  return value.trim();
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function shorten(text: string, max = 160): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function quote(text: string): string {
  return `"${text}"`;
}

function firstLine(message: string): string {
  const line = message.split('\n').find((l) => l.trim() !== '') ?? message;
  return line.replace(/^(\w*Error): /, '').trim();
}
