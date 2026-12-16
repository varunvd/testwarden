import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../config.js';
import { MONSTERA_PLAN, MONSTERA_TEST, startDemo, writeTestFiles, type Demo } from '../testing/fixtures.js';
import { runTestFile } from './run.js';

let v1: Demo;
let work: string;
let settings: Settings;

beforeAll(async () => {
  v1 = await startDemo(1);
  work = await mkdtemp(path.join(tmpdir(), 'testwarden-run-command-'));
  settings = { ...DEFAULT_SETTINGS, runsDir: path.join(work, 'runs') };
});

afterAll(async () => {
  await v1.close();
  await rm(work, { recursive: true, force: true });
});

describe('runTestFile', () => {
  it('checks the test against its plan, runs it at the plan URL, and writes the reports', async () => {
    const { testFile } = await writeTestFiles(MONSTERA_TEST, { ...MONSTERA_PLAN, url: `${v1.url}/` });
    const summary = await runTestFile({ testFile }, { settings });

    expect(summary.verdict).toEqual({
      outcome: 'passed',
      headline: `Passes on ${v1.url}: 2 of 2 acceptance criteria met.`,
    });
    expect(summary.checks?.length).toBe(14);
    expect(summary.checks?.every((c) => c.passed)).toBe(true);
    expect(summary.requirement).toBe(MONSTERA_PLAN.requirement);

    const markdown = await readFile(summary.report.markdown, 'utf8');
    expect(markdown).toContain(`✅ **Passed:** Passes on ${v1.url}`);
    expect(markdown).toContain(`> ${MONSTERA_PLAN.requirement}`);
    expect(await readFile(summary.report.html, 'utf8')).toContain('data:image/png;base64,');
    expect(
      JSON.parse(await readFile(path.join(summary.runDir, 'summary.json'), 'utf8')).verdict.outcome,
    ).toBe('passed');
  }, 60_000);

  it('runs a test that has no plan file, reporting by line', async () => {
    const { testFile } = await writeTestFiles(MONSTERA_TEST, null);
    const summary = await runTestFile({ testFile, url: v1.url }, { settings });

    expect(summary.verdict.outcome).toBe('passed');
    expect(summary.checks).toBeNull();
    expect(summary.run.steps[0]?.id).toBe('line 5');
    expect(summary.run.criteria.map((c) => c.id)).toEqual(['AC-1', 'AC-2']);
  }, 60_000);

  it('asks for a URL when there is no plan file to take it from', async () => {
    const { testFile } = await writeTestFiles(MONSTERA_TEST, null);
    await expect(runTestFile({ testFile }, { settings })).rejects.toThrow(/No URL to run against/);
  });
});
