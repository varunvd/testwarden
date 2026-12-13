import path from 'node:path';

/** The testwarden package root. Generated tests resolve @playwright/test from here. */
export const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..');
