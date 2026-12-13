import { describe, expect, it } from 'vitest';
import type { Step, Target } from '../plan/schema.js';
import { needsScreenshot } from './snapshot.js';
import { stepCode, targetCode } from './target.js';

const target = (patch: Partial<Target>): Target => ({
  by: 'role',
  role: 'button',
  name: 'Add to cart',
  exact: false,
  within: null,
  ...patch,
});

describe('targetCode', () => {
  it('renders each kind of locator the way a person would write it', () => {
    expect(targetCode(target({}))).toBe("page.getByRole('button', { name: 'Add to cart' })");
    expect(targetCode(target({ exact: true }))).toBe(
      "page.getByRole('button', { name: 'Add to cart', exact: true })",
    );
    expect(targetCode(target({ by: 'label', role: null, name: 'Email' }))).toBe("page.getByLabel('Email')");
    expect(targetCode(target({ by: 'text', role: null, name: 'Free', exact: true }))).toBe(
      "page.getByText('Free', { exact: true })",
    );
    expect(targetCode(target({ by: 'placeholder', role: null, name: 'Plants, pots, tools…' }))).toBe(
      "page.getByPlaceholder('Plants, pots, tools…')",
    );
  });

  it('scopes to a container and escapes quotes', () => {
    expect(
      targetCode(
        target({
          by: 'label',
          role: null,
          name: "Owner's name",
          within: { role: 'dialog', name: 'Sign in' },
        }),
      ),
    ).toBe("page.getByRole('dialog', { name: 'Sign in' }).getByLabel('Owner\\'s name')");
  });
});

describe('stepCode', () => {
  const base: Step = {
    id: 'S1',
    intent: 'x',
    action: 'click',
    path: null,
    target: target({}),
    value: null,
    checks: [],
  };

  it('renders every action as one awaited statement', () => {
    expect(stepCode({ ...base, action: 'goto', path: '/cart', target: null })).toBe(
      "await page.goto('/cart');",
    );
    expect(stepCode(base)).toBe("await page.getByRole('button', { name: 'Add to cart' }).click();");
    expect(stepCode({ ...base, action: 'fill', value: '2' })).toMatch(/\.fill\('2'\);$/);
    expect(stepCode({ ...base, action: 'select', value: 'Price: low to high' })).toMatch(
      /\.selectOption\('Price: low to high'\);$/,
    );
    expect(stepCode({ ...base, action: 'check' })).toMatch(/\.check\(\);$/);
    expect(stepCode({ ...base, action: 'uncheck' })).toMatch(/\.uncheck\(\);$/);
    expect(stepCode({ ...base, action: 'press', value: 'Enter' })).toMatch(/\.press\('Enter'\);$/);
  });
});

describe('needsScreenshot', () => {
  const rich = Array.from({ length: 30 }, (_, i) => `- link "Item ${i}"`).join('\n');

  it('skips the screenshot when the accessibility tree says enough', () => {
    expect(needsScreenshot(rich)).toBe(false);
  });

  it('asks for one when the tree is thin or has unnamed images', () => {
    expect(needsScreenshot('- main:\n  - img')).toBe(true);
    expect(needsScreenshot(`${rich}\n- img`)).toBe(true);
  });
});
