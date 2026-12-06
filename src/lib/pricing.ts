/**
 * TIEKĖJO PREKIŲ KAINODARA – kad po VISŲ išlaidų liktų jūsų antkainis (pvz. 15 %):
 *
 *   savikaina  = prekė (AliExpress kaina su PVM) + siuntimas + muitas (ne iš ES)
 *   pirkimas   = savikaina + PayPal valiutos keitimas (Auto-pay moka USD)
 *   lieka      = pirkimas × antkainis + priedas                      ← jūsų uždarbis
 *   kaina      = (pirkimas + lieka + kortelės fiks. mokestis) / (1 / (1 + PVM) − kortelės %), apvalinant į viršų iki ,99
 *
 * Taigi iš pirkėjo sumokėtos kainos sumokamas pardavimo PVM (jei įjungtas – COSTS.salesVat), kortelės mokestis,
 * AliExpress pirkimas su valiutos keitimu ir lieka ne mažiau kaip antkainis. AliExpress sumokėtas PVM – išlaidos (neatskaitomas).
 * Naudoja: importas (functions/api/importas), kainų patikra (scripts/aliexpress-kainos.mjs), /admin/aliexpress.
 * Tik „ištrinamas“ TypeScript (be enum ir pan.) – kad veiktų ir per `node --experimental-strip-types`.
 */

/** ES šalys – iš jų siunčiant muito nėra */
export const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);
/** ES laikinas muitas siuntoms iki 150 € iš ne ES (2026-07-01 – 2028-07-01), už prekės rūšį */
export const DUTY_EUR = 3;
/** Lietuvos PVM – pridedamas tik jei AliExpress kaina be PVM */
export const VAT_RATE = 0.21;

/** Išlaidos, kurias padengia pardavimo kaina. Pasikeitus – keiskite čia */
export const COSTS = {
  /**
   * PVM nuo jūsų pardavimo kainos. 0 – taikoma smulkiojo verslo schema (SVS), apyvarta Lietuvoje ≤ 45 000 €/m., PVM neskaičiuojamas.
   * Viršijus ribą – 0.21 (PVM skaičiuojamas nuo to mėnesio, kai riba viršyta)
   */
  salesVat: 0,
  /** Kortelės mokestis (Stripe; ES „premium“ kortelės – atsargiai imamas didesnis) */
  paymentPct: 0.019,
  paymentFixed: 0.25,
  /** PayPal valiutos keitimas, kai AliExpress Auto-pay moka USD (atsargiai) */
  fxPct: 0.04,
};

export interface Markup {
  /** Antkainis, % */
  markup: number;
  /** Pastovus priedas, € */
  fixed: number;
  /** Apvalinti iki ,99 */
  round: boolean;
}
export const DEFAULT_MARKUP: Markup = { markup: 15, fixed: 0, round: true };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pardavimo kaina iš savikainos – kad po PVM, kortelės mokesčio ir valiutos keitimo liktų antkainis */
export function salePrice(cost: number, m: Markup, c = COSTS): number {
  const purchase = cost * (1 + c.fxPct);
  const keep = purchase * (1 + m.markup / 100) + m.fixed;
  let v = (keep + c.paymentFixed) / (1 / (1 + c.salesVat) - c.paymentPct);
  if (m.round) v = Math.max(0.99, Math.ceil(v - 0.0001) - 0.01);
  else v = Math.ceil(v * 100 - 1e-6) / 100;
  return r2(v);
}

/** Kas lieka iš pardavimo kainos (patikrai ir ataskaitoms) */
export function profitOf(price: number, cost: number, c = COSTS): { vat: number; payment: number; purchase: number; profit: number } {
  const vat = r2((price * c.salesVat) / (1 + c.salesVat));
  const payment = r2(price * c.paymentPct + c.paymentFixed);
  const purchase = r2(cost * (1 + c.fxPct));
  return { vat, payment, purchase, profit: r2(price - vat - payment - purchase) };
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
