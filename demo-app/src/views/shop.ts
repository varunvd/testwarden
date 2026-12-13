import { CATEGORIES, type Category, type Product } from '../data.js';
import { attr, html, type SafeHtml } from '../html.js';
import { MAX_QUANTITY, formatMoney } from '../pricing.js';
import type { ViewContext } from './context.js';
import { layout } from './layout.js';

export type SortOrder = 'featured' | 'price-asc' | 'price-desc';

export const SORT_OPTIONS: readonly { id: SortOrder; label: string }[] = [
  { id: 'featured', label: 'Featured' },
  { id: 'price-asc', label: 'Price: low to high' },
  { id: 'price-desc', label: 'Price: high to low' },
];

export interface ShopQuery {
  category: Category | 'all';
  sort: SortOrder;
}

function productCount(n: number): string {
  return `${n} ${n === 1 ? 'product' : 'products'}`;
}

/** v1 lays products out as a card grid, v2 as a compact list. Same content, different structure. */
export function productList(ctx: ViewContext, products: readonly Product[]): SafeHtml {
  if (ctx.config.version === 2) {
    return html`<ul class="product-list">
      ${products.map(
        (p) =>
          html`<li class="product-row">
            <div>
              <h3><a href="/products/${p.slug}">${p.name}</a></h3>
              <span class="muted">${categoryName(p.category)}</span>
              ${p.inStock ? '' : html`<span class="tag">Out of stock</span>`}
            </div>
            <strong class="price">${formatMoney(p.priceCents)}</strong>
          </li>`,
      )}
    </ul>`;
  }
  return html`<ul class="product-grid">
    ${products.map(
      (p) =>
        html`<li>
          <article class="card">
            <h2><a href="/products/${p.slug}">${p.name}</a></h2>
            <p class="price">${formatMoney(p.priceCents)}</p>
            <p class="muted">${categoryName(p.category)}</p>
            ${p.inStock ? '' : html`<p class="tag">Out of stock</p>`}
          </article>
        </li>`,
    )}
  </ul>`;
}

function categoryName(id: Category): string {
  return CATEGORIES.find((c) => c.id === id)?.name ?? id;
}

function searchForm(ctx: ViewContext, q = ''): SafeHtml {
  return html`<form class="search inline-form" role="search" action="/search" method="get">
    <label for="search-q">${ctx.copy.searchLabel}</label>
    <input id="search-q" type="search" name="q" value="${q}" />
    <button type="submit" class="button">Search</button>
  </form>`;
}

export function shopPage(ctx: ViewContext, query: ShopQuery, products: readonly Product[]): SafeHtml {
  const sortSelect = html`<label for="sort">${ctx.copy.sortLabel}</label>
    <select id="sort" name="sort">
      ${SORT_OPTIONS.map((o) => html`<option value="${o.id}" ${attr('selected', o.id === query.sort)}>${o.label}</option>`)}
    </select>`;

  if (ctx.config.version === 2) {
    const catLink = (id: Category | 'all', name: string) =>
      html`<li>
        <a href="/?category=${id}" ${id === query.category ? html` aria-current="page"` : ''}>${name}</a>
      </li>`;
    return layout(
      ctx,
      'Shop',
      html`<h1>Shop all plants &amp; supplies</h1>
        <div class="shop-layout">
          <aside>
            <nav aria-label="Categories">
              <ul class="category-links">
                ${catLink('all', 'All')} ${CATEGORIES.map((c) => catLink(c.id, c.name))}
              </ul>
            </nav>
          </aside>
          <section>
            <form class="inline-form" action="/" method="get">
              <input type="hidden" name="category" value="${query.category}" />
              ${sortSelect}
              <button type="submit" class="button button-quiet">${ctx.copy.applyFilters}</button>
            </form>
            <p class="muted">${productCount(products.length)}</p>
            ${productList(ctx, products)}
          </section>
        </div>`,
    );
  }

  return layout(
    ctx,
    'Shop',
    html`<h1>Shop all plants &amp; supplies</h1>
      ${searchForm(ctx)}
      <form class="filters inline-form" action="/" method="get">
        <label for="category">Category</label>
        <select id="category" name="category">
          <option value="all" ${attr('selected', query.category === 'all')}>All</option>
          ${CATEGORIES.map((c) => html`<option value="${c.id}" ${attr('selected', c.id === query.category)}>${c.name}</option>`)}
        </select>
        ${sortSelect}
        <button type="submit" class="button button-quiet">${ctx.copy.applyFilters}</button>
      </form>
      <p class="muted">${productCount(products.length)}</p>
      ${productList(ctx, products)}`,
  );
}

export function searchPage(ctx: ViewContext, q: string, results: readonly Product[]): SafeHtml {
  let message: string;
  if (q === '') message = 'Enter a search term.';
  else if (results.length === 0) message = `No products match "${q}".`;
  else message = `${results.length} ${results.length === 1 ? 'result' : 'results'} for "${q}"`;

  return layout(
    ctx,
    'Search results',
    html`<h1>Search results</h1>
      ${ctx.config.version === 1 ? searchForm(ctx, q) : ''}
      <p role="status">${message}</p>
      ${results.length > 0 ? productList(ctx, results) : html`<p><a href="/">Back to the shop</a></p>`}`,
  );
}

export function productPage(ctx: ViewContext, product: Product): SafeHtml {
  const v2 = ctx.config.version === 2;
  const quantityControl = v2
    ? html`<label for="quantity">${ctx.copy.quantityLabel}</label>
        <select id="quantity" name="quantity" ${attr('disabled', !product.inStock)}>
          ${Array.from({ length: MAX_QUANTITY }, (_, i) => html`<option value="${i + 1}">${i + 1}</option>`)}
        </select>`
    : html`<label for="quantity">${ctx.copy.quantityLabel}</label>
        <input
          id="quantity"
          type="number"
          name="quantity"
          value="1"
          min="1"
          max="${MAX_QUANTITY}"
          ${attr('disabled', !product.inStock)}
        />`;

  const buyForm = html`<form class="inline-form" method="post" action="/cart/add">
    <input type="hidden" name="slug" value="${product.slug}" />
    ${quantityControl}
    <button type="submit" class="button" ${attr('disabled', !product.inStock)}>${ctx.copy.addToCart}</button>
  </form>`;

  const details = html`<p class="price price-large">${formatMoney(product.priceCents)}</p>
    <p class="${product.inStock ? 'stock' : 'tag'}">${product.inStock ? 'In stock' : 'Out of stock'}</p>`;

  return layout(
    ctx,
    product.name,
    html`<nav aria-label="Breadcrumb" class="breadcrumb">
        <a href="/">Shop</a> / <a href="/?category=${product.category}">${categoryName(product.category)}</a>
      </nav>
      <article class="${v2 ? 'product product-v2' : 'product'}">
        <div>
          <h1>${product.name}</h1>
          ${v2 ? '' : details}
          <p>${product.description}</p>
          ${v2 ? '' : buyForm}
        </div>
        ${v2 ? html`<aside class="buy-box">${details}${buyForm}</aside>` : ''}
      </article>`,
  );
}
