import { runStep, type PageSource } from '../explore/walk.js';
import type { Step } from '../plan/schema.js';
import type { TestRun } from '../run/index.js';
import type { Evidence } from './classify.js';

/**
 * Looks at the live application after a failed run: does it answer, and, for a failed
 * assertion, what does the page show once the steps before it are performed again in a clean
 * browser. The replay uses the plan's steps, the same code the test runs.
 */
export async function gatherEvidence(options: {
  run: TestRun;
  steps: readonly Step[];
  browser: PageSource;
}): Promise<Evidence> {
  const { run } = options;
  const reachable = await probe(run.baseUrl);
  if (!reachable.ok || !run.failure?.criterionId) return { reachable, page: null, replayError: null };

  const ran = new Set(run.steps.filter((s) => s.status === 'passed').map((s) => s.id));
  const steps = options.steps.filter((s) => ran.has(s.id));
  try {
    const page = await options.browser.freshPage();
    let path = '/';
    let aria = '';
    for (const step of steps) {
      const outcome = await runStep(page, step, { baseUrl: run.baseUrl });
      if (!outcome.ok) {
        return { reachable, page: null, replayError: `${step.id} failed when replayed: ${outcome.error}` };
      }
      path = outcome.snapshot.path;
      aria = outcome.snapshot.aria;
    }
    const text = await page.locator('body').innerText({ timeout: 5_000 });
    return { reachable, page: { path, text, aria }, replayError: null };
  } catch (error) {
    return { reachable, page: null, replayError: error instanceof Error ? error.message : String(error) };
  }
}

/** One request to the application's origin, with a short timeout. */
export async function probe(url: string): Promise<Evidence['reachable']> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    await response.body?.cancel();
    return { ok: true, status: response.status };
  } catch (error) {
    const cause = (error as { cause?: { code?: string; message?: string } }).cause;
    const reason = cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : String(error));
    return { ok: false, error: reason };
  }
}
