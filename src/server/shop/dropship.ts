/**
 * TIEKĖJO (AliExpress) PREKIŲ UŽSAKYMAS.
 * 1) Pateikus užsakymą su tiekėjo prekėmis, jis įsimenamas KV (raktas „uzsakymas:<nr>“, saugoma 120 d.).
 * 2) Apmokėjus (Stripe / Paysera) – prekės automatiškai užsakomos AliExpress pirkėjo adresu (aliexpress.ds.order.create).
 *    Bankiniu pavedimu apmokėtus užsakymus užsakote /admin/aliexpress mygtuku „Užsakyti AliExpress“.
 * 3) Jums siunčiamas laiškas: AliExpress užsakymo nr. arba kodėl nepavyko (tada užsakykite rankiniu būdu).
 */
import { sendMail } from './email.ts';
import type { Env } from './env.ts';
import { accessToken, aeConfigured, getProduct, loadToken, placeOrder, productIdFromUrl, shippingOptions, type AeOrderItem } from './aliexpress.ts';
import { countyName, type Catalog, type Customer, type PaymentMethod, type PricedOrder, type SupplierEntry } from '../../lib/shop-core.ts';

const PREFIX = 'uzsakymas:';
const TTL = 120 * 24 * 3600;

export type AeStatus = 'laukia' | 'sukurtas' | 'klaida' | 'praleistas';

export interface StoredOrder {
  orderNo: string;
  createdAt: number;
  payment: PaymentMethod;
  total: number;
  lines: { id: string; title: string; variant: string; qty: number }[];
  customer: Customer;
  paidAt?: number;
  ae: {
    status: AeStatus;
    orderIds?: string[];
    /** Klaida arba pastaba (pvz. automatinis apmokėjimas nepavyko) */
    note?: string;
    at?: number;
    autoPay?: boolean;
  };
}

/** Trumpa informacija sąrašui (KV metadata – kad nereikėtų skaityti kiekvieno užsakymo) */
export interface OrderMeta {
  status: AeStatus;
  total: number;
  name: string;
  paid: boolean;
}

const metaOf = (o: StoredOrder): OrderMeta => ({
  status: o.ae.status,
  total: o.total,
  name: `${o.customer.firstName} ${o.customer.lastName}`.trim(),
  paid: Boolean(o.paidAt),
});

async function save(env: Env, o: StoredOrder) {
  await env.PARDUOTUVE_KV!.put(PREFIX + o.orderNo, JSON.stringify(o), { expirationTtl: TTL, metadata: metaOf(o) });
}

export async function loadOrder(env: Env, orderNo: string): Promise<StoredOrder | null> {
  if (!env.PARDUOTUVE_KV || !/^[0-9A-Z-]{6,20}$/.test(orderNo)) return null;
  return (await env.PARDUOTUVE_KV.get(PREFIX + orderNo, 'json')) as StoredOrder | null;
}

/** Naujausi užsakymai su tiekėjo prekėmis (sąrašui /admin/aliexpress) */
export async function listOrders(env: Env, max = 40): Promise<({ orderNo: string } & OrderMeta)[]> {
  if (!env.PARDUOTUVE_KV) return [];
  const all: { name: string; metadata?: OrderMeta }[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.PARDUOTUVE_KV.list<OrderMeta>({ prefix: PREFIX, cursor, limit: 1000 });
    all.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && all.length < 5000);
  // Numeris prasideda data (MMMMMD-…), todėl naujausi – gale
  return all
    .slice(-max)
    .reverse()
    .map((k) => ({ orderNo: k.name.slice(PREFIX.length), ...(k.metadata ?? { status: 'laukia', total: 0, name: '', paid: false }) }));
}

