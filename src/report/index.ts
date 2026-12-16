import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { renderHtml } from './html.js';
import { renderMarkdown } from './markdown.js';
import type { ReportModel } from './model.js';

export * from './model.js';
export { renderHtml } from './html.js';
export { renderMarkdown } from './markdown.js';

export interface WrittenReport {
  markdown: string;
  html: string;
}

/** Writes report.md and a self-contained report.html into `dir`. */
export async function writeReports(dir: string, report: ReportModel): Promise<WrittenReport> {
  const screenshot = report.screenshot
    ? await readFile(report.screenshot).then(
        (png) => `data:image/png;base64,${png.toString('base64')}`,
        () => null,
      )
    : null;
  const files = { markdown: path.join(dir, 'report.md'), html: path.join(dir, 'report.html') };
  await writeFile(files.markdown, renderMarkdown(report, dir));
  await writeFile(files.html, renderHtml(report, { reportDir: dir, screenshot }));
  return files;
}
