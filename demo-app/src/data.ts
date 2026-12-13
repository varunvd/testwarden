/**
 * Synthetic catalogue, accounts and promo codes for Fernleaf Supply, a fictional plant shop.
 * None of this describes a real business or person.
 */
export type Category = 'plants' | 'pots' | 'soil' | 'tools';

export const CATEGORIES: readonly { id: Category; name: string }[] = [
  { id: 'plants', name: 'Plants' },
  { id: 'pots', name: 'Pots' },
  { id: 'soil', name: 'Soil' },
  { id: 'tools', name: 'Tools' },
];

export interface Product {
  slug: string;
  name: string;
  category: Category;
  priceCents: number;
  inStock: boolean;
  description: string;
}

export const PRODUCTS: readonly Product[] = [
  {
    slug: 'monstera-deliciosa',
    name: 'Monstera Deliciosa',
    category: 'plants',
    priceCents: 3400,
    inStock: true,
    description: 'A climbing plant with large split leaves. Likes bright, indirect light.',
  },
  {
    slug: 'snake-plant',
    name: 'Snake Plant',
    category: 'plants',
    priceCents: 2200,
    inStock: true,
    description: 'Upright, striped leaves. Tolerates low light and missed waterings.',
  },
  {
    slug: 'fiddle-leaf-fig',
    name: 'Fiddle Leaf Fig',
    category: 'plants',
    priceCents: 4800,
    inStock: false,
    description: 'Broad, glossy leaves on a slim trunk. Prefers a steady spot near a window.',
  },
  {
    slug: 'golden-pothos',
    name: 'Golden Pothos',
    category: 'plants',
    priceCents: 1450,
    inStock: true,
    description: 'A trailing plant with heart-shaped, gold-flecked leaves.',
  },
  {
    slug: 'terracotta-pot-small',
    name: 'Terracotta Pot, Small',
    category: 'pots',
    priceCents: 600,
    inStock: true,
    description: 'Unglazed clay pot, 12 cm across, with a drainage hole and saucer.',
  },
  {
    slug: 'terracotta-pot-large',
    name: 'Terracotta Pot, Large',
    category: 'pots',
    priceCents: 1500,
    inStock: true,
    description: 'Unglazed clay pot, 24 cm across, with a drainage hole and saucer.',
  },
  {
    slug: 'glazed-pot-blue',
    name: 'Glazed Pot, Ocean Blue',
    category: 'pots',
    priceCents: 2400,
    inStock: true,
    description: 'Stoneware pot with a deep blue glaze, 18 cm across.',
  },
  {
    slug: 'potting-mix',
    name: 'Potting Mix, 10 L',
    category: 'soil',
    priceCents: 950,
    inStock: true,
    description: 'Peat-free mix for most houseplants.',
  },
  {
    slug: 'orchid-bark',
    name: 'Orchid Bark, 5 L',
    category: 'soil',
    priceCents: 1100,
    inStock: true,
    description: 'Coarse bark chips for orchids and aroids.',
  },
  {
    slug: 'brass-watering-can',
    name: 'Brass Watering Can',
    category: 'tools',
    priceCents: 3900,
    inStock: true,
    description: 'A 1 litre can with a long, narrow spout for indoor plants.',
  },
  {
    slug: 'pruning-shears',
    name: 'Pruning Shears',
    category: 'tools',
    priceCents: 1800,
    inStock: true,
    description: 'Bypass shears with a locking catch.',
  },
  {
    slug: 'plant-mister',
    name: 'Glass Plant Mister',
    category: 'tools',
    priceCents: 1200,
    inStock: true,
    description: 'A 250 ml glass spray bottle with a fine mist nozzle.',
  },
];

export function findProduct(slug: string): Product | undefined {
  return PRODUCTS.find((p) => p.slug === slug);
}

export interface Account {
  email: string;
  /** Plain text on purpose: these are throwaway demo credentials, not a pattern to copy. */
  password: string;
  name: string;
  storeCreditCents: number;
}

export const ACCOUNTS: readonly Account[] = [
  { email: 'ada@fernleaf.test', password: 'greenhouse-42', name: 'Ada Moss', storeCreditCents: 2500 },
  { email: 'ben@fernleaf.test', password: 'seedling-17', name: 'Ben Rowan', storeCreditCents: 0 },
];

export function findAccount(email: string): Account | undefined {
  const wanted = email.trim().toLowerCase();
  return ACCOUNTS.find((a) => a.email === wanted);
}

export interface PromoCode {
  code: string;
  percentOff: number;
  expired: boolean;
}

export const PROMO_CODES: readonly PromoCode[] = [
  { code: 'FERN10', percentOff: 10, expired: false },
  { code: 'SPRING5', percentOff: 5, expired: true },
];

export function findPromo(code: string): PromoCode | undefined {
  const wanted = code.trim().toUpperCase();
  return PROMO_CODES.find((p) => p.code === wanted);
}
