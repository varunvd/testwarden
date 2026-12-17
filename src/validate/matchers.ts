import { ARIA_ROLES } from '../plan/schema.js';

// What assertions mean, as far as repairs are concerned. Shared by the classifier, which reads
// failures, and the assertion guard, which decides whether a repaired test still checks the same.

/**
 * Matchers that take no expected value: they check the state of the element itself, so the
 * element's name is what the assertion expects. `expect(getByText('Order placed')).toBeVisible()`
 * expects the text "Order placed" to be shown.
 */
export const STATE_MATCHERS: ReadonlySet<string> = new Set([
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
]);

/**
 * Which matchers imply which. A repair may keep an assertion's matcher, or swap it for one that
 * implies it: a stronger check. Every other swap loosens or changes the check, and is refused.
 */
export const IMPLIED_BY: Readonly<Record<string, readonly string[]>> = {
  // Text that equals X also contains X.
  toContainText: ['toHaveText'],
  // A visible element is attached to the page.
  toBeAttached: ['toBeVisible'],
};

/** True when `after` checks at least as much as `before`. */
export function keepsOrStrengthens(before: string, after: string): boolean {
  return before === after || (IMPLIED_BY[before] ?? []).includes(after);
}

/**
 * Subjects that stand for the whole page rather than one element, in canonical form. Moving an
 * assertion onto one of these makes it pass if the text appears anywhere at all.
 */
const WHOLE_PAGE = /^page(\.locator\("(body|html|:root)"\)|\.getByRole\("(main|document|application)"\))?$/;

export function isWholePage(canonicalSubject: string): boolean {
  return WHOLE_PAGE.test(canonicalSubject);
}

const ROLES: ReadonlySet<string> = new Set(ARIA_ROLES);

/** The names in a subject's strings, without role names: what a state assertion expects to see. */
export function subjectNames(subjectStrings: readonly string[]): string[] {
  return subjectStrings.filter((s) => !ROLES.has(s));
}

/** Text compared the way Playwright compares it: runs of whitespace are one space. */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * True when `text` contains `value` as a whole token: "$68.00" is in "Subtotal $68.00", but "2"
 * is not in "$12.00". Letters and digits next to the match would make it part of another word.
 */
export function containsValue(text: string, value: string): boolean {
  const haystack = normalizeText(text);
  const needle = normalizeText(value);
  if (needle === '') return true;
  const word = /[\p{L}\p{N}]/u;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    const before = haystack[at - 1];
    const after = haystack[at + needle.length];
    const startsWord = word.test(needle[0] ?? '');
    const endsWord = word.test(needle.at(-1) ?? '');
    if ((!startsWord || !before || !word.test(before)) && (!endsWord || !after || !word.test(after))) {
      return true;
    }
  }
  return false;
}
