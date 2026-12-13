import { html, type SafeHtml } from '../html.js';
import type { ViewContext } from './context.js';
import { layout, loginForm } from './layout.js';

/** v1 only: sign-in has its own page. In v2 the same form lives in a dialog (see layout.ts). */
export function loginPage(
  ctx: ViewContext,
  options: { error?: string; next?: string; email?: string },
): SafeHtml {
  return layout(
    ctx,
    'Sign in',
    html`<div class="narrow">
      <h1>Sign in</h1>
      ${options.error ? html`<p class="flash flash-alert" role="alert">${options.error}</p>` : ''}
      ${loginForm(ctx, options.next, options.email)}
    </div>`,
  );
}

export function notFoundPage(ctx: ViewContext): SafeHtml {
  return layout(
    ctx,
    'Page not found',
    html`<h1>Page not found</h1>
      <p>We couldn't find that page.</p>
      <p><a href="/">Back to the shop</a></p>`,
  );
}
