import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PACKAGE_ROOT } from '../paths.js';
import { RawRunSchema, type RawRun } from './raw.js';

const PLAYWRIGHT_CLI = createRequire(import.meta.url).resolve('@playwright/test/cli');
const REPORTER = path.join(import.meta.dirname, 'reporter.ts');

export interface RunTimeouts {
  /** The whole test. */
  testMs: number;
  /** Each click, fill or other action, including the wait for its element. */
  actionMs: number;
  /** Each assertion, which retries until the page matches or time runs out. */
  expectMs: number;
  /** Each page load. */
  navigationMs: number;
}

/** Short enough that a missing element fails in seconds, long enough for a slow page. */
export const DEFAULT_TIMEOUTS: RunTimeouts = {
  testMs: 60_000,
  actionMs: 5_000,
  expectMs: 5_000,
  navigationMs: 15_000,
};

export interface PlaywrightOptions {
  testFile: string;
  /** The deployment to test. Generated tests navigate by path, so this decides what they open. */
  baseUrl: string;
  /** Where the config, log, result and artifacts go. */
  dir: string;
  timeouts?: Partial<RunTimeouts>;
}

export interface PlaywrightRun {
  /** What the reporter wrote; null if Playwright stopped without writing anything. */
  raw: RawRun | null;
  exitCode: number | null;
  /** The whole process, browser start included. */
  durationMs: number;
  files: { config: string; log: string; raw: string; artifacts: string };
}

/**
 * Runs one test file with `playwright test` in a child process, with tracing and screenshots on
 * and testwarden's reporter collecting the result.
 */
export async function runPlaywright(options: PlaywrightOptions): Promise<PlaywrightRun> {
  const timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeouts };
  const testFile = path.resolve(options.testFile);
  const files = {
    config: path.join(options.dir, 'playwright.config.mjs'),
    log: path.join(options.dir, 'playwright.log'),
    raw: path.join(options.dir, 'raw.json'),
    artifacts: path.join(options.dir, 'artifacts'),
  };
  await mkdir(options.dir, { recursive: true });
  await writeFile(files.config, configSource(testFile, options.baseUrl, files, timeouts));

  const started = performance.now();
  const { exitCode, output } = await spawnPlaywright(files.config, options.dir, timeouts.testMs + 60_000);
  const durationMs = Math.round(performance.now() - started);
  await writeFile(files.log, output);

  let raw: RawRun | null = null;
  try {
    raw = RawRunSchema.parse(JSON.parse(await readFile(files.raw, 'utf8')));
  } catch {
    // No result: Playwright crashed or was killed. The caller reports it with the log.
  }
  return { raw, exitCode, durationMs, files };
}

/**
 * The config for this one run. Written as plain data, so it imports nothing and works wherever
 * the run directory is. testMatch is the test's exact path, so no other file can run.
 */
function configSource(
  testFile: string,
  baseUrl: string,
  files: PlaywrightRun['files'],
  timeouts: RunTimeouts,
): string {
  const config = {
    testDir: path.dirname(testFile),
    outputDir: files.artifacts,
    timeout: timeouts.testMs,
    expect: { timeout: timeouts.expectMs },
    retries: 0,
    workers: 1,
    forbidOnly: true,
    reporter: [[REPORTER, { outputFile: files.raw }]],
    use: {
      baseURL: baseUrl,
      browserName: 'chromium',
      headless: true,
      viewport: { width: 1280, height: 900 },
      actionTimeout: timeouts.actionMs,
      navigationTimeout: timeouts.navigationMs,
      trace: 'on',
      screenshot: 'on',
      video: 'off',
    },
  };
  const exactPath = `^${testFile.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`;
  return [
    '// Written by testwarden for a single run of a single test.',
    `const config = ${JSON.stringify(config, null, 2)};`,
    `config.testMatch = new RegExp(${JSON.stringify(exactPath)});`,
    'export default config;',
    '',
  ].join('\n');
}

function spawnPlaywright(
  config: string,
  cwd: string,
  killAfterMs: number,
): Promise<{ exitCode: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PLAYWRIGHT_CLI, 'test', '--config', config], {
      cwd,
      env: {
        ...process.env,
        // Generated tests import @playwright/test. NODE_PATH lets a test outside this package
        // resolve it from testwarden's own install, the same copy that runs it.
        NODE_PATH: [path.join(PACKAGE_ROOT, 'node_modules'), process.env.NODE_PATH]
          .filter(Boolean)
          .join(path.delimiter),
        FORCE_COLOR: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), killAfterMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, output: Buffer.concat(chunks).toString('utf8') });
    });
  });
}
