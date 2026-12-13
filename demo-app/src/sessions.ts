import { randomUUID } from 'node:crypto';
import type { CartLine, Totals } from './pricing.js';
import { findProduct } from './data.js';

export interface Flash {
  kind: 'status' | 'alert';
  text: string;
}

/** Per-browser state. Each Playwright test gets a fresh browser context, so a fresh session. */
export interface Session {
  id: string;
  /** product slug -> quantity, in the order items were added */
  cart: Map<string, number>;
  userEmail?: string;
  promoCode?: string;
  flash?: Flash;
}

export interface Order {
  id: string;
  sessionId: string;
  customerName: string;
  lines: CartLine[];
  totals: Totals;
  paymentMethod: string;
}

const MAX_SESSIONS = 5000;

export class SessionStore {
  private readonly sessions = new Map<string, Session>();

  get(id: string | undefined): Session | undefined {
    return id ? this.sessions.get(id) : undefined;
  }

  create(): Session {
    if (this.sessions.size >= MAX_SESSIONS) {
      // Demo app: drop the oldest session rather than grow without bound.
      const oldest = this.sessions.keys().next().value;
      if (oldest !== undefined) this.sessions.delete(oldest);
    }
    const session: Session = { id: randomUUID(), cart: new Map() };
    this.sessions.set(session.id, session);
    return session;
  }
}

export class OrderStore {
  private readonly orders = new Map<string, Order>();
  private next = 1001;

  add(order: Omit<Order, 'id'>): Order {
    const saved: Order = { ...order, id: `FL-${this.next++}` };
    this.orders.set(saved.id, saved);
    return saved;
  }

  get(id: string): Order | undefined {
    return this.orders.get(id);
  }
}

export function cartLines(session: Session): CartLine[] {
  const lines: CartLine[] = [];
  for (const [slug, quantity] of session.cart) {
    const product = findProduct(slug);
    if (product) lines.push({ product, quantity });
  }
  return lines;
}

export function cartCount(session: Session): number {
  let count = 0;
  for (const quantity of session.cart.values()) count += quantity;
  return count;
}

export function takeFlash(session: Session): Flash | undefined {
  const flash = session.flash;
  delete session.flash;
  return flash;
}
