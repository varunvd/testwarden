#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { styleText } from 'node:util';
import { Command, InvalidArgumentError } from 'commander';
import { settingsFromEnv } from './config.js';
import { CLASS_LABEL } from './classify/index.js';
import { createProvider, lazyProvider } from './llm/index.js';
import { LlmError } from './llm/types.js';
import { criteriaSummary, stepsSummary } from './pipeline/outcome.js';
import { generate, type GenerateSummary } from './pipeline/generate.js';
import { heal, type HealSummary } from './pipeline/heal.js';
import { runTestFile, type RunSummary } from './pipeline/run.js';
import { consoleProgress, displayPath, plural } from './progress.js';
import { formatCost, formatMs, type Verdict } from './report/index.js';
import type { CheckResult } from './validate/index.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const GENERATE_EXIT_CODES = `
Exit codes:
  0  the test passes, or with --no-run, a test was written
  1  the test fails or could not run, or no test was generated
  2  no credentials for the model provider`;

const HEAL_EXIT_CODES = `
Exit codes:
  0  the test passes, as it was or after a repair
  1  an app bug, or a failure testwarden will not or could not repair
  2  no credentials for the model provider`;

const RUN_EXIT_CODES = `
Exit codes:
  0  the test passes
  1  the test fails or could not run`;

const program = new Command()
  .name('testwarden')
  .description(
    'Turns requirements into Playwright tests and repairs them when the UI changes, but never by hiding a real bug.',
  )
  .showHelpAfterError();

program
  .command('generate')
  .description('Explore the page, plan, generate and check a Playwright test for a requirement, then run it')
  .argument('<requirement>', 'what the application should do, in plain language')
  .requiredOption('--url <url>', 'where the application starts, e.g. http://localhost:3001/', parseUrl)
  .option('--out <dir>', 'directory for the test and its plan', 'tests/generated')
  .option('--name <name>', 'file name for the test, without extension')
  .option('--no-run', 'write the test without running it')
  .addHelpText('after', GENERATE_EXIT_CODES)
  .action(async (requirement: string, options: { url: string; out: string; name?: string; run: boolean }) => {
    const settings = settingsFromEnv();
    const summary = await generate(
      {
        requirement,
        url: options.url,
        outDir: options.out,
        run: options.run,
        ...(options.name ? { name: options.name } : {}),
      },
      { settings, provider: createProvider(settings), progress: consoleProgress() },
    );
    printGenerateSummary(summary);
    process.exitCode = exitCode(summary.verdict);
  });

program
  .command('run')
  .description('Run a test once against an application and write a report')
  .argument('<test-file>', 'a test from testwarden generate; its .plan.json is read if it is next to it')
  .option('--url <url>', 'where the application runs (default: the URL in the plan file)', parseUrl)
  .addHelpText('after', RUN_EXIT_CODES)
  .action(async (testFile: string, options: { url?: string }) => {
    const summary = await runTestFile(
      { testFile, ...(options.url ? { url: options.url } : {}) },
      { settings: settingsFromEnv(), progress: consoleProgress() },
    );
    printRunSummary(summary);
    process.exitCode = exitCode(summary.verdict);
  });

program
  .command('heal')
  .description(
    'Run a test; when it fails, classify the failure and repair test bugs without weakening any assertion',
  )
  .argument('<test-file>', 'a test from testwarden generate, with its .plan.json next to it')
  .option('--url <url>', 'where the application runs (default: the URL in the plan file)', parseUrl)
  .option('--no-write', 'leave the test as it is; the repaired version is kept in the run folder')
  .addHelpText('after', HEAL_EXIT_CODES)
  .action(async (testFile: string, options: { url?: string; write: boolean }) => {
    const settings = settingsFromEnv();
    const summary = await heal(
      { testFile, write: options.write, ...(options.url ? { url: options.url } : {}) },
      { settings, provider: lazyProvider(settings), progress: consoleProgress() },
    );
    printHealSummary(summary);
    process.exitCode = exitCode(summary.verdict);
  });

try {
  await program.parseAsync();
} catch (error) {
  console.error(styleText('red', error instanceof Error ? error.message : String(error)));
  process.exitCode = error instanceof LlmError && error.kind === 'credentials' ? 2 : 1;
}

function parseUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString();
  } catch {
    // reported below
  }
  throw new InvalidArgumentError('Expected an http(s) URL, such as http://localhost:3001/');
}

function exitCode(verdict: Verdict): number {
  return ['passed', 'healed', 'unverified'].includes(verdict.outcome) ? 0 : 1;
}

function printGenerateSummary(summary: GenerateSummary): void {
  const rows: [string, string][] = [];
  if (summary.testFile) rows.push(['Test', displayPath(summary.testFile)]);
  if (summary.planFile) rows.push(['Plan', displayPath(summary.planFile)]);
  if (summary.checks) rows.push(['Checks', checksSummary(summary.checks)]);
  rows.push([
    'Attempts',
    `plan ${summary.planAttempts}, step revisions ${summary.stepRevisions}, test ${summary.attempts.length}`,
  ]);
  if (summary.run) rows.push(['Criteria', criteriaSummary(summary.run)]);
  const { calls, usage, costUsd } = summary.calls;
  rows.push([
    'Model',
    `${summary.model}: ${plural(calls, 'call')}, ${usage.inputTokens.toLocaleString('en-US')} in / ${usage.outputTokens.toLocaleString('en-US')} out tokens` +
      (usage.cacheReadTokens > 0 ? `, ${usage.cacheReadTokens.toLocaleString('en-US')} from cache` : ''),
  ]);
  rows.push(['Cost', costUsd === null ? 'unknown (no price for this model)' : formatCost(costUsd)]);
  rows.push(['Time', formatMs(summary.durationMs)]);
  rows.push(['Report', displayPath(summary.report.html)]);
  printVerdict(summary.verdict, rows);
}

function printRunSummary(summary: RunSummary): void {
  const rows: [string, string][] = [
    ['Criteria', criteriaSummary(summary.run)],
    ['Steps', stepsSummary(summary.run)],
  ];
  if (summary.checks) rows.push(['Checks', checksSummary(summary.checks)]);
  rows.push(['Time', formatMs(summary.durationMs)]);
  rows.push(['Report', displayPath(summary.report.html)]);
  if (summary.run.files.trace) {
    rows.push(['Trace', `npx playwright show-trace ${displayPath(summary.run.files.trace)}`]);
  }
  printVerdict(summary.verdict, rows);
}

function printHealSummary(summary: HealSummary): void {
  const rows: [string, string][] = [];
  if (summary.diagnosis) {
    rows.push(['Diagnosis', `${CLASS_LABEL[summary.diagnosis.class]} (${summary.diagnosis.rule})`]);
  }
  summary.repairs.forEach((r, i) => rows.push([i === 0 ? 'Repairs' : '', `${r.id}: ${r.after}`]));
  if (summary.guard) {
    const changed = summary.guard.assertions.filter((a) => a.change !== 'unchanged').length;
    rows.push([
      'Guard',
      summary.guard.ok
        ? `every assertion intact (${summary.guard.assertions.length} compared, ${changed} found another way)`
        : `refused: ${summary.guard.violations[0]?.message ?? ''}`,
    ]);
  }
  if (summary.checks) rows.push(['Checks', checksSummary(summary.checks)]);
  if (summary.repairs.length > 0) {
    rows.push([
      'Written',
      summary.written ? displayPath(summary.written) : 'no: the original test is unchanged',
    ]);
  }
  const { calls, usage, costUsd } = summary.calls;
  if (calls > 0) {
    rows.push([
      'Model',
      `${summary.model}: ${plural(calls, 'call')}, ${usage.inputTokens.toLocaleString('en-US')} in / ${usage.outputTokens.toLocaleString('en-US')} out tokens`,
    ]);
    rows.push(['Cost', costUsd === null ? 'unknown (no price for this model)' : formatCost(costUsd)]);
  }
  rows.push(['Time', formatMs(summary.durationMs)]);
  rows.push(['Report', displayPath(summary.report.html)]);
  printVerdict(summary.verdict, rows);
}

function printVerdict(verdict: Verdict, rows: [string, string][]): void {
  const color = {
    passed: 'green',
    healed: 'green',
    failed: 'red',
    error: 'yellow',
    unverified: 'cyan',
  } as const;
  console.log('');
  console.log(styleText(color[verdict.outcome], verdict.headline));
  for (const [label, value] of rows) console.log(`  ${styleText('dim', label.padEnd(9))} ${value}`);
}

function checksSummary(checks: readonly CheckResult[]): string {
  const passed = checks.filter((c) => c.passed).length;
  const warnings = checks.reduce((n, c) => n + c.warnings, 0);
  return `${passed}/${checks.length} passed${warnings > 0 ? `, ${plural(warnings, 'warning')}` : ''}`;
}