/** Pateiktas užsakymas: jei yra tiekėjo prekių – įsimenamas. Klaida nestabdo užsakymo. */
export async function saveDropshipOrder(
  env: Env,
  catalog: Catalog,
  o: { orderNo: string; order: PricedOrder; customer: Customer; payment: PaymentMethod },
): Promise<void> {
  if (!env.PARDUOTUVE_KV) return;
  const dropshipIds = new Set(catalog.products.filter((p) => p.dropship).map((p) => p.id));
  if (!o.order.lines.some((l) => dropshipIds.has(l.id))) return;
  try {
    await save(env, {
      orderNo: o.orderNo,
      createdAt: Date.now(),
      payment: o.payment,
      total: o.order.total,
      lines: o.order.lines.map((l) => ({ id: l.id, title: l.title, variant: l.variant, qty: l.qty })),
      customer: o.customer,
      ae: { status: 'laukia' },
    });
  } catch (e) {
    console.error('Nepavyko įsiminti tiekėjo užsakymo', e);
  }
}

async function loadSuppliers(request: Request, env: Env): Promise<SupplierEntry[]> {
  const url = new URL('/vidinis/tiekejai.json', request.url);
  const res = env.ASSETS ? await env.ASSETS.fetch(url) : await fetch(url);
  if (!res.ok) throw new Error(`Tiekėjų sąrašas nepasiekiamas (${res.status})`);
  return res.json() as Promise<SupplierEntry[]>;
}

export interface FulfilResult {
  status: AeStatus;
  orderIds?: string[];
  note?: string;
}

/**
 * Užsako tiekėjo prekes AliExpress. Kviečiama apmokėjus (webhook) arba iš /admin/aliexpress.
 * test – bandomasis mokėjimas: AliExpress neužsakoma. force – užsakyti dar kartą (po klaidos).
 */
export async function fulfilDropship(
  env: Env,
  request: Request,
  catalog: Catalog,
  orderNo: string,
  opts: { test?: boolean; force?: boolean; paid?: boolean } = {},
): Promise<FulfilResult | null> {
  const order = await loadOrder(env, orderNo);
  if (!order) return null;
  if (opts.paid && !order.paidAt) order.paidAt = Date.now();
  if (order.ae.status === 'sukurtas' || (order.ae.status !== 'laukia' && !opts.force)) {
    await save(env, order);
    return { status: order.ae.status, orderIds: order.ae.orderIds, note: order.ae.note };
  }

  const finish = async (r: FulfilResult) => {
    order.ae = { ...r, at: Date.now(), autoPay: env.ALIEXPRESS_AUTO_PAY === '1' };
    await save(env, order);
    await notifyOwner(env, catalog, order, Boolean(opts.test)).catch((e) => console.error('AliExpress laiško klaida', e));
    return r;
  };

  if (opts.test) return finish({ status: 'praleistas', note: 'Bandomasis mokėjimas – AliExpress neužsakyta.' });
  if (!aeConfigured(env)) return finish({ status: 'klaida', note: 'AliExpress neprijungtas (trūksta ALIEXPRESS_APP_SECRET arba PARDUOTUVE_KV).' });
  const session = await accessToken(env);
  if (!session) return finish({ status: 'klaida', note: 'AliExpress prisijungimas baigėsi – /admin/aliexpress spauskite „Prijungti AliExpress“.' });

  try {
    const suppliers = await loadSuppliers(request, env);
    const items: AeOrderItem[] = [];
    const problems: string[] = [];
    for (const line of order.lines) {
      const sup = suppliers.find((s) => s.id === line.id);
      const productId = productIdFromUrl(sup?.source);
      if (!sup || !productId) continue; // ne AliExpress prekė – siunčiate patys
      const label = line.variant ? `${line.title} (${line.variant})` : line.title;
      let sku = line.variant ? sup.variants.find((v) => v.name === line.variant)?.sourceSku : sup.sourceSku;
      const p = await getProduct(env, session, productId);
      let chosen = sku ? p.skus.find((x) => x.attr === sku) : undefined;
      if (sku == null || sku === '') {
        // Kodas neįrašytas – tinka tik jei AliExpress prekė turi vieną variantą
        if (p.skus.length === 1) {
          sku = '';
          chosen = p.skus[0];
        } else {
          problems.push(`„${label}“: AliExpress prekė turi ${p.skus.length} variantus – prekės nustatymuose įrašykite „AliExpress varianto kodą“.`);
          continue;
        }
      }
      // Pigiausias siuntimas – tas pats, nuo kurio skaičiuota jūsų kaina
      const ship = chosen?.skuId ? await shippingOptions(env, session, productId, chosen.skuId, line.qty).catch(() => []) : [];
      items.push({ productId, sku, qty: line.qty, memo: `Order ${order.orderNo}`, shipping: ship[0]?.code });
    }
    if (problems.length) return finish({ status: 'klaida', note: problems.join('\n') });
    if (!items.length) return finish({ status: 'praleistas', note: 'Užsakyme nėra AliExpress prekių.' });

    const c = order.customer;
    const r = await placeOrder(env, session, {
      outOrderId: order.orderNo,
      autoPay: env.ALIEXPRESS_AUTO_PAY === '1',
      items,
      address: { fullName: `${c.firstName} ${c.lastName}`, phone: c.phone, address: c.address, city: c.city, postCode: c.postCode, region: c.region },
    });
    if (r.ok) return finish({ status: 'sukurtas', orderIds: r.orderIds, note: r.error });
    return finish({ status: 'klaida', note: r.error ?? 'AliExpress užsakymo nesukūrė.' });
  } catch (e) {
    return finish({ status: 'klaida', note: (e as Error).message || 'AliExpress klaida' });
  }
}

