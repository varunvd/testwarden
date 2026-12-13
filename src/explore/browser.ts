import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { PageSource } from './walk.js';

/**
 * One headless Chromium for a whole command. Each `freshPage()` closes the previous context
 * and opens a new one, so every walk starts like a new visitor.
 */
export class ExplorerBrowser implements PageSource {
  private context: BrowserContext | undefined;

  private constructor(private readonly browser: Browser) {}

  static async launch(): Promise<ExplorerBrowser> {
    return new ExplorerBrowser(await chromium.launch({ headless: true }));
  }

  async freshPage(): Promise<Page> {
    await this.context?.close();
    this.context = await this.browser.newContext({ viewport: { width: 1280, height: 900 } });
    return this.context.newPage();
  }

  async close(): Promise<void> {
    await this.context?.close().catch(() => undefined);
    await this.browser.close();
  }
}
