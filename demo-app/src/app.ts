import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from './config.js';
import { copyFor } from './copy.js';
import { CATEGORIES, PRODUCTS, findAccount, findProduct, findPromo, type Category } from './data.js';
import type { SafeHtml } from './html.js';
import { MAX_QUANTITY, computeTotals } from './pricing.js';
import {
  OrderStore,
  SessionStore,
  cartCount,
  cartLines,
  takeFlash,
  type Flash,
  type Session,
} from './sessions.js';
import { cartPage } from './views/cart.js';
import {
  PAYMENT_METHODS,
  checkoutPage,
  orderPage,
  type CheckoutErrors,
  type CheckoutForm,
} from './views/checkout.js';
import type { ViewContext } from './views/context.js';
import { loginPage, notFoundPage } from './views/misc.js';
import {
  SORT_OPTIONS,
  productPage,
  searchPage,
  shopPage,
  type ShopQuery,
  type SortOrder,
} from './views/shop.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      session: Session;
    }
  }
}

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const SESSION_COOKIE = 'fernleaf_sid';

export function createApp(config: AppConfig): express.Express {
  const app = express();
  const sessions = new SessionStore();
  const orders = new OrderStore();
  const copy = copyFor(config.version);

  app.disable('x-powered-by');
  app.use('/static', express.static(PUBLIC_DIR, { maxAge: 0 }));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', version: config.version });
  });

  // Cookie-backed in-memory session for every other route.
  app.use((req, res, next) => {
    let session = sessions.get(readCookie(req, SESSION_COOKIE));
    if (!session) {
      session = sessions.create();
      res.cookie(SESSION_COOKIE, session.id, { httpOnly: true, sameSite: 'lax', path: '/' });
    }
    res.locals.session = session;
    next();
  });

  function context(res: Response, extra: Partial<ViewContext> = {}): ViewContext {
    const session = res.locals.session;
    return {
      config,
      copy,
      user: session.userEmail ? findAccount(session.userEmail) : undefined,
      cartCount: cartCount(session),
      flash: takeFlash(session),
      ...extra,
    };
  }

  function send(res: Response, page: SafeHtml, status = 200): void {
    res.status(status).type('html').send(page.value);
  }

  function redirectWith(res: Response, location: string, flash?: Flash): void {
    if (flash) res.locals.session.flash = flash;
    res.redirect(303, location);
  }

  function totalsFor(session: Session) {
    const promo = session.promoCode ? findPromo(session.promoCode) : undefined;
    return { lines: cartLines(session), promo, totals: computeTotals(cartLines(session), promo, config) };
  }

  // ---- Shop -------------------------------------------------------------------------------

  app.get('/', (req, res) => {
    const query = parseShopQuery(req);
    const products = PRODUCTS.filter((p) => query.category === 'all' || p.category === query.category);
    const sorted = [...products];
    if (query.sort === 'price-asc') sorted.sort((a, b) => a.priceCents - b.priceCents);
    if (query.sort === 'price-desc') sorted.sort((a, b) => b.priceCents - a.priceCents);

    // v2: /?login=1 renders the sign-in dialog already open.
    const openLogin = config.version === 2 && str(req.query.login) === '1';
    const login = openLogin ? { open: true, next: safeNext(str(req.query.next)) } : undefined;
    send(res, shopPage(context(res, login ? { login } : {}), query, sorted));
  });

  app.get('/search', (req, res) => {
    const q = str(req.query.q).trim().slice(0, 100);
    const needle = q.toLowerCase();
    const results =
      q === ''
        ? []
        : PRODUCTS.filter((p) =>
            [p.name, p.category, p.description].some((text) => text.toLowerCase().includes(needle)),
          );
    send(res, searchPage(context(res), q, results));
  });

  app.get('/products/:slug', (req, res) => {
    const product = findProduct(req.params.slug);
    if (!product) return send(res, notFoundPage(context(res)), 404);
    send(res, productPage(context(res), product));
  });

  // ---- Cart -------------------------------------------------------------------------------

  app.get('/cart', (_req, res) => {
    const { lines, promo, totals } = totalsFor(res.locals.session);
    send(res, cartPage(context(res), lines, totals, promo));
  });

  app.post('/cart/add', (req, res) => {
    const session = res.locals.session;
    const product = findProduct(str(req.body.slug));
    if (!product)
      return redirectWith(res, '/cart', { kind: 'alert', text: 'That product no longer exists.' });
    if (!product.inStock) {
      return redirectWith(res, `/products/${product.slug}`, {
        kind: 'alert',
        text: `${product.name} is out of stock.`,
      });
    }
    const quantity = clampQuantity(str(req.body.quantity), 1);
    const current = session.cart.get(product.slug) ?? 0;
    session.cart.set(product.slug, Math.min(MAX_QUANTITY, current + quantity));
    redirectWith(res, '/cart', { kind: 'status', text: `${product.name} was added.` });
  });

  app.post('/cart/update', (req, res) => {
    const session = res.locals.session;
    const product = findProduct(str(req.body.slug));
    if (product && session.cart.has(product.slug)) {
      const quantity = clampQuantity(str(req.body.quantity), 0);
      if (quantity === 0) session.cart.delete(product.slug);
      else session.cart.set(product.slug, quantity);
    }
    redirectWith(res, '/cart', { kind: 'status', text: 'Cart updated.' });
  });

  app.post('/cart/remove', (req, res) => {
    const session = res.locals.session;
    const product = findProduct(str(req.body.slug));
    if (product && session.cart.delete(product.slug)) {
      return redirectWith(res, '/cart', { kind: 'status', text: `${product.name} was removed.` });
    }
    redirectWith(res, '/cart');
  });

  app.post('/cart/promo', (req, res) => {
    const session = res.locals.session;
    const code = str(req.body.code).trim();
    const promo = findPromo(code);
    if (code === '') return redirectWith(res, '/cart', { kind: 'alert', text: 'Enter a promo code.' });
    if (!promo) return redirectWith(res, '/cart', { kind: 'alert', text: "That code isn't valid." });
    if (promo.expired) return redirectWith(res, '/cart', { kind: 'alert', text: 'This code has expired.' });
    session.promoCode = promo.code;
    redirectWith(res, '/cart', {
      kind: 'status',
      text: `Promo code ${promo.code} applied: ${promo.percentOff}% off.`,
    });
  });

  // ---- Account ----------------------------------------------------------------------------

  app.get('/login', (req, res) => {
    const next = safeNext(str(req.query.next));
    if (config.version === 2) {
      const params = new URLSearchParams({ login: '1', ...(next ? { next } : {}) });
      return res.redirect(303, `/?${params.toString()}`);
    }
    send(res, loginPage(context(res), next ? { next } : {}));
  });

  app.post('/login', (req, res) => {
    const session = res.locals.session;
    const email = str(req.body.email).trim();
    const password = str(req.body.password);
    const next = safeNext(str(req.body.next));
    const account = findAccount(email);

    if (account && account.password === password) {
      session.userEmail = account.email;
      return redirectWith(res, next ?? '/', { kind: 'status', text: `Welcome back, ${account.name}.` });
    }

    const error =
      email === '' || password === '' ? 'Enter your email and password.' : 'Incorrect email or password.';
    if (config.version === 2) {
      const ctx = context(res, { login: { open: true, error, email, ...(next ? { next } : {}) } });
      return send(res, shopPage(ctx, { category: 'all', sort: 'featured' }, PRODUCTS), 401);
    }
    send(res, loginPage(context(res), { error, email, ...(next ? { next } : {}) }), 401);
  });

  app.post('/logout', (_req, res) => {
    delete res.locals.session.userEmail;
    redirectWith(res, '/', { kind: 'status', text: 'You have signed out.' });
  });

  // ---- Checkout ---------------------------------------------------------------------------

  app.get('/checkout', (_req, res) => {
    const session = res.locals.session;
    if (!session.userEmail) {
      return redirectWith(res, '/login?next=%2Fcheckout', {
        kind: 'status',
        text: 'Please sign in to check out.',
      });
    }
    if (session.cart.size === 0) return redirectWith(res, '/cart');
    const { promo, totals } = totalsFor(session);
    const account = findAccount(session.userEmail);
    const form: CheckoutForm = {
      fullName: account?.name ?? '',
      street: '',
      city: '',
      postcode: '',
      payment: 'delivery',
    };
    send(res, checkoutPage(context(res), form, {}, totals, promo));
  });

  app.post('/checkout', (req, res) => {
    const session = res.locals.session;
    const account = session.userEmail ? findAccount(session.userEmail) : undefined;
    if (!account) return redirectWith(res, '/login?next=%2Fcheckout');
    if (session.cart.size === 0) return redirectWith(res, '/cart');

    const form: CheckoutForm = {
      fullName: str(req.body.fullName).trim(),
      street: str(req.body.street).trim(),
      city: str(req.body.city).trim(),
      postcode: str(req.body.postcode).trim(),
      payment: str(req.body.payment),
    };
    const { lines, promo, totals } = totalsFor(session);
    const errors = validateCheckout(form);
    if (!errors.payment && form.payment === 'credit' && account.storeCreditCents < totals.totalCents) {
      errors.payment = 'Not enough store credit for this order.';
      errors.form = 'Not enough store credit for this order.';
    }
    if (Object.keys(errors).length > 0) {
      return send(res, checkoutPage(context(res), form, errors, totals, promo), 422);
    }

    const order = orders.add({
      sessionId: session.id,
      customerName: form.fullName,
      lines,
      totals,
      paymentMethod: form.payment,
    });
    session.cart.clear();
    delete session.promoCode;
    res.redirect(303, `/orders/${order.id}`);
  });

  app.get('/orders/:id', (req, res) => {
    const order = orders.get(req.params.id);
    if (!order || order.sessionId !== res.locals.session.id) {
      return send(res, notFoundPage(context(res)), 404);
    }
    send(res, orderPage(context(res), order));
  });

  app.use((_req, res) => {
    send(res, notFoundPage(context(res)), 404);
  });

  return app;
}

// ---- Helpers --------------------------------------------------------------------------------

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

/** Only allow same-site relative redirects after sign-in. */
function safeNext(next: string): string | undefined {
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : undefined;
}

function clampQuantity(raw: string, min: number): number {
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n)) return min === 0 ? 0 : 1;
  return Math.max(min, Math.min(MAX_QUANTITY, n));
}

function parseShopQuery(req: Request): ShopQuery {
  const category = str(req.query.category);
  const sort = str(req.query.sort);
  return {
    category: CATEGORIES.some((c) => c.id === category) ? (category as Category) : 'all',
    sort: SORT_OPTIONS.some((o) => o.id === sort) ? (sort as SortOrder) : 'featured',
  };
}

export function validateCheckout(form: CheckoutForm): CheckoutErrors {
  const errors: CheckoutErrors = {};
  if (form.fullName === '') errors.fullName = 'Full name is required.';
  if (form.street === '') errors.street = 'Street address is required.';
  if (form.city === '') errors.city = 'City is required.';
  if (!/^\d{5}$/.test(form.postcode)) errors.postcode = 'Enter a valid 5-digit code.';
  if (!PAYMENT_METHODS.some((m) => m.id === form.payment)) errors.payment = 'Choose a payment method.';
  return errors;
}
