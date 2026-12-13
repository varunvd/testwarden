import { describe, expect, it } from 'vitest';
import { validateCheckout } from './app.js';
import { configFromEnv } from './config.js';
import { copyFor } from './copy.js';
import { html } from './html.js';

describe('configFromEnv', () => {
  it('defaults to v1 with no planted bug', () => {
    expect(configFromEnv({})).toEqual({ version: 1, plantedBug: false });
  });

  it('reads v2 and the bug flag', () => {
    expect(configFromEnv({ APP_VERSION: '2', PLANTED_BUG: 'true' })).toEqual({
      version: 2,
      plantedBug: true,
    });
  });

  it('rejects unknown versions instead of guessing', () => {
    expect(() => configFromEnv({ APP_VERSION: '3' })).toThrow(/APP_VERSION/);
  });
});

describe('copyFor', () => {
  it('renames controls in v2', () => {
    expect(copyFor(1).addToCart).toBe('Add to cart');
    expect(copyFor(2).addToCart).toBe('Add to basket');
  });
});

describe('html', () => {
  it('escapes interpolated text', () => {
    const q = '<script>alert("x")</script>';
    expect(html`<p>${q}</p>`.value).toBe('<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>');
  });

  it('does not double-escape nested templates', () => {
    const list = html`<ul>${[html`<li>${'a&b'}</li>`]}</ul>`;
    expect(list.value).toBe('<ul><li>a&amp;b</li></ul>');
  });
});

describe('validateCheckout', () => {
  const valid = {
    fullName: 'Ada Moss',
    street: '12 Fern Lane',
    city: 'Mossbury',
    postcode: '40210',
    payment: 'delivery',
  };

  it('accepts a complete form', () => {
    expect(validateCheckout(valid)).toEqual({});
  });

  it('reports each problem', () => {
    expect(validateCheckout({ ...valid, fullName: '', postcode: '4021', payment: 'iou' })).toEqual({
      fullName: 'Full name is required.',
      postcode: 'Enter a valid 5-digit code.',
      payment: 'Choose a payment method.',
    });
  });
});
