import type { Page } from 'playwright';

/** What the model is shown of a page: its accessibility tree, not its HTML. */
export interface PageSnapshot {
  url: string;
  path: string;
  title: string;
  /** Playwright's ARIA snapshot: roles, accessible names, states and visible text, as YAML. */
  aria: string;
  screenshotFile?: string;
}

export async function capturePage(
  page: Page,
  options: { screenshotFile?: string } = {},
): Promise<PageSnapshot> {
  const url = new URL(page.url());
  const aria = await page.locator('body').ariaSnapshot({ timeout: 5_000 });
  if (options.screenshotFile) {
    await page.screenshot({ path: options.screenshotFile, fullPage: true });
  }
  return {
    url: url.toString(),
    path: `${url.pathname}${url.search}`,
    title: await page.title(),
    aria,
    ...(options.screenshotFile ? { screenshotFile: options.screenshotFile } : {}),
  };
}

const THIN_TREE_LINES = 15;

/**
 * A screenshot is attached to a prompt only when the accessibility tree cannot describe the
 * page on its own: very few nodes, or images without names. A rich tree is cheaper than an
 * image and states names exactly, which is what locators need.
 */
export function needsScreenshot(aria: string): boolean {
  const lines = aria.split('\n').filter((line) => line.trim() !== '');
  if (lines.length < THIN_TREE_LINES) return true;
  return lines.some((line) => /^\s*- img\s*:?\s*$/.test(line));
}

/** The snapshot as a prompt section. */
export function describeSnapshot(label: string, snapshot: PageSnapshot): string {
  return `${label} (path ${snapshot.path}, title "${snapshot.title}"):\n\`\`\`yaml\n${snapshot.aria}\n\`\`\``;
}
