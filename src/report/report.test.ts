import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderHtml, renderMarkdown, writeReports, type ReportModel } from './index.js';

const DIR = '/work/runs/20261217-101500-run-two-monstera';

/** A failed run, with text from the page and the test that could break HTML or Markdown. */
const report = (overrides: Partial<ReportModel> = {}): ReportModel => ({
  command: 'run',
  title: 'Two Monstera <b>plants</b>',
  verdict: {
    outcome: 'failed',
    headline: 'Fails on http://127.0.0.1:3004 at AC-1 (line 3): Expected "Subtotal $68.00".',
  },
  requirement: 'The cart shows <script>alert(1)</script> | a subtotal of $68.00.',
  url: 'http://127.0.0.1:3004',
  testFile: '/work/tests/two-monstera.spec.ts',
  startedAt: '2026-12-17T10:15:00.000Z',
  durationMs: 6_400,
  criteria: [
    { id: 'AC-1', description: 'Subtotal is | doubled', expectedValues: ['$68.00'], status: 'failed' },
    { id: 'AC-2', description: 'Shipping is free', expectedValues: [], status: 'not-run' },
  ],
  steps: [
    {
      id: 'S1',
      intent: 'Open the cart',
      code: "await page.goto('/cart');",
      status: 'passed',
      durationMs: 12,
    },
  ],
  failure: {
    kind: 'assertion',
    summary: 'Expected "Subtotal $68.00", but the page had "<section> Subtotal $34.00".',
    message: 'Error: AC-1\n<section class="summary">…</section>',
    expected: 'Subtotal $68.00',
    received: '<section> Subtotal | $34.00',
    line: 3,
    code: "await expect(summary, 'AC-1').toContainText('Subtotal $68.00');",
    stepId: null,
    criterionId: 'AC-1',
    place: 'AC-1 (line 3)',
  },
  diagnosis: null,
  moreErrors: [],
  screenshot: null,
  snapshot: { scope: 'element', yaml: '- region "Order summary":\n  - definition: $34.00' },
  checks: [
    { id: 'typescript', description: 'Type-checks', passed: true, errors: 0, warnings: 0 },
    { id: 'stable-locators', description: 'Stable locators', passed: true, errors: 0, warnings: 1 },
  ],
  generation: null,
  heal: null,
  usage: null,
  timings: [{ label: 'The test itself', ms: 5_300 }],
  code: "import { test, expect } from '@playwright/test';\n// `quoted`\nawait expect(summary, 'AC-1').toContainText('Subtotal $68.00');\n",
  notes: [],
  files: [
    { label: 'Trace', path: `${DIR}/run/trace.zip`, hint: 'npx playwright show-trace runs/x/run/trace.zip' },
  ],
  ...overrides,
});

describe('renderHtml', () => {
  const page = renderHtml(report(), { reportDir: DIR, screenshot: null });

  it('escapes everything that comes from the page, the requirement or the test', () => {
    expect(page).not.toContain('<script>alert(1)</script>');
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page).toContain('Two Monstera &lt;b&gt;plants&lt;/b&gt;');
    expect(page).not.toContain('<section class="summary">');
  });

  it('leads with the verdict and marks the failing line of the test', () => {
    expect(page).toContain('<header class="verdict failed">');
    expect(page).toContain('<span class="badge">Failed</span>');
    expect(page).toMatch(/<span class="line mark"><span class="ln">3<\/span>/);
    expect(page).toContain('<span class="status not-run">Not reached</span>');
  });

  it('links files relative to the report, and embeds the screenshot so the page stands alone', () => {
    expect(page).toContain('href="run/trace.zip"');
    const withShot = renderHtml(report(), { reportDir: DIR, screenshot: 'data:image/png;base64,AAAA' });
    expect(withShot).toContain('<img src="data:image/png;base64,AAAA" alt="The page when the test failed">');
  });

  it('leaves out what a passing run does not need', () => {
    const passed = renderHtml(
      report({ verdict: { outcome: 'passed', headline: 'Passes.' }, failure: null, snapshot: null }),
      { reportDir: DIR, screenshot: null },
    );
    expect(passed).not.toContain('What failed');
    expect(passed).toContain('<header class="verdict passed">');
  });
});

describe('renderMarkdown', () => {
  const md = renderMarkdown(report(), DIR);

  it('keeps tables intact when cells contain pipes', () => {
    expect(md).toContain('| AC-1 | Subtotal is \\| doubled | `$68.00` | ❌ Failed |');
    expect(md).toContain('| AC-2 | Shipping is free | – | ➖ Not reached |');
  });

  it('does not let text become HTML, and fences code that contains backticks', () => {
    expect(md).toContain('&lt;script&gt;');
    expect(md).not.toContain('<script>');
    expect(md).toContain('- **The page had:** `<section> Subtotal | $34.00`');
    expect(md).toMatch(/```ts\nimport \{ test, expect \}/);
  });

  it('opens with the verdict and lists the checks', () => {
    expect(md.split('\n')[2]).toBe(
      '❌ **Failed:** Fails on http://127.0.0.1:3004 at AC-1 (line 3): Expected "Subtotal $68.00".',
    );
    expect(md).toContain('## Checks: 2 of 2 passed');
    expect(md).toContain('- ✅ Stable locators (1 warning)');
    expect(md).toContain(
      '- **Trace:** [`run/trace.zip`](run/trace.zip), open with `npx playwright show-trace runs/x/run/trace.zip`',
    );
  });
});

describe('writeReports', () => {
  it('writes both reports, with the screenshot inside the HTML', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'testwarden-report-'));
    try {
      const png = path.join(dir, 'screenshot.png');
      await writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const written = await writeReports(dir, report({ screenshot: png }));
      expect(await readFile(written.html, 'utf8')).toContain('data:image/png;base64,iVBORw==');
      expect(await readFile(written.markdown, 'utf8')).toContain(
        '![The page when the test failed](screenshot.png)',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
