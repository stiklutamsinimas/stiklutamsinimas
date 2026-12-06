/**
 * TIEKĖJO PREKIŲ KAINODARA: pardavimo kaina = (prekė + siuntimas + muitas) × (1 + antkainis %) + priedas, apvalinant iki ,99.
 * Naudoja: importas (functions/api/importas), kasdienė kainų patikra (scripts/aliexpress-kainos.mjs), /admin/aliexpress.
 * Tik „ištrinamas“ TypeScript (be enum ir pan.) – kad veiktų ir per `node --experimental-strip-types`.
 */

/** ES šalys – iš jų siunčiant muito nėra */
export const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);
/** ES laikinas muitas siuntoms iki 150 € iš ne ES (2026-07-01 – 2028-07-01), už prekės rūšį */
export const DUTY_EUR = 3;
/** Lietuvos PVM – pridedamas tik jei AliExpress kaina be PVM */
export const VAT_RATE = 0.21;

export interface Markup {
  /** Antkainis, % */
  markup: number;
  /** Pastovus priedas, € */
  fixed: number;
  /** Apvalinti iki ,99 */
  round: boolean;
}
export const DEFAULT_MARKUP: Markup = { markup: 100, fixed: 0, round: true };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pardavimo kaina iš savikainos */
export function salePrice(cost: number, m: Markup): number {
  let v = cost * (1 + m.markup / 100) + m.fixed;
  if (m.round) v = Math.max(0.99, Math.ceil(v - 0.0001) - 0.01);
  return r2(v);
}

export interface Landed {
  /** Prekės kaina su PVM */
  item: number;
  shipping: number;
  duty: number;
  /** Savikaina: prekė + siuntimas + muitas */
  total: number;
  /** Iš kur siunčiama (šalies kodas), null – nežinoma */
  from: string | null;
}

/**
 * Savikaina vienam vienetui. Nežinant, iš kur siunčiama, muitas pridedamas (saugiau – kad neparduotumėte nuostolingai).
 */
export function landedCost(o: { price: number; includesTax: boolean; shipping: number; from: string | null }): Landed {
  const item = r2(o.includesTax ? o.price : o.price * (1 + VAT_RATE));
  const shipping = r2(Math.max(0, o.shipping));
  const duty = o.from && EU.has(o.from.toUpperCase()) ? 0 : DUTY_EUR;
  return { item, shipping, duty, total: r2(item + shipping + duty), from: o.from ? o.from.toUpperCase() : null };
}

/** Produkto nustatymai (.md) → antkainis; trūkstami – numatytieji */
export function markupOf(d: { markup?: unknown; markupFixed?: unknown; priceRound?: unknown }): Markup {
  const n = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
  return {
    markup: Math.max(0, n(d.markup, DEFAULT_MARKUP.markup)),
    fixed: Math.max(0, n(d.markupFixed, DEFAULT_MARKUP.fixed)),
    round: typeof d.priceRound === 'boolean' ? d.priceRound : DEFAULT_MARKUP.round,
  };
}
