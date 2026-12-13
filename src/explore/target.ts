import type { Locator, Page } from 'playwright';
import type { Step, Target } from '../plan/schema.js';

/** Turns a structured target into the Playwright locator a test would use. */
export function locate(page: Page, target: Target): Locator {
  const root = target.within ? page.getByRole(target.within.role, { name: target.within.name }) : page;
  const exact = target.exact;
  switch (target.by) {
    case 'role':
      if (!target.role) throw new Error(`Target "${target.name}" locates by role but has no role`);
      return root.getByRole(target.role, { name: target.name, ...(exact ? { exact } : {}) });
    case 'label':
      return root.getByLabel(target.name, { exact });
    case 'text':
      return root.getByText(target.name, { exact });
    case 'placeholder':
      return root.getByPlaceholder(target.name, { exact });
  }
}

/** The same locator as TypeScript source, exactly as `locate` builds it. */
export function targetCode(target: Target): string {
  const scope = target.within
    ? `page.getByRole(${quote(target.within.role)}, { name: ${quote(target.within.name)} })`
    : 'page';
  const exactOption = target.exact ? ', { exact: true }' : '';
  switch (target.by) {
    case 'role':
      return `${scope}.getByRole(${quote(target.role ?? '')}, { name: ${quote(target.name)}${target.exact ? ', exact: true' : ''} })`;
    case 'label':
      return `${scope}.getByLabel(${quote(target.name)}${exactOption})`;
    case 'text':
      return `${scope}.getByText(${quote(target.name)}${exactOption})`;
    case 'placeholder':
      return `${scope}.getByPlaceholder(${quote(target.name)}${exactOption})`;
  }
}

/** A step as one statement of test source. */
export function stepCode(step: Step): string {
  if (step.action === 'goto') return `await page.goto(${quote(step.path ?? '/')});`;
  const locator = step.target ? targetCode(step.target) : 'page';
  const value = quote(step.value ?? '');
  switch (step.action) {
    case 'click':
      return `await ${locator}.click();`;
    case 'fill':
      return `await ${locator}.fill(${value});`;
    case 'select':
      return `await ${locator}.selectOption(${value});`;
    case 'check':
      return `await ${locator}.check();`;
    case 'uncheck':
      return `await ${locator}.uncheck();`;
    case 'press':
      return `await ${locator}.press(${value});`;
  }
}

export function quote(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}