/**
 * Iš mokėjimo pranešimo (Stripe / Paysera): užsakyti AliExpress po atsakymo mokėjimų sistemai.
 * Klaidos neperduodamos – mokėjimo pranešimas jau priimtas, apie nesėkmę pranešama laišku.
 */
export function afterPaid(
  env: Env,
  request: Request,
  catalog: Catalog,
  orderNo: string,
  test: boolean,
  waitUntil?: (p: Promise<unknown>) => void,
): void {
  if (!env.PARDUOTUVE_KV) return;
  const job = fulfilDropship(env, request, catalog, orderNo, { test, paid: true }).catch((e) => console.error('AliExpress užsakymo klaida', e));
  if (waitUntil) waitUntil(job);
}

const ownerEmail = (env: Env, catalog: Catalog) => env.ORDER_EMAIL_TO || catalog.shop.email;

/** Laiškas parduotuvės savininkui (pvz. kainų patikros ataskaita) */
export async function mailOwner(env: Env, catalog: Catalog, subject: string, text: string): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.ORDER_EMAIL_FROM) return false;
  await sendMail(env, { to: ownerEmail(env, catalog), subject: subject.slice(0, 150), text: text.slice(0, 20000) });
  return true;
}

async function notifyOwner(env: Env, catalog: Catalog, o: StoredOrder, test: boolean) {
  if (!env.RESEND_API_KEY || !env.ORDER_EMAIL_FROM) return;
  const c = o.customer;
  const addr = [c.address, c.postCode, c.city, countyName(c.region)].filter(Boolean).join(', ');
  const lines = o.lines.map((l) => `• ${l.title}${l.variant ? ` (${l.variant})` : ''} × ${l.qty}`).join('\n');
  const admin = `${catalog.shop.url.replace(/\/$/, '')}/admin/aliexpress`;
  let subject: string;
  let body: string;
  if (o.ae.status === 'sukurtas') {
    const paidNote = o.ae.autoPay
      ? o.ae.note
        ? `Automatiškai apmokėti NEPAVYKO (${o.ae.note}) – apmokėkite AliExpress: https://www.aliexpress.com/p/order/index.html`
        : 'Apmokėta automatiškai (Auto-pay).'
      : 'APMOKĖKITE AliExpress: https://www.aliexpress.com/p/order/index.html (skiltis „Laukia apmokėjimo“).';
    subject = `AliExpress užsakymas sukurtas – ${o.orderNo}`;
    body = `Užsakymo ${o.orderNo} tiekėjo prekės užsakytos AliExpress.\nAliExpress užsakymo nr.: ${o.ae.orderIds?.join(', ')}\n\n${paidNote}\n\nPrekės:\n${lines}\n\nSiunčiama: ${c.firstName} ${c.lastName}, ${addr}, tel. ${c.phone}`;
  } else if (o.ae.status === 'praleistas') {
    if (!test) return;
    subject = `[BANDYMAS] AliExpress neužsakyta – ${o.orderNo}`;
    body = `Užsakymas ${o.orderNo} apmokėtas bandomuoju režimu, todėl AliExpress užsakymas nekurtas.`;
  } else {
    subject = `DĖMESIO: AliExpress užsakyti nepavyko – ${o.orderNo}`;
    body = `Užsakymo ${o.orderNo} tiekėjo prekių automatiškai užsakyti nepavyko:\n${o.ae.note}\n\nKą daryti: pataisykite priežastį ir ${admin} spauskite „Užsakyti AliExpress“ arba užsakykite AliExpress rankiniu būdu.\n\nPrekės:\n${lines}\n\nPirkėjas: ${c.firstName} ${c.lastName}, ${addr}, tel. ${c.phone}, ${c.email}`;
  }
  await sendMail(env, { to: ownerEmail(env, catalog), subject, text: body });
}

