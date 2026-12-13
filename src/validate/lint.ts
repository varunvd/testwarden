import { ESLint, type Linter } from 'eslint';
import playwright from 'eslint-plugin-playwright';
import tseslint from 'typescript-eslint';
import { PACKAGE_ROOT } from '../paths.js';
import type { Finding } from './checks.js';
import { VIRTUAL_TEST_FILE } from './typecheck.js';

/**
 * Playwright lint rules that the static checks do not already cover. Rules that overlap a
 * named check (waits, raw locators, skipped tests, conditionals, missing awaits) are left to
 * that check, so each problem is reported once, with one explanation.
 */
export const LINT_RULES: Linter.RulesRecord = {
  'playwright/expect-expect': 'error',
  'playwright/no-commented-out-tests': 'warn',
  'playwright/no-force-option': 'error',
  'playwright/no-get-by-title': 'warn',
  'playwright/no-networkidle': 'error',
  'playwright/no-page-pause': 'error',
  'playwright/no-standalone-expect': 'error',
  'playwright/no-unnecessary-assertions': 'error',
  'playwright/no-unused-locators': 'error',
  'playwright/no-useless-await': 'warn',
  'playwright/no-useless-not': 'error',
  'playwright/no-wait-for-navigation': 'error',
  'playwright/prefer-native-locators': 'warn',
  'playwright/prefer-to-have-count': 'warn',
  'playwright/prefer-web-first-assertions': 'error',
  'playwright/valid-expect': 'error',
  'playwright/valid-title': 'error',
  '@typescript-eslint/no-unused-vars': 'error',
};

let eslint: ESLint | undefined;

function linter(): ESLint {
  eslint ??= new ESLint({
    cwd: PACKAGE_ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser, sourceType: 'module', ecmaVersion: 'latest' },
        plugins: { playwright, '@typescript-eslint': tseslint.plugin as unknown as ESLint.Plugin },
        rules: LINT_RULES,
      },
    ],
  });
  return eslint;
}

export async function lint(code: string): Promise<Finding[]> {
  const [result] = await linter().lintText(code, { filePath: VIRTUAL_TEST_FILE });
  return (result?.messages ?? []).map((m) => ({
    check: 'lint',
    severity: m.severity === 2 ? 'error' : 'warning',
    line: m.line,
    message: m.ruleId ? `${m.message} (${m.ruleId})` : m.message,
  }));
}
