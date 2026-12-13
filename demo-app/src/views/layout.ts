import { attr, html, type SafeHtml } from '../html.js';
import type { ViewContext } from './context.js';

const SEARCH_ICON = html`<svg
  aria-hidden="true"
  width="18"
  height="18"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2.2"
  stroke-linecap="round"
>
  <circle cx="11" cy="11" r="7" />
  <path d="m20 20-3.5-3.5" />
</svg>`;

export function layout(ctx: ViewContext, title: string, body: SafeHtml): SafeHtml {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} · Fernleaf Supply</title>
        <link rel="stylesheet" href="/static/styles.css" />
        <script src="/static/app.js" defer></script>
      </head>
      <body class="v${ctx.config.version}">
        <a class="skip-link" href="#main">Skip to content</a>
        ${ctx.config.version === 2 ? headerV2(ctx) : headerV1(ctx)}
        <main id="main">${flash(ctx)} ${body}</main>
        <footer class="site-footer">
          <p>
            Fernleaf Supply is a fictional store for testing. All products, people and orders are synthetic.
          </p>
        </footer>
        ${ctx.config.version === 2 && !ctx.user ? loginDialog(ctx) : ''}
      </body>
    </html>`;
}

function flash(ctx: ViewContext): SafeHtml | string {
  if (!ctx.flash) return '';
  return html`<p class="flash flash-${ctx.flash.kind}" role="${ctx.flash.kind}">${ctx.flash.text}</p>`;
}

function cartLink(ctx: ViewContext): SafeHtml {
  return html`<a href="/cart">${ctx.copy.cartNav} (${ctx.cartCount})</a>`;
}

function headerV1(ctx: ViewContext): SafeHtml {
  return html`<header class="site-header">
    <a class="brand" href="/">Fernleaf Supply</a>
    <nav aria-label="Main">
      <ul>
        <li><a href="/">Shop</a></li>
        <li>${cartLink(ctx)}</li>
        ${
          ctx.user
            ? html`<li class="account">Signed in as ${ctx.user.name}</li>
                <li>
                  <form method="post" action="/logout">
                    <button type="submit" class="link-button">${ctx.copy.signOutButton}</button>
                  </form>
                </li>`
            : html`<li><a href="/login">${ctx.copy.signInButton}</a></li>`
        }
      </ul>
    </nav>
  </header>`;
}

function headerV2(ctx: ViewContext): SafeHtml {
  return html`<header class="site-header">
    <a class="brand" href="/">Fernleaf Supply</a>
    <form class="header-search" role="search" action="/search" method="get">
      <label class="visually-hidden" for="header-q">${ctx.copy.searchLabel}</label>
      <input id="header-q" type="search" name="q" placeholder="Plants, pots, tools…" />
      <button type="submit" class="icon-button" aria-label="Submit search">${SEARCH_ICON}</button>
    </form>
    <nav aria-label="Main">
      <ul>
        <li><a href="/">Shop</a></li>
        <li>${cartLink(ctx)}</li>
        ${
          ctx.user
            ? html`<li class="account">Signed in as ${ctx.user.name}</li>
                <li>
                  <form method="post" action="/logout">
                    <button type="submit" class="link-button">${ctx.copy.signOutButton}</button>
                  </form>
                </li>`
            : html`<li>
                <button type="button" class="link-button" data-open-dialog="login-dialog">Account</button>
              </li>`
        }
      </ul>
    </nav>
  </header>`;
}

/** v2 moves sign-in from its own page into a dialog reachable from every page. */
function loginDialog(ctx: ViewContext): SafeHtml {
  const login = ctx.login ?? { open: false };
  return html`<dialog
    id="login-dialog"
    class="login-dialog"
    aria-labelledby="login-title"
    ${attr('open', login.open)}
  >
    <h2 id="login-title">Sign in</h2>
    ${login.error ? html`<p class="flash flash-alert" role="alert">${login.error}</p>` : ''}
    ${loginForm(ctx, login.next, login.email)}
    <button type="button" class="link-button" data-close-dialog>Cancel</button>
  </dialog>`;
}

export function loginForm(ctx: ViewContext, next: string | undefined, email: string | undefined): SafeHtml {
  return html`<form class="stack" method="post" action="/login" novalidate>
    ${next ? html`<input type="hidden" name="next" value="${next}" />` : ''}
    <div class="field">
      <label for="login-email">${ctx.copy.emailLabel}</label>
      <input id="login-email" type="email" name="email" autocomplete="username" value="${email ?? ''}" />
    </div>
    <div class="field">
      <label for="login-password">Password</label>
      <input id="login-password" type="password" name="password" autocomplete="current-password" />
    </div>
    <button type="submit" class="button">${ctx.copy.signInButton}</button>
  </form>`;
}