// ---------------------------------------------------------------- Priminimas atnaujinti prisijungimą

const DAY = 24 * 3600 * 1000;

/**
 * Kasdien (GitHub Actions → /api/aliexpress/priminimas): jei AliExpress prisijungimas greitai baigsis – laiškas savininkui.
 * Kiekvienas priminimas (likus 7 d., 1 d., pasibaigus) siunčiamas tik kartą. Kartu atnaujina prieigos raktą.
 */
export async function remindReconnect(env: Env, catalog: Catalog, now = Date.now()): Promise<{ daysLeft: number | null; sent: string | null }> {
  if (!aeConfigured(env)) return { daysLeft: null, sent: null };
  await accessToken(env, now).catch(() => null);
  const t = await loadToken(env);
  if (!t?.refreshExpires) return { daysLeft: null, sent: null };
  const left = t.refreshExpires - now;
  const daysLeft = Math.ceil(left / DAY);
  const stage = left <= 0 ? (left > -30 * DAY ? 'baigesi' : null) : left <= DAY ? 'd1' : left <= 7 * DAY ? 'd7' : null;
  if (!stage) return { daysLeft, sent: null };
  const flag = `ae:priminimas:${t.refreshExpires}:${stage}`;
  if (await env.PARDUOTUVE_KV!.get(flag)) return { daysLeft, sent: null };
  if (!env.RESEND_API_KEY || !env.ORDER_EMAIL_FROM) return { daysLeft, sent: null };

  const admin = `${catalog.shop.url.replace(/\/$/, '')}/admin/aliexpress`;
  const until = new Date(t.refreshExpires).toLocaleString('lt-LT', { timeZone: 'Europe/Vilnius', dateStyle: 'short', timeStyle: 'short' });
  const expired = stage === 'baigesi';
  await sendMail(env, {
    to: ownerEmail(env, catalog),
    subject: expired ? 'AliExpress prisijungimas baigėsi – užsakymai neužsakomi automatiškai' : `Atnaujinkite AliExpress prisijungimą (liko ${daysLeft} d.)`,
    text: `${
      expired
        ? `AliExpress prisijungimas baigėsi (${until}). Kol neatnaujinsite, apmokėti užsakymai AliExpress automatiškai NEUŽSAKOMI.`
        : `AliExpress prisijungimas baigsis ${until}. Po to apmokėti užsakymai nebebus užsakomi AliExpress automatiškai.`
    }

Kaip atnaujinti (apie 10 sekundžių):
1. Atidarykite ${admin}
2. Spauskite „Prijungti iš naujo“.
3. AliExpress puslapyje spauskite „Authorize“.

Prisijungimas vėl galios 60 dienų. Šį laišką siunčia jūsų svetainė automatiškai.`,
  });
  await env.PARDUOTUVE_KV!.put(flag, '1', { expirationTtl: 90 * 24 * 3600 });
  return { daysLeft, sent: stage };
}
