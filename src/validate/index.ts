import { CHECKS, STATIC_CHECKS, type CheckContext, type CheckId, type Finding } from './checks.js';
import { inspect } from './inspect.js';
import { lint } from './lint.js';
import { parseTest } from './source.js';
import { typeCheck } from './typecheck.js';

export {
  alignSteps,
  CHECKS,
  type AlignedStep,
  type CheckContext,
  type CheckId,
  type Finding,
} from './checks.js';

export interface CheckResult {
  id: CheckId;
  description: string;
  passed: boolean;
  errors: number;
  warnings: number;
}

export interface Validation {
  passed: boolean;
  findings: Finding[];
  checks: CheckResult[];
}

/**
 * Runs every deterministic check on a candidate test before it is run. Errors block the test;
 * warnings are reported but do not.
 */
export async function validateTest(code: string, context: CheckContext): Promise<Validation> {
  const source = parseTest(code);
  const found = inspect(source);
  const findings = [
    ...typeCheck(code),
    ...(await lint(code)),
    ...STATIC_CHECKS.flatMap((check) => check(source, found, context)),
  ].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));

  const checks = (Object.keys(CHECKS) as CheckId[]).map((id) => {
    const own = findings.filter((f) => f.check === id);
    const errors = own.filter((f) => f.severity === 'error').length;
    return { id, description: CHECKS[id], passed: errors === 0, errors, warnings: own.length - errors };
  });
  return { passed: checks.every((c) => c.passed), findings, checks };
}

/** Findings as feedback for the model: one line each, with the offending source line. */
export function describeFindings(findings: readonly Finding[], code: string): string[] {
  const lines = code.split('\n');
  return findings.map((f) => {
    const where = f.line ? ` line ${f.line}` : '';
    const source = f.line ? lines[f.line - 1]?.trim() : undefined;
    return `[${f.check}]${where}: ${f.message}${source ? `\n    ${f.line} | ${source}` : ''}`;
  });
}
