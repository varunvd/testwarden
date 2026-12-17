import { ExplorerBrowser } from '../explore/browser.js';
import type { PageSource } from '../explore/walk.js';
import type { Criterion, Step } from '../plan/schema.js';
import type { TestRun } from '../run/index.js';
import { classifyFailure, type Diagnosis, type Evidence } from './classify.js';
import { gatherEvidence } from './evidence.js';

export {
  assertionAt,
  CLASS_LABEL,
  classifyFailure,
  type ClassifyInput,
  type Diagnosis,
  type Evidence,
  type FailureClass,
  type RepairKind,
} from './classify.js';
export { gatherEvidence, probe } from './evidence.js';

/**
 * Gathers evidence from the live application and classifies a failed run. Opens its own
 * browser for the replay unless it is given one.
 */
export async function diagnose(options: {
  run: TestRun;
  code: string;
  plan: { criteria: readonly Criterion[]; steps: readonly Step[] };
  browser?: PageSource;
}): Promise<{ diagnosis: Diagnosis; evidence: Evidence }> {
  const using = async (browser: PageSource) => {
    const evidence = await gatherEvidence({ run: options.run, steps: options.plan.steps, browser });
    const diagnosis = classifyFailure({
      run: options.run,
      code: options.code,
      criteria: options.plan.criteria,
      evidence,
    });
    return { diagnosis, evidence };
  };
  if (options.browser) return using(options.browser);
  const browser = await ExplorerBrowser.launch();
  try {
    return await using(browser);
  } finally {
    await browser.close();
  }
}
