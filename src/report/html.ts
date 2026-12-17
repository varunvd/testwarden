import path from 'node:path';
import { CLASS_LABEL, type FailureClass } from '../classify/classify.js';
import type { GuardedAssertion } from '../heal/guard.js';
import type { CallTotals } from '../llm/call-log.js';
import {
  formatCost,
  formatCount,
  formatMs,
  verdictLabel,
  STATUS_LABEL,
  type ReportModel,
  type ReportStep,
} from './model.js';

/** Markup that is already safe. Everything else interpolated into html`` is escaped. */
class Html {
  constructor(readonly value: string) {}
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escape(value: unknown): string {
  if (value instanceof Html) return value.value;
  if (Array.isArray(value)) return value.map(escape).join('');
  if (value === null || value === undefined || value === false) return '';
  return String(value).replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Html {
  let out = strings[0] ?? '';
  values.forEach((value, i) => {
    out += escape(value) + (strings[i + 1] ?? '');
  });
  return new Html(out);
}

export interface HtmlOptions {
  /** Links to files are relative to this directory. */
  reportDir: string;
  /** The screenshot as a data: URI, so the report is a single file that can be sent on. */
  screenshot: string | null;
}

/** The report as one self-contained HTML page, readable in light and dark mode. */
export function renderHtml(report: ReportModel, options: HtmlOptions): string {
  const rel = (file: string) => path.relative(options.reportDir, file) || '.';
  const outcome = report.verdict.outcome;
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${report.title} · testwarden</title>
<style>${new Html(CSS)}</style>
</head>
<body>
<main>
<header class="verdict ${outcome}">
  <p class="eyebrow">testwarden · ${report.command} report</p>
  <h1>${report.title}</h1>
  <p class="headline"><span class="badge">${verdictLabel(report.verdict)}</span>${report.verdict.headline}</p>
</header>
${facts(report, rel)}
${report.requirement ? html`<section><h2>Requirement</h2><blockquote>${report.requirement}</blockquote></section>` : ''}
${diagnosisSection(report)}
${healSections(report, rel)}
${failureSection(report, options.screenshot)}
${criteriaSection(report)}
${stepsSection(report)}
${!report.failure && options.screenshot ? html`<section><h2>The page at the end of the test</h2>${figure(options.screenshot, 'The page after the last step')}</section>` : ''}
${checksSection(report)}
${generationSection(report)}
${usageSection(report)}
${report.timings.length > 0 ? html`<section><h2>Time</h2><table><thead><tr><th>Stage</th><th>Time</th></tr></thead><tbody>${report.timings.map((t) => html`<tr><td>${t.label}</td><td>${formatMs(t.ms)}</td></tr>`)}</tbody></table></section>` : ''}
${report.notes.length > 0 ? html`<section><h2>Notes</h2><ul>${report.notes.map((n) => html`<li>${n}</li>`)}</ul></section>` : ''}
${report.code ? html`<section><h2>The test</h2>${codeBlock(report.code, report.failure?.line ?? null)}</section>` : ''}
${filesSection(report, rel)}
<footer>Written by testwarden from a run that started ${report.startedAt.slice(0, 19).replace('T', ' ')} UTC.</footer>
</main>
</body>
</html>
`.value;
}

function facts(report: ReportModel, rel: (file: string) => string): Html {
  const rows: [string, Html | string][] = [['URL', html`<a href="${report.url}">${report.url}</a>`]];
  if (report.testFile) {
    const file = report.testFile;
    rows.push(['Test', html`<a href="${encodeURI(rel(file))}"><code>${path.basename(file)}</code></a>`]);
  }
  rows.push(['Time', formatMs(report.durationMs)]);
  if (report.usage) {
    const { totals } = report.usage;
    rows.push([
      'Model',
      html`<code>${report.usage.model}</code>: ${totals.calls} ${totals.calls === 1 ? 'call' : 'calls'}, ${formatCount(totals.usage.inputTokens)} in / ${formatCount(totals.usage.outputTokens)} out tokens`,
    ]);
    rows.push(['Cost', formatCost(totals.costUsd)]);
  }
  return html`<dl class="facts">${rows.map(([label, value]) => html`<dt>${label}</dt><dd>${value}</dd>`)}</dl>`;
}

function failureSection(report: ReportModel, screenshot: string | null): Html | '' {
  const failure = report.failure;
  if (!failure) return '';
  const of = report.snapshot?.scope === 'page' ? 'the page' : 'the element the assertion checked';
  return html`<section class="failure ${report.verdict.outcome}">
<h2>What failed</h2>
<p><strong>${failure.place || 'Before the first step'}:</strong> ${failure.summary}</p>
${failure.code ? html`<pre class="block"><code>${failure.code}</code></pre>` : ''}
${
  failure.expected !== undefined || failure.received !== undefined || failure.locator
    ? html`<dl class="facts">
${failure.expected !== undefined ? html`<dt>Expected</dt><dd><code>${failure.expected}</code></dd>` : ''}
${failure.received !== undefined ? html`<dt>The page had</dt><dd><code>${failure.received}</code></dd>` : ''}
${failure.locator ? html`<dt>Locator</dt><dd><code>${failure.locator}</code></dd>` : ''}
</dl>`
    : ''
}
${screenshot ? figure(screenshot, 'The page when the test failed') : ''}
${report.snapshot ? html`<details><summary>Accessibility tree of ${of}</summary><pre class="block">${report.snapshot.yaml}</pre></details>` : ''}
<details><summary>The full error</summary><pre class="block">${failure.message}</pre></details>
${report.moreErrors.map((error, i) => html`<details><summary>Error ${i + 2}</summary><pre class="block">${error}</pre></details>`)}
</section>`;
}

const CLASS_TONE: Record<FailureClass, string> = {
  APP_BUG: 'failed',
  TEST_BUG: 'failed',
  ENV_ERROR: 'error',
  UNKNOWN: 'error',
};

function diagnosisSection(report: ReportModel): Html | '' {
  const d = report.diagnosis;
  if (!d) return '';
  const repair =
    d.class === 'APP_BUG'
      ? 'testwarden reports app bugs and never repairs them.'
      : d.repair
        ? 'testwarden can repair this by finding the element another way.'
        : 'testwarden does not repair this.';
  return html`<section class="diagnosis ${CLASS_TONE[d.class]}">
<h2>Diagnosis: ${CLASS_LABEL[d.class]}</h2>
<p>${d.summary}</p>
<ul>${d.evidence.map((e) => html`<li>${e}</li>`)}</ul>
<p class="muted">Decided by the rule <code>${d.rule}</code> from the run and the live page, not by the model. ${repair}</p>
</section>`;
}

const CHANGE_LABEL: Record<GuardedAssertion['change'], string> = {
  unchanged: 'Unchanged',
  relocated: 'Same check, element found another way',
  strengthened: 'Stronger matcher',
  added: 'Added',
  violated: 'Weakened: refused',
  removed: 'Removed: refused',
};

function healSections(report: ReportModel, rel: (file: string) => string): Html | '' {
  const heal = report.heal;
  if (!heal) return '';
  const guard = heal.guard;
  const where = heal.written
    ? html`<p>The repaired test was written to <a href="${encodeURI(rel(heal.written))}"><code>${path.basename(heal.written)}</code></a>, with its plan.</p>`
    : heal.candidate
      ? html`<p>The original test was left as it was. The repaired version is <a href="${encodeURI(rel(heal.candidate))}"><code>${rel(heal.candidate)}</code></a>.</p>`
      : '';
  return html`${
    heal.repairs.length > 0
      ? html`<section><h2>Repairs</h2>
<table><thead><tr><th>Where</th><th>Before</th><th>After</th><th>Evidence on the page</th></tr></thead><tbody>${heal.repairs.map(
          (r) =>
            html`<tr><td class="id">${r.id}</td><td><code>${r.before}</code></td><td><code>${r.after}</code></td><td><code>${r.evidence}</code></td></tr>`,
        )}</tbody></table>
${where}
</section>`
      : ''
  }${
    guard
      ? html`<section><h2>Assertion guard</h2>
<p><span class="status ${guard.ok ? 'passed' : 'failed'}">${guard.ok ? '✓' : '✗'}</span> ${
          guard.ok
            ? `Every assertion checks what it checked before (${guard.assertions.length} compared).`
            : 'The repair was refused: it would weaken what the test checks.'
        }</p>
${guard.violations.length > 0 ? html`<ul>${guard.violations.map((v) => html`<li>${v}</li>`)}</ul>` : ''}
<table><thead><tr><th>Criterion</th><th>Assertion after the repair</th><th>Change</th></tr></thead><tbody>${guard.assertions.map(
          (a) =>
            html`<tr><td class="id">${a.criterion ?? '–'}</td><td><code>${a.after ?? a.before ?? ''}</code></td><td><span class="change ${a.change}">${CHANGE_LABEL[a.change]}</span></td></tr>`,
        )}</tbody></table>
</section>`
      : ''
  }${
    heal.diff
      ? html`<section><h2>Changes to the test</h2><pre class="diff">${heal.diff
          .split('\n')
          .map(
            (line) =>
              html`<span class="${line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : ''}">${line}</span>`,
          )}</pre></section>`
      : ''
  }${
    heal.rounds.length > 1
      ? html`<section><h2>Rounds</h2><ol>${heal.rounds.map((r) => html`<li>${r.result}</li>`)}</ol></section>`
      : ''
  }`;
}

function criteriaSection(report: ReportModel): Html | '' {
  if (report.criteria.length === 0) return '';
  return html`<section><h2>Acceptance criteria</h2>
<table><thead><tr><th></th><th>Criterion</th><th>Expected values</th><th>Result</th></tr></thead><tbody>
${report.criteria.map(
  (c) =>
    html`<tr><td class="id">${c.id}</td><td>${c.description}</td><td>${
      c.expectedValues.length > 0
        ? c.expectedValues.map((v, i) => html`${i > 0 ? ', ' : ''}<code>${v}</code>`)
        : html`<span class="muted">–</span>`
    }</td><td>${status(c.status)}</td></tr>`,
)}
</tbody></table></section>`;
}

function stepsSection(report: ReportModel): Html | '' {
  if (report.steps.length === 0) return '';
  return html`<section><h2>Steps</h2>
<table><thead><tr><th></th><th>Step</th><th>Code</th><th>Result</th><th class="num">Time</th></tr></thead><tbody>
${report.steps.map(
  (s) =>
    html`<tr><td class="id">${s.id}</td><td>${s.intent}</td><td><code>${s.code}</code></td><td>${status(s.status)}</td><td class="num">${s.durationMs === null ? '' : formatMs(s.durationMs)}</td></tr>`,
)}
</tbody></table></section>`;
}

function checksSection(report: ReportModel): Html | '' {
  if (!report.checks) return '';
  const passed = report.checks.filter((c) => c.passed).length;
  return html`<section><h2>Checks: ${passed} of ${report.checks.length} passed</h2>
<ul class="checks">${report.checks.map(
    (c) =>
      html`<li><span class="status ${c.passed ? 'passed' : 'failed'}">${c.passed ? '✓' : '✗'}</span> ${c.description}${c.warnings > 0 ? html` <span class="muted">(${c.warnings} ${c.warnings === 1 ? 'warning' : 'warnings'})</span>` : ''}</li>`,
  )}</ul></section>`;
}

function generationSection(report: ReportModel): Html | '' {
  const g = report.generation;
  if (!g) return '';
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return html`<section><h2>Generation</h2>
<dl class="facts">
<dt>Plan</dt><dd>${count(g.planAttempts, 'attempt', 'attempts')}</dd>
<dt>Step revisions</dt><dd>${g.stepRevisions} <span class="muted">after trying the steps on the live app</span></dd>
<dt>Test</dt><dd>${count(g.attempts.length, 'attempt', 'attempts')}</dd>
</dl>
${g.attempts
  .filter((a) => !a.passed)
  .map(
    (a) =>
      html`<details><summary>Attempt ${a.attempt} was rejected (${count(a.problems.length, 'problem', 'problems')})</summary><ul>${a.problems.map((p) => html`<li><pre class="block">${p}</pre></li>`)}</ul></details>`,
  )}
</section>`;
}

function usageSection(report: ReportModel): Html | '' {
  if (!report.usage) return '';
  const row = (label: Html | string, t: CallTotals) =>
    html`<tr><td>${label}</td><td class="num">${t.calls}</td><td class="num">${formatCount(t.usage.inputTokens)}</td><td class="num">${formatCount(t.usage.outputTokens)}</td><td class="num">${formatCount(t.usage.cacheReadTokens)}</td><td class="num">${formatCost(t.costUsd)}</td><td class="num">${formatMs(t.latencyMs)}</td></tr>`;
  return html`<section><h2>Model usage</h2>
<table><thead><tr><th>Purpose</th><th class="num">Calls</th><th class="num">Input tokens</th><th class="num">Output tokens</th><th class="num">Cache reads</th><th class="num">Cost</th><th class="num">Model time</th></tr></thead><tbody>
${Object.entries(report.usage.byPurpose).map(([purpose, totals]) => row(purpose, totals))}
${row(html`<strong>Total</strong>`, report.usage.totals)}
</tbody></table></section>`;
}

function filesSection(report: ReportModel, rel: (file: string) => string): Html | '' {
  if (report.files.length === 0) return '';
  return html`<section><h2>Files</h2><dl class="facts">${report.files.map(
    (f) =>
      html`<dt>${f.label}</dt><dd><a href="${encodeURI(rel(f.path))}"><code>${rel(f.path)}</code></a>${f.hint ? html`<br><span class="muted">Open with</span> <code>${f.hint}</code>` : ''}</dd>`,
  )}</dl></section>`;
}

function status(value: ReportStep['status'] | ReportModel['criteria'][number]['status']): Html {
  return html`<span class="status ${value}">${STATUS_LABEL[value]}</span>`;
}

function figure(src: string, caption: string): Html {
  return html`<figure><img src="${src}" alt="${caption}"><figcaption>${caption}</figcaption></figure>`;
}

/** The test with line numbers, and the failing line marked. */
function codeBlock(code: string, mark: number | null): Html {
  const lines = code.replace(/\n+$/, '').split('\n');
  return html`<pre class="code"><code>${lines.map(
    (line, i) =>
      html`<span class="line${i + 1 === mark ? ' mark' : ''}"><span class="ln">${i + 1}</span>${line}</span>`,
  )}</code></pre>`;
}

const CSS = `
:root {
  color-scheme: light dark;
  --bg: #ffffff; --fg: #1f2328; --muted: #59636e; --border: #d1d9e0; --panel: #f6f8fa;
  --pass: #1a7f37; --pass-bg: #dafbe1; --fail: #cf222e; --fail-bg: #ffebe9;
  --warn: #9a6700; --warn-bg: #fff8c5; --info: #0969da; --info-bg: #ddf4ff; --mark: #fff8c5;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117; --fg: #e6edf3; --muted: #9198a1; --border: #3d444d; --panel: #151b23;
    --pass: #3fb950; --pass-bg: #12261e; --fail: #f85149; --fail-bg: #2d1517;
    --warn: #d29922; --warn-bg: #2b2111; --info: #4493f8; --info-bg: #121d2f; --mark: #3b2e10;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
main { max-width: 1000px; margin: 0 auto; padding: 32px 24px 56px; }
a { color: var(--info); }
h1 { font-size: 24px; line-height: 1.3; margin: 4px 0 12px; }
h2 { font-size: 17px; margin: 0 0 12px; }
section { margin-top: 36px; }
.eyebrow { margin: 0; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.passed { --tone: var(--pass); --tone-bg: var(--pass-bg); }
.failed { --tone: var(--fail); --tone-bg: var(--fail-bg); }
.error { --tone: var(--warn); --tone-bg: var(--warn-bg); }
.unverified { --tone: var(--info); --tone-bg: var(--info-bg); }
.healed { --tone: var(--pass); --tone-bg: var(--pass-bg); }
.verdict { padding: 20px 24px; border: 1px solid var(--border); border-left: 6px solid var(--tone); border-radius: 10px; background: var(--panel); }
.headline { margin: 0; font-size: 16px; }
.badge { display: inline-block; margin-right: 10px; padding: 1px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; color: var(--tone); background: var(--tone-bg); border: 1px solid var(--tone); }
dl.facts { display: grid; grid-template-columns: max-content 1fr; gap: 6px 18px; margin: 20px 0 0; }
dl.facts dt { color: var(--muted); }
dl.facts dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
blockquote { margin: 0; padding: 12px 16px; border-left: 4px solid var(--border); background: var(--panel); border-radius: 0 8px 8px 0; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
th { color: var(--muted); font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
.num { text-align: right; white-space: nowrap; }
td.id { font-weight: 600; white-space: nowrap; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; }
td code, dd code, li code, p code { padding: 1px 5px; border-radius: 4px; background: var(--panel); overflow-wrap: anywhere; }
.muted { color: var(--muted); }
.status { font-size: 13px; font-weight: 600; white-space: nowrap; }
.status.passed, .status.verified { color: var(--pass); }
.status.failed { color: var(--fail); }
.status.not-run, .status.unchecked { color: var(--muted); }
section.failure { padding: 18px 22px; border: 1px solid var(--tone); border-radius: 10px; background: var(--tone-bg); }
section.failure dd code, section.failure p code { background: var(--bg); }
section.diagnosis { padding: 16px 22px; border: 1px solid var(--border); border-left: 6px solid var(--tone); border-radius: 10px; background: var(--panel); }
section.diagnosis ul { margin: 8px 0; padding-left: 20px; }
section.diagnosis p:last-child { margin-bottom: 0; }
pre.diff { margin: 0; padding: 12px 0; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); }
pre.diff span { display: block; padding: 0 16px; white-space: pre; }
pre.diff .add { background: var(--pass-bg); }
pre.diff .del { background: var(--fail-bg); }
pre.diff .hunk { color: var(--muted); }
.change { font-size: 13px; font-weight: 600; color: var(--pass); }
.change.violated, .change.removed { color: var(--fail); }
pre.block { margin: 12px 0 0; padding: 12px 16px; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); }
pre.code { margin: 0; padding: 12px 0; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); }
pre.code .line { display: block; min-height: 1.5em; padding-right: 16px; }
pre.code .ln { display: inline-block; width: 3.5em; padding-right: 1.2em; text-align: right; color: var(--muted); user-select: none; }
pre.code .mark { background: var(--mark); box-shadow: inset 4px 0 var(--fail); }
figure { margin: 16px 0 0; }
figure img { display: block; max-width: 100%; border: 1px solid var(--border); border-radius: 8px; }
figcaption { margin-top: 6px; color: var(--muted); font-size: 13px; }
details { margin-top: 12px; }
summary { cursor: pointer; color: var(--muted); }
ul.checks { margin: 0; padding: 0; list-style: none; columns: 2 340px; }
ul.checks li { padding: 3px 0; break-inside: avoid; }
footer { margin-top: 48px; color: var(--muted); font-size: 13px; }
`;
