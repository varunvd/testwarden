# Fernleaf Supply (demo app)

A small fictional plant shop that testwarden generates and heals tests against. All products, people and orders are synthetic.

It has a shop with category filters and sorting, search, product pages, a cart with quantities and promo codes, sign-in, and checkout with validation.

## Variants

| Variant | Env                           | Port (compose) | What it is                                        |
| ------- | ----------------------------- | -------------- | ------------------------------------------------- |
| v1      | `APP_VERSION=1`               | 3001           | The original UI                                   |
| v2      | `APP_VERSION=2`               | 3002           | Renamed controls, moved forms, a different layout |
| bug     | `APP_VERSION=2 PLANTED_BUG=1` | 3003           | v2 with one deliberate defect                     |

**What v2 changes.** Every renamed control is listed in [`src/copy.ts`](src/copy.ts): "Add to cart" becomes "Add to basket", "Sign in" becomes "Log in", and so on. Sign-in moves from its own page into a dialog. Search moves into the header. The quantity field becomes a dropdown. The product grid becomes a list, and the cart and checkout gain a sidebar.

**What v2 keeps.** Headings, status and error messages, prices and totals are identical. A healer may follow a renamed button, but it has no reason to change what a test expects to see.

**The planted bug.** With `PLANTED_BUG=1` the cart subtotal ignores quantity: two $34 plants show a $34.00 subtotal while the line total correctly says $68.00 ([`src/pricing.ts`](src/pricing.ts)). Single items are priced correctly, so the bug only shows up when a test checks a quantity above one.

## Demo accounts and codes

| Email               | Password        | Store credit |
| ------------------- | --------------- | ------------ |
| `ada@fernleaf.test` | `greenhouse-42` | $25.00       |
| `ben@fernleaf.test` | `seedling-17`   | none         |

Promo codes: `FERN10` (10% off), `SPRING5` (expired). Shipping is free from $50, otherwise $5.95.

## Running it

```bash
npm run demo:v1     # http://localhost:3001
npm run demo:v2     # http://localhost:3002
npm run demo:bug    # http://localhost:3003
npm run test:demo   # the app's own Playwright tests, all three variants
```

Or `docker compose up` from the repository root.
