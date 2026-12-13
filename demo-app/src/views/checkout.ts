import type { PromoCode } from '../data.js';
import { attr, html, type SafeHtml } from '../html.js';
import { formatMoney, type Totals } from '../pricing.js';
import type { Order } from '../sessions.js';
import { orderSummary } from './cart.js';
import type { ViewContext } from './context.js';
import { layout } from './layout.js';

export const PAYMENT_METHODS = [
  { id: 'delivery', label: 'Pay on delivery' },
  { id: 'credit', label: 'Store credit' },
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]['id'];

export interface CheckoutForm {
  fullName: string;
  street: string;
  city: string;
  postcode: string;
  payment: string;
}

export type CheckoutErrors = Partial<Record<keyof CheckoutForm | 'form', string>>;

function field(
  id: keyof CheckoutForm,
  label: string,
  value: string,
  error: string | undefined,
  autocomplete: string,
): SafeHtml {
  const errorId = `${id}-error`;
  return html`<div class="field">
    <label for="${id}">${label}</label>
    <input
      id="${id}"
      name="${id}"
      value="${value}"
      autocomplete="${autocomplete}"
      aria-required="true"
      ${error ? html`aria-invalid="true" aria-describedby="${errorId}"` : ''}
    />
    ${error ? html`<p class="field-error" id="${errorId}">${error}</p>` : ''}
  </div>`;
}

export function checkoutPage(
  ctx: ViewContext,
  form: CheckoutForm,
  errors: CheckoutErrors,
  totals: Totals,
  promo: PromoCode | undefined,
): SafeHtml {
  const v2 = ctx.config.version === 2;
  const hasErrors = Object.keys(errors).length > 0;

  const addressFields = html` ${field('fullName', 'Full name', form.fullName, errors.fullName, 'name')}
  ${field('street', 'Street address', form.street, errors.street, 'street-address')}
  ${field('city', 'City', form.city, errors.city, 'address-level2')}
  ${field('postcode', ctx.copy.postcodeLabel, form.postcode, errors.postcode, 'postal-code')}`;

  const payment = html`<fieldset>
    <legend>Payment method</legend>
    ${PAYMENT_METHODS.map(
      (m) =>
        html`<label class="radio">
          <input type="radio" name="payment" value="${m.id}" ${attr('checked', form.payment === m.id)} />
          ${m.label}
        </label>`,
    )}
    ${errors.payment ? html`<p class="field-error">${errors.payment}</p>` : ''}
  </fieldset>`;

  const errorSummary = hasErrors
    ? html`<div class="flash flash-alert" role="alert">
        <p>${errors.form ?? 'Please fix the errors below.'}</p>
      </div>`
    : '';

  const formHtml = html`<form class="stack checkout-form" method="post" action="/checkout" novalidate>
    ${errorSummary}
    ${
      v2
        ? html`<fieldset>
            <legend>Shipping address</legend>
            ${addressFields}
          </fieldset>`
        : addressFields
    }
    ${payment}
    <button type="submit" class="button">${ctx.copy.placeOrder}</button>
  </form>`;

  // v2 puts the order summary first, in a sidebar, and groups the address into a fieldset.
  return layout(
    ctx,
    'Checkout',
    v2
      ? html`<h1>Checkout</h1>
          <div class="two-column reverse">
            <div>${formHtml}</div>
            <div>${orderSummary(totals, promo)}</div>
          </div>`
      : html`<h1>Checkout</h1>
          ${formHtml} ${orderSummary(totals, promo)}`,
  );
}

export function orderPage(ctx: ViewContext, order: Order): SafeHtml {
  return layout(
    ctx,
    'Order confirmed',
    html`<h1>Order confirmed</h1>
      <p>Thank you, ${order.customerName}. Your order number is <strong>${order.id}</strong>.</p>
      <ul class="order-lines">
        ${order.lines.map(
          (l) => html`<li>${l.quantity} × ${l.product.name} (${formatMoney(l.product.priceCents)} each)</li>`,
        )}
      </ul>
      <p>
        Payment: ${PAYMENT_METHODS.find((m) => m.id === order.paymentMethod)?.label ?? order.paymentMethod}
      </p>
      ${orderSummary(order.totals, undefined)}
      <p><a class="button" href="/">Continue shopping</a></p>`,
  );
}
