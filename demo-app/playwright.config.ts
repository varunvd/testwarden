import { defineConfig, devices } from '@playwright/test';

/**
 * The demo app's own end-to-end tests. They run each variant on its own port:
 *   v1           the original UI
 *   v2           renamed controls and a changed layout, same behaviour
 *   planted-bug  v2 with PLANTED_BUG=1 (the cart subtotal ignores quantity)
 *
 * These hand-written tests double as the reference for what a good generated test looks like:
 * role and label locators, web-first assertions, no fixed waits.
 */
const VARIANTS = [
  { name: 'v1', port: 3101, env: { APP_VERSION: '1' } },
  { name: 'v2', port: 3102, env: { APP_VERSION: '2' } },
  { name: 'planted-bug', port: 3103, env: { APP_VERSION: '2', PLANTED_BUG: '1' } },
] as const;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
  },
  projects: VARIANTS.map((v) => ({
    name: v.name,
    testMatch: `${v.name}.spec.ts`,
    use: { baseURL: `http://127.0.0.1:${v.port}` },
  })),
  webServer: VARIANTS.map((v) => ({
    command: 'npx tsx src/main.ts',
    cwd: import.meta.dirname,
    url: `http://127.0.0.1:${v.port}/healthz`,
    env: { ...v.env, PORT: String(v.port) },
    reuseExistingServer: !process.env.CI,
    stdout: 'ignore' as const,
  })),
});
