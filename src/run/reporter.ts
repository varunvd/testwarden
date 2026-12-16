import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type {
  FullResult,
  Reporter,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from '@playwright/test/reporter';
import type { RawError, RawRun, RawStep } from './raw.js';

/**
 * The reporter testwarden passes to `playwright test`. It runs inside Playwright's process, so at
 * runtime it uses nothing but Node built-ins. It records each action and assertion the test
 * performed, the errors and the attached files, and writes them as one JSON file (see raw.ts).
 */
export default class TestwardenReporter implements Reporter {
  private readonly run: RawRun = { status: 'failed', durationMs: 0, tests: [], loadErrors: [] };
  private readonly steps = new Map<TestResult, RawStep[]>();

  constructor(private readonly options: { outputFile: string }) {}

  printsToStdio(): boolean {
    return false;
  }

  onStepEnd(test: TestCase, result: TestResult, step: TestStep): void {
    const kind = step.category === 'pw:api' ? 'action' : step.category === 'expect' ? 'assertion' : null;
    // Only what the test body itself did: not fixtures or hooks, and not steps inside other steps.
    if (!kind || step.location?.file !== test.location.file) return;
    if (step.parent && step.parent.category !== 'test.step') return;
    const steps = this.steps.get(result) ?? [];
    steps.push({
      kind,
      title: step.title,
      location: { line: step.location.line, column: step.location.column },
      durationMs: step.duration,
      ...(step.error ? { error: rawError(step.error) } : {}),
    });
    this.steps.set(result, steps);
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.run.tests.push({
      title: test.title,
      status: result.status,
      durationMs: result.duration,
      errors: result.errors.map(rawError),
      steps: this.steps.get(result) ?? [],
      attachments: result.attachments.map(({ name, contentType, path }) => ({ name, contentType, path })),
    });
  }

  onError(error: TestError): void {
    this.run.loadErrors.push(rawError(error));
  }

  onEnd(result: FullResult): void {
    this.run.status = result.status;
    this.run.durationMs = Math.round(result.duration);
    mkdirSync(path.dirname(this.options.outputFile), { recursive: true });
    writeFileSync(this.options.outputFile, `${JSON.stringify(this.run, null, 2)}\n`);
  }
}

function rawError(error: TestError): RawError {
  return {
    message: stripVTControlCharacters(error.message ?? error.value ?? 'Unknown error').trim(),
    ...(error.location ? { location: { line: error.location.line, column: error.location.column } } : {}),
  };
}
