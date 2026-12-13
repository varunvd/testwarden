/**
 * Runtime switches for the demo store.
 *
 * APP_VERSION selects the UI: 1 is the original, 2 has renamed controls and a changed layout
 * (see copy.ts and the `version === 2` branches in views/). Behaviour is identical.
 *
 * PLANTED_BUG turns on one deliberate defect in pricing.ts, so the agent can be shown
 * reporting an app bug instead of "healing" the test around it.
 */
export type AppVersion = 1 | 2;

export interface AppConfig {
  version: AppVersion;
  plantedBug: boolean;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rawVersion = env.APP_VERSION ?? '1';
  if (rawVersion !== '1' && rawVersion !== '2') {
    throw new Error(`APP_VERSION must be 1 or 2, got "${rawVersion}"`);
  }
  return {
    version: rawVersion === '2' ? 2 : 1,
    plantedBug: isTruthy(env.PLANTED_BUG),
  };
}

function isTruthy(value: string | undefined): boolean {
  return value !== undefined && ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}
