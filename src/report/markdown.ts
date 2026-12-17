import path from 'node:path';
import { CLASS_LABEL } from '../classify/classify.js';
import type { GuardedAssertion } from '../heal/guard.js';
import type { CallTotals } from '../llm/call-log.js';
import {
  formatCost,
  formatCount,
  formatMs,
  STATUS_LABEL,
  verdictLabel,
  type ReportCriterion,
  type ReportModel,
  type ReportStep,
  type Verdict,
} from './model.js';

const VERDICT_ICON: Record<Verdict['outcome'], string> = {
  passed: '✅',
  healed: '🩹',
  failed: '❌',
  error: '⚠️',
  unverified: '➖',
};

const CHANGE_LABEL: Record<GuardedAssertion['change'], string> = {
  unchanged: '✅ Unchanged',
  relocated: '✅ Same check, element found another way',
  strengthened: '✅ Stronger matcher',
  added: '✅ Added',
  violated: '❌ Weakened: refused',
  removed: '❌ Removed: refused',
};

const STATUS_ICON: Record<ReportStep['status'] | ReportCriterion['status'], string> = {
  passed: '✅',
  failed: '❌',
  'not-run': '➖',
  verified: '✔️',
  unchecked: '➖',
};

/** The report as GitHub-flavoured Markdown, for a pull request, a CI summary or a terminal. */
export function renderMarkdown(report: ReportModel, reportDir: string): string {
  const rel = (file: string) => path.relative(reportDir, file) || '.';
  const md: string[] = [];
  const add = (...lines: string[]) => md.push(...lines);

  add(`# ${text(report.title)}`, '');
  add(
    `${VERDICT_ICON[report.verdict.outcome]} **${verdictLabel(report.verdict)}:** ${text(report.verdict.headline)}`,
    '',
  );
  const facts: [string, string][] = [['URL', report.url]];
  if (report.testFile) {
    facts.push(['Test', `[${code(path.basename(report.testFile))}](${encodeURI(rel(report.testFile))})`]);
  }
  facts.push(['Started', `${report.startedAt.slice(0, 19).replace('T', ' ')} UTC`]);
  facts.push(['Time', formatMs(report.durationMs)]);
  if (report.usage) {
    const { totals } = report.usage;
    facts.push([
      'Model',
      `${code(report.usage.model)}: ${totals.calls} calls, ${formatCount(totals.usage.inputTokens)} in / ${formatCount(totals.usage.outputTokens)} out tokens, ${formatCost(totals.costUsd)}`,
    ]);
  }
  add(...facts.map(([label, value]) => `- **${label}:** ${value}`), '');

  if (report.requirement) add('## Requirement', '', quoteBlock(report.requirement), '');

  const diagnosis = report.diagnosis;
  if (diagnosis) {
    const repair =
      diagnosis.class === 'APP_BUG'
        ? 'testwarden reports app bugs and never repairs them.'
        : diagnosis.repair
          ? 'testwarden can repair this by finding the element another way.'
          : 'testwarden does not repair this.';
    add(`## Diagnosis: ${CLASS_LABEL[diagnosis.class]}`, '', text(diagnosis.summary), '');
    add(...diagnosis.evidence.map((e) => `- ${text(e)}`), '');
    add(
      `Decided by the rule ${code(diagnosis.rule)} from the run and the live page, not by the model. ${repair}`,
      '',
    );
  }

  const heal = report.heal;
  if (heal) {
    if (heal.repairs.length > 0) {
      add('## Repairs', '');
      add(
        table(
          ['Where', 'Before', 'After', 'Evidence on the page'],
          heal.repairs.map((r) => [r.id, code(r.before), code(r.after), code(r.evidence)]),
        ),
        '',
      );
      if (heal.written) {
        add(
          `The repaired test was written to [${code(path.basename(heal.written))}](${encodeURI(rel(heal.written))}), with its plan.`,
          '',
        );
      } else if (heal.candidate) {
        add(
          `The original test was left as it was. The repaired version is [${code(rel(heal.candidate))}](${encodeURI(rel(heal.candidate))}).`,
          '',
        );
      }
    }
    if (heal.guard) {
      const guard = heal.guard;
      add('## Assertion guard', '');
      add(
        guard.ok
          ? `✅ Every assertion checks what it checked before (${guard.assertions.length} compared).`
          : '❌ The repair was refused: it would weaken what the test checks.',
        '',
      );
      if (guard.violations.length > 0) add(...guard.violations.map((v) => `- ${text(v)}`), '');
      add(
        table(
          ['Criterion', 'Assertion after the repair', 'Change'],
          guard.assertions.map((a) => [
            a.criterion ?? '–',
            code(a.after ?? a.before ?? ''),
            CHANGE_LABEL[a.change],
          ]),
        ),
        '',
      );
    }
    if (heal.diff) add('## Changes to the test', '', fence('diff', heal.diff), '');
    if (heal.rounds.length > 1) {
      add('## Rounds', '', ...heal.rounds.map((r) => `${r.round}. ${text(r.result)}`), '');
    }
  }

  const failure = report.failure;
  if (failure) {
    add('## What failed', '');
    add(`**${text(failure.place || 'Before the first step')}:** ${text(failure.summary)}`, '');
    if (failure.code) add(fence('ts', failure.code), '');
    if (failure.expected !== undefined) add(`- **Expected:** ${code(failure.expected)}`);
    if (failure.received !== undefined) add(`- **The page had:** ${code(failure.received)}`);
    if (failure.locator) add(`- **Locator:** ${code(failure.locator)}`);
    add('');
    if (report.screenshot) add(`![The page when the test failed](${encodeURI(rel(report.screenshot))})`, '');
    if (report.snapshot) {
      const of = report.snapshot.scope === 'page' ? 'the page' : 'the element the assertion checked';
      add(details(`Accessibility tree of ${of}`, fence('yaml', report.snapshot.yaml)), '');
    }
    add(details('The full error', fence('text', failure.message)), '');
    for (const [i, error] of report.moreErrors.entries()) {
      add(details(`Error ${i + 2}`, fence('text', error)), '');
    }
  }

  if (report.criteria.length > 0) {
    add('## Acceptance criteria', '');
    add(
      table(
        ['', 'Criterion', 'Expected values', 'Result'],
        report.criteria.map((c) => [
          c.id,
          text(c.description),
          c.expectedValues.map(code).join(', ') || '–',
          `${STATUS_ICON[c.status]} ${STATUS_LABEL[c.status]}`,
        ]),
      ),
      '',
    );
  }

  if (report.steps.length > 0) {
    add('## Steps', '');
    add(
      table(
        ['', 'Step', 'Code', 'Result', 'Time'],
        report.steps.map((s) => [
          s.id,
          text(s.intent),
          code(s.code),
          `${STATUS_ICON[s.status]} ${STATUS_LABEL[s.status]}`,
          s.durationMs === null ? '' : formatMs(s.durationMs),
        ]),
      ),
      '',
    );
  }

  if (report.checks) {
    const passed = report.checks.filter((c) => c.passed).length;
    add(`## Checks: ${passed} of ${report.checks.length} passed`, '');
    for (const c of report.checks) {
      const warnings = c.warnings > 0 ? ` (${c.warnings} ${c.warnings === 1 ? 'warning' : 'warnings'})` : '';
      add(`- ${c.passed ? '✅' : '❌'} ${text(c.description)}${warnings}`);
    }
    add('');
  }

  if (report.generation) {
    const g = report.generation;
    add('## Generation', '');
    add(`- **Plan:** ${g.planAttempts} ${g.planAttempts === 1 ? 'attempt' : 'attempts'}`);
    add(`- **Step revisions after trying the steps on the live app:** ${g.stepRevisions}`);
    add(`- **Test:** ${g.attempts.length} ${g.attempts.length === 1 ? 'attempt' : 'attempts'}`);
    for (const a of g.attempts.filter((x) => !x.passed)) {
      add(`  - Attempt ${a.attempt} was rejected:`);
      for (const problem of a.problems) add(`    - ${text(problem.split('\n')[0] ?? problem)}`);
    }
    add('');
  }

  if (report.usage) {
    add('## Model usage', '');
    const row = (label: string, t: CallTotals) => [
      label,
      String(t.calls),
      formatCount(t.usage.inputTokens),
      formatCount(t.usage.outputTokens),
      formatCount(t.usage.cacheReadTokens),
      formatCost(t.costUsd),
      formatMs(t.latencyMs),
    ];
    add(
      table(
        ['Purpose', 'Calls', 'Input tokens', 'Output tokens', 'Cache reads', 'Cost', 'Model time'],
        [
          ...Object.entries(report.usage.byPurpose).map(([purpose, totals]) => row(purpose, totals)),
          row('**Total**', report.usage.totals),
        ],
      ),
      '',
    );
  }

  if (report.timings.length > 0) {
    add(
      '## Time',
      '',
      table(
        ['Stage', 'Time'],
        report.timings.map((t) => [t.label, formatMs(t.ms)]),
      ),
      '',
    );
  }

  if (report.notes.length > 0) add('## Notes', '', ...report.notes.map((n) => `- ${text(n)}`), '');

  if (report.code) add('## The test', '', fence('ts', report.code), '');

  if (report.files.length > 0) {
    add('## Files', '');
    for (const f of report.files) {
      const hint = f.hint ? `, open with ${code(f.hint)}` : '';
      add(`- **${f.label}:** [${code(rel(f.path))}](${encodeURI(rel(f.path))})${hint}`);
    }
    add('');
  }
  return md.join('\n');
}

/** Plain text that must not become HTML. */
function text(value: string): string {
  return value.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Inline code that survives backticks in the value. */
function code(value: string): string {
  const ticks = '`'.repeat(longestRun(value, '`') + 1);
  const pad = value.startsWith('`') || value.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${value}${pad}${ticks}`;
}

function fence(language: string, body: string): string {
  const ticks = '`'.repeat(Math.max(3, longestRun(body, '`') + 1));
  return `${ticks}${language}\n${body.replace(/\n+$/, '')}\n${ticks}`;
}

function details(summary: string, body: string): string {
  return `<details>\n<summary>${text(summary)}</summary>\n\n${body}\n\n</details>`;
}

function quoteBlock(value: string): string {
  return value
    .trim()
    .split('\n')
    .map((line) => `> ${text(line)}`)
    .join('\n');
}

function table(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.map(cell).join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

function cell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function longestRun(value: string, char: string): number {
  let longest = 0;
  let current = 0;
  for (const c of value) {
    current = c === char ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}
