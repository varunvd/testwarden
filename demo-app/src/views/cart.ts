import type { PromoCode } from '../data.js';
import { html, type SafeHtml } from '../html.js';
import { MAX_QUANTITY, formatMoney, lineTotalCents, type CartLine, type Totals } from '../pricing.js';
import type { ViewContext } from './context.js';
import { layout } from './layout.js';

/** The totals block, shared by the cart, checkout and order confirmation pages. */
export function orderSummary(totals: Totals, promo: PromoCode | undefined, extra?: SafeHtml): SafeHtml {
  return html`<section class="summary" aria-labelledby="summary-title">
    <h2 id="summary-title">Order summary</h2>
    <dl>
      <div>
        <dt>Subtotal</dt>
        <dd>${formatMoney(totals.subtotalCents)}</dd>
      </div>
      ${
        totals.discountCents > 0 && promo
          ? html`<div>
              <dt>Discount (${promo.code})</dt>
              <dd>-${formatMoney(totals.discountCents)}</dd>
            </div>`
          : ''
      }
      <div>
        <dt>Shipping</dt>
        <dd>${totals.shippingCents === 0 ? 'Free' : formatMoney(totals.shippingCents)}</dd>
      </div>
      <div class="total">
        <dt>Order total</dt>
        <dd>${formatMoney(totals.totalCents)}</dd>
      </div>
    </dl>
    ${extra ?? ''}
  </section>`;
}

export function cartPage(
  ctx: ViewContext,
  lines: readonly CartLine[],
  totals: Totals,
  promo: PromoCode | undefined,
): SafeHtml {
  if (lines.length === 0) {
    return layout(
      ctx,
      'Your cart',
      html`<h1>Your cart</h1>
        <p>Your cart is empty.</p>
        <p><a class="button" href="/">Continue shopping</a></p>`,
    );
  }

  const v2 = ctx.config.version === 2;
  const rows = lines.map((line) => {
    const { product, quantity } = line;
    const qtyId = `qty-${product.slug}`;
    return html`<tr>
      <th scope="row"><a href="/products/${product.slug}">${product.name}</a></th>
      <td>${formatMoney(product.priceCents)}</td>
      <td>
        <form class="inline-form" method="post" action="/cart/update">
          <input type="hidden" name="slug" value="${product.slug}" />
          <label class="visually-hidden" for="${qtyId}">Quantity for ${product.name}</label>
          <input
            id="${qtyId}"
            class="qty"
            type="number"
            name="quantity"
            value="${quantity}"
            min="0"
            max="${MAX_QUANTITY}"
          />
          <button type="submit" class="button button-quiet">${ctx.copy.updateQuantity}</button>
        </form>
      </td>
      <td>${formatMoney(lineTotalCents(line))}</td>
      <td>
        <form method="post" action="/cart/remove">
          <input type="hidden" name="slug" value="${product.slug}" />
          <button
            type="submit"
            class="${v2 ? 'icon-button' : 'link-button'}"
            aria-label="Remove ${product.name}"
          >
            ${v2 ? '×' : 'Remove'}
          </button>
        </form>
      </td>
    </tr>`;
  });

  const table = html`<table class="cart-table">
    <caption class="visually-hidden">
      Items in your cart
    </caption>
    <thead>
      <tr>
        <th scope="col">Product</th>
        <th scope="col">Price</th>
        <th scope="col">Quantity</th>
        <th scope="col">Total</th>
        <th scope="col"><span class="visually-hidden">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>`;

  const promoForm = html`<form class="inline-form promo" method="post" action="/cart/promo">
    <label for="promo-code">Promo code</label>
    <input id="promo-code" name="code" autocomplete="off" value="${promo?.code ?? ''}" />
    <button type="submit" class="button button-quiet">${ctx.copy.promoButton}</button>
  </form>`;

  const checkout = html`<p><a class="button" href="/checkout">${ctx.copy.checkoutLink}</a></p>`;

  // v2 moves the promo form and checkout button into a sidebar next to the items.
  return layout(
    ctx,
    'Your cart',
    v2
      ? html`<h1>Your cart</h1>
          <div class="two-column">
            <div>${table}</div>
            <div>${orderSummary(totals, promo, html`${promoForm}${checkout}`)}</div>
          </div>`
      : html`<h1>Your cart</h1>
          ${table} ${promoForm} ${orderSummary(totals, promo)} ${checkout}`,
  );
}
