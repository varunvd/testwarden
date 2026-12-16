import { describe, expect, it } from 'vitest';
import { readFailure, snapshotFrom } from './failure.js';

// Real Playwright 1.66 messages, captured from runs against the demo app, colour codes removed.

const DIFF_MISMATCH = `Error: AC-1 subtotal

expect(locator).toContainText(expected) failed

Locator: getByRole('region', { name: 'Order summary' })
Timeout: 3000ms
- Expected substring  -  1
+ Received string     + 19

- Subtotal $68.00
+
+     Order summary
+
+
+         Subtotal
+         $34.00
+
+         Shipping
+         $5.95
+
+         Order total
+         $39.95
+

Call log:
  - AC-1 subtotal getByRole('region', { name: 'Order summary' }) with timeout 3000ms
  - waiting for getByRole('region', { name: 'Order summary' })
    10 × locator resolved to <section class="summary" aria-labelledby="summary-title">…</section>
       - unexpected value "Order summary"`;

const INLINE_MISMATCH = `Error: AC-2 shipping

expect(locator).toHaveText(expected) failed

Locator:  getByText('$5.95')
Expected: "Free"
Received: "$5.95"
Timeout:  1000ms

Call log:
  - AC-2 shipping getByText('$5.95') with timeout 1000ms
  - waiting for getByText('$5.95')
    11 × locator resolved to <span>$5.95</span>
       - unexpected value "$5.95"`;

const MISSING_IN_ACTION = `TimeoutError: locator.fill: Timeout 3000ms exceeded.
Call log:
  - waiting for getByLabel('Quantity')`;

const MISSING_IN_ASSERTION = `Error: AC-1 heading

expect(locator).toBeVisible() failed

Locator: getByRole('heading', { name: 'Basket' })
Expected: visible
Timeout: 1000ms
Error: element(s) not found

Call log:
  - AC-1 heading getByRole('heading', { name: 'Basket' }) with timeout 1000ms
  - waiting for getByRole('heading', { name: 'Basket' })`;

const AMBIGUOUS = `Error: locator.click: Error: strict mode violation: getByRole('link') resolved to 17 elements:
    1) <a href="#main" class="skip-link">Skip to content</a> aka getByRole('link', { name: 'Skip to content' })
    2) <a href="/" class="brand">Fernleaf Supply</a> aka getByRole('link', { name: 'Fernleaf Supply' })

Call log:
  - waiting for getByRole('link')`;

const DISABLED = `TimeoutError: locator.click: Timeout 1000ms exceeded.
Call log:
  - waiting for getByRole('button', { name: 'Pay now' })
    - locator resolved to <button disabled>Pay now</button>
  - attempting click action
    2 × waiting for element to be visible, enabled and stable
      - element is not enabled`;

const NAVIGATION = `Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:59999/
Call log:
  - navigating to "http://127.0.0.1:59999/", waiting until "load"`;

describe('readFailure', () => {
  it('reads a wrong value that Playwright printed as a diff', () => {
    const failure = readFailure({ message: DIFF_MISMATCH });
    expect(failure).toMatchObject({
      kind: 'assertion',
      locator: "getByRole('region', { name: 'Order summary' })",
      expected: 'Subtotal $68.00',
      received: 'Order summary Subtotal $34.00 Shipping $5.95 Order total $39.95',
    });
    expect(failure.summary).toBe(
      'Expected "Subtotal $68.00", but the page had "Order summary Subtotal $34.00 Shipping $5.95 Order total $39.95".',
    );
  });

  it('reads a wrong value printed on one line', () => {
    expect(readFailure({ message: INLINE_MISMATCH })).toMatchObject({
      kind: 'assertion',
      locator: "getByText('$5.95')",
      expected: 'Free',
      received: '$5.95',
    });
  });

  it('tells a missing element apart from a wrong value, in actions and in assertions', () => {
    expect(readFailure({ message: MISSING_IN_ACTION })).toMatchObject({
      kind: 'element-missing',
      locator: "getByLabel('Quantity')",
      summary: "Nothing on the page matched getByLabel('Quantity').",
    });
    expect(readFailure({ message: MISSING_IN_ASSERTION })).toMatchObject({
      kind: 'element-missing',
      locator: "getByRole('heading', { name: 'Basket' })",
    });
  });

  it('reads a locator that matched several elements', () => {
    expect(readFailure({ message: AMBIGUOUS })).toMatchObject({
      kind: 'element-ambiguous',
      locator: "getByRole('link')",
      matches: 17,
    });
  });

  it('reads an element that was there but could not be used', () => {
    expect(readFailure({ message: DISABLED })).toMatchObject({
      kind: 'element-unusable',
      locator: "getByRole('button', { name: 'Pay now' })",
    });
  });

  it('reads a page that did not load', () => {
    expect(readFailure({ message: NAVIGATION })).toMatchObject({
      kind: 'navigation',
      summary: 'The page did not load: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:59999/.',
    });
  });

  it('reads a test that ran out of time', () => {
    expect(readFailure({ message: 'Test timeout of 1500ms exceeded.' })).toMatchObject({
      kind: 'timeout',
      summary: 'The test ran out of time after 1.5 s.',
    });
  });

  it('marks errors that stopped the test from running', () => {
    const failure = readFailure(
      { message: 'SyntaxError: /tmp/x.spec.ts: Unexpected token, expected "," (3:21)' },
      'run',
    );
    expect(failure.kind).toBe('run-error');
    expect(failure.summary).toBe(
      'Playwright could not run the test: /tmp/x.spec.ts: Unexpected token, expected "," (3:21)',
    );
  });
});

describe('snapshotFrom', () => {
  const context = (sections: string) =>
    `# Instructions\n\n- Following Playwright test failed.\n\n${sections}`;

  it('takes the whole page after a failed action, without Playwright internals', () => {
    const snapshot = snapshotFrom(
      context(
        '# Error details\n\n```\nTimeoutError: locator.fill\n```\n\n# Page snapshot\n\n```yaml\n- main [ref=e1]:\n  - link "Shop" [ref=e2] [cursor=pointer]\n  - combobox "Qty" [ref=e3]\n```\n\n# Test source\n\n```ts\nx\n```\n',
      ),
    );
    expect(snapshot).toEqual({ scope: 'page', yaml: '- main:\n  - link "Shop"\n  - combobox "Qty"' });
  });

  it('takes the checked element after a failed assertion', () => {
    const snapshot = snapshotFrom(
      context(
        '# Error details\n\n```\nError: AC-1\n```\n\n```yaml\n- region "Order summary":\n  - definition: $34.00\n```\n\n# Test source\n',
      ),
    );
    expect(snapshot?.scope).toBe('element');
    expect(snapshot?.yaml).toContain('definition: $34.00');
  });

  it('finds nothing when Playwright saved no snapshot', () => {
    expect(snapshotFrom(context('# Error details\n\n```\nError\n```\n'))).toBeUndefined();
  });
});
