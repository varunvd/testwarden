#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { styleText } from 'node:util';
import { Command, InvalidArgumentError } from 'commander';
import { settingsFromEnv } from './config.js';
import { createProvider } from './llm/index.js';
import { LlmError } from './llm/types.js';
import { generate, type GenerateSummary } from './pipeline/generate.js';
import { consoleProgress, displayPath, plural } from './progress.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const program = new Command()
  .name('testwarden')
  .description(
    'Turns requirements into Playwright tests and repairs them when the UI changes, but never by hiding a real bug.',
  )
  .showHelpAfterError();

program
  .command('generate')
  .description('Explore the page, plan, generate and validate a Playwright test for a requirement')
  .argument('<requirement>', 'what the application should do, in plain language')
  .requiredOption('--url <url>', 'where the application starts, e.g. http://localhost:3001/', parseUrl)
  .option('--out <dir>', 'directory for the test and its plan', 'tests/generated')
  .option('--name <name>', 'file name for the test, without extension')
  .action(async (requirement: string, options: { url: string; out: string; name?: string }) => {
    const settings = settingsFromEnv();
    const summary = await generate(
      { requirement, url: options.url, outDir: options.out, ...(options.name ? { name: options.name } : {}) },
      { settings, provider: createProvider(settings), progress: consoleProgress() },
    );
    printSummary(summary);
    process.exitCode = summary.status === 'generated' ? 0 : 1;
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

function printSummary(summary: GenerateSummary): void {
  const rows: [string, string][] = [];
  if (summary.testFile) rows.push(['Test', displayPath(summary.testFile)]);
  if (summary.planFile) rows.push(['Plan', displayPath(summary.planFile)]);
  if (summary.checks) {
    const passed = summary.checks.filter((c) => c.passed).length;
    const warnings = summary.checks.reduce((n, c) => n + c.warnings, 0);
    rows.push([
      'Checks',
      `${passed}/${summary.checks.length} passed${warnings > 0 ? `, ${plural(warnings, 'warning')}` : ''}`,
    ]);
  }
  rows.push([
    'Attempts',
    `plan ${summary.planAttempts}, step revisions ${summary.stepRevisions}, test ${summary.attempts.length}`,
  ]);
  const { calls, usage, costUsd } = summary.calls;
  rows.push([
    'Model',
    `${summary.model}: ${plural(calls, 'call')}, ${usage.inputTokens.toLocaleString('en-US')} in / ${usage.outputTokens.toLocaleString('en-US')} out tokens` +
      (usage.cacheReadTokens > 0 ? `, ${usage.cacheReadTokens.toLocaleString('en-US')} from cache` : ''),
  ]);
  rows.push(['Cost', costUsd === null ? 'unknown (no price for this model)' : `$${costUsd.toFixed(4)}`]);
  rows.push(['Time', `${(summary.durationMs / 1000).toFixed(1)} s`]);
  rows.push(['Run', displayPath(summary.runDir)]);

  console.log('');
  console.log(
    summary.status === 'generated'
      ? styleText('green', 'Generated a test that passed every check.')
      : styleText('red', `No test generated: stopped at ${summary.failedStage}.`),
  );
  for (const [label, value] of rows) console.log(`  ${styleText('dim', label.padEnd(9))} ${value}`);
}
