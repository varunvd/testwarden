import type { AppConfig } from '../config.js';
import type { UiCopy } from '../copy.js';
import type { Account } from '../data.js';
import type { Flash } from '../sessions.js';

/** Everything a page template needs about the current request. */
export interface ViewContext {
  config: AppConfig;
  copy: UiCopy;
  user: Account | undefined;
  cartCount: number;
  flash: Flash | undefined;
  /** v2 only: render the sign-in dialog already open (e.g. after /login or a failed attempt). */
  login?: { open: boolean; error?: string; next?: string; email?: string };
}
