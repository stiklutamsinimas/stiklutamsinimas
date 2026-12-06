/**
 * AliExpress Dropshipping API (AliExpress Open Platform, programėlė „Stiklu Tamsinimas Shop“, App Key 564076).
 * Dokumentacija: https://openservice.aliexpress.com/doc/doc.htm?nodeId=27493&docId=118729
 *
 * - Sisteminiai kvietimai (/auth/token/create, /auth/token/refresh) → https://api-sg.aliexpress.com/rest/<kelias>
 * - Verslo kvietimai (aliexpress.ds.*) → https://api-sg.aliexpress.com/sync, parametras `method`
 * - Parašas: HMAC-SHA256(App Secret, [kelias] + surikiuoti „raktasreikšmė“), šešioliktainis didžiosiomis raidėmis.
 *
 * Prisijungimo raktai (access / refresh token) saugomi Cloudflare KV (PARDUOTUVE_KV) ir atnaujinami automatiškai.
 * App Secret – tik Cloudflare kintamajame ALIEXPRESS_APP_SECRET (Secret), niekada naršyklėje ar GitHub.
 */
import type { Env, KVNamespace } from './env.ts';
import { landedCost, type Landed } from '../../lib/pricing.ts';

const GATEWAY = 'https://api-sg.aliexpress.com';
/** Programėlės numeris (nėra slaptas). Galima pakeisti Cloudflare kintamuoju ALIEXPRESS_APP_KEY */
export const DEFAULT_APP_KEY = '564076';
const TOKEN_KEY = 'ae:token';
/** Kiek anksčiau atnaujinti raktą (AliExpress rekomenduoja 30 min.) */
const REFRESH_BEFORE = 30 * 60 * 1000;

export const appKey = (env: Env) => env.ALIEXPRESS_APP_KEY?.trim() || DEFAULT_APP_KEY;
/** Ar įrašyti visi nustatymai: App Secret ir KV saugykla */
export const aeConfigured = (env: Env): env is Env & { ALIEXPRESS_APP_SECRET: string; PARDUOTUVE_KV: KVNamespace } =>
  Boolean(env.ALIEXPRESS_APP_SECRET?.trim() && env.PARDUOTUVE_KV);

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}

/**
 * AliExpress parašas. Tušti parametrai ir „sign“ nepasirašomi (kaip oficialiame SDK).
 * apiPath – tik sisteminiams kvietimams (pvz. „/auth/token/create“); verslo kvietimams `method` yra tarp parametrų.
 */
export async function aeSign(secret: string, params: Record<string, string>, apiPath = ''): Promise<string> {
  const base =
    apiPath +
    Object.keys(params)
      .filter((k) => k !== 'sign' && params[k] !== undefined && params[k] !== '')
      .sort()
      .map((k) => k + params[k])
      .join('');
  return (await hmacHex(secret, base)).toUpperCase();
}

type Json = Record<string, unknown>;

async function post(url: string, params: Record<string, string>): Promise<Json> {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${url}?${qs}`, { method: 'POST', headers: { Accept: 'application/json' } });
  const text = await res.text();
  let data: Json;
  try {
    data = JSON.parse(text) as Json;
  } catch {
    throw new Error(`AliExpress atsakė ne JSON (HTTP ${res.status})`);
  }
  return data;
}

function baseParams(env: Env): Record<string, string> {
  return { app_key: appKey(env), timestamp: String(Date.now()), sign_method: 'sha256' };
}

/** Sisteminis kvietimas, pvz. /auth/token/create */
export async function aeSystem(env: Env, path: string, params: Record<string, string>): Promise<Json> {
  const p: Record<string, string> = { ...baseParams(env), ...params };
  p.sign = await aeSign(env.ALIEXPRESS_APP_SECRET!, p, path);
  return post(`${GATEWAY}/rest${path}`, p);
}

/** Verslo kvietimas, pvz. aliexpress.ds.order.create. session – pirkėjo (jūsų AliExpress paskyros) raktas */
export async function aeCall(env: Env, method: string, session: string, params: Record<string, string>): Promise<Json> {
  const p: Record<string, string> = { ...baseParams(env), method, session, ...params };
  p.sign = await aeSign(env.ALIEXPRESS_APP_SECRET!, p);
  const data = await post(`${GATEWAY}/sync`, p);
  const err = data.error_response as { code?: string; msg?: string; sub_msg?: string } | undefined;
  if (err) throw new AeError(err.sub_msg || err.msg || err.code || 'nežinoma klaida', err.code);
  return data;
}

export class AeError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------- Prisijungimas (OAuth)

export interface AeToken {
  access_token: string;
  refresh_token: string;
  /** Kada baigiasi (ms nuo 1970) */
  accessExpires: number;
  refreshExpires: number;
  /** AliExpress paskyra (el. paštas arba slapyvardis) */
  account: string;
  savedAt: number;
}

/** Nuoroda, kurią atidarius prisijungiama prie AliExpress ir leidžiama svetainei kurti užsakymus */
export function authorizeUrl(env: Env, redirectUri: string, state: string): string {
  const u = new URL(`${GATEWAY}/oauth/authorize`);
  u.search = new URLSearchParams({ response_type: 'code', force_auth: 'true', redirect_uri: redirectUri, client_id: appKey(env), state }).toString();
  return u.href;
}

function parseToken(data: Json, now = Date.now()): AeToken {
  const s = (k: string) => (data[k] === undefined || data[k] === null ? '' : String(data[k]));
  if (!s('access_token')) {
    throw new AeError(s('message') || s('msg') || s('code') || 'AliExpress nepateikė rakto', s('code') || undefined);
  }
  const abs = (absKey: string, relKey: string) => {
    const a = Number(data[absKey]);
    if (a > now) return a;
    const r = Number(data[relKey]);
    return r > 0 ? now + r * 1000 : 0;
  };
  return {
    access_token: s('access_token'),
    refresh_token: s('refresh_token'),
    accessExpires: abs('expire_time', 'expires_in'),
    refreshExpires: Number(data.refresh_expires_in) > 0 || Number(data.refresh_token_valid_time) > now ? abs('refresh_token_valid_time', 'refresh_expires_in') : 0,
    account: s('account') || s('user_nick') || s('havana_id') || s('user_id'),
    savedAt: now,
  };
}

/** Kodas iš /api/aliexpress/callback → raktas (įrašomas į KV) */
export async function createToken(env: Env, code: string): Promise<AeToken> {
  const t = parseToken(await aeSystem(env, '/auth/token/create', { code }));
  await saveToken(env, t);
  return t;
}

export async function loadToken(env: Env): Promise<AeToken | null> {
  if (!env.PARDUOTUVE_KV) return null;
  return (await env.PARDUOTUVE_KV.get(TOKEN_KEY, 'json')) as AeToken | null;
}

async function saveToken(env: Env, t: AeToken) {
  await env.PARDUOTUVE_KV!.put(TOKEN_KEY, JSON.stringify(t));
}

export async function forgetToken(env: Env) {
  await env.PARDUOTUVE_KV?.delete(TOKEN_KEY);
}

/**
 * Galiojantis raktas užsakymams. Jei baigiasi – atnaujinamas (refresh). null – reikia prisijungti iš naujo.
 */
export async function accessToken(env: Env, now = Date.now()): Promise<string | null> {
  if (!aeConfigured(env)) return null;
  const t = await loadToken(env);
  if (!t) return null;
  if (t.accessExpires - now > REFRESH_BEFORE) return t.access_token;
  if (!t.refresh_token || t.refreshExpires <= now) return t.accessExpires > now ? t.access_token : null;
  try {
    const fresh = parseToken(await aeSystem(env, '/auth/token/refresh', { refresh_token: t.refresh_token }), now);
    // Atnaujinus refresh rakto galiojimas nepratęsiamas – jei AliExpress jo negrąžina, paliekame seną
    if (!fresh.refreshExpires) fresh.refreshExpires = t.refreshExpires;
    if (!fresh.refresh_token) fresh.refresh_token = t.refresh_token;
    if (!fresh.account) fresh.account = t.account;
    await saveToken(env, fresh);
    return fresh.access_token;
  } catch (e) {
    console.error('AliExpress rakto atnaujinimo klaida', e);
    return t.accessExpires > now ? t.access_token : null;
  }
}

// ---------------------------------------------------------------- Prekės

/** Prekės numeris iš AliExpress nuorodos (…/item/1005004638293060.html) */
export function productIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)aliexpress\.[a-z]{2,3}$/.test(u.hostname)) return null;
  const m = u.pathname.match(/\/(?:item|i)\/(?:[^/]*\/)?(\d{6,20})\.html/) ?? u.search.match(/[?&](?:productId|product_id|itemId|item_id)=(\d{6,20})/);
  return m?.[1] ?? null;
}

export interface AeSku {
  /** sku_attr užsakymui, pvz. „14:193#Black;5:100014064“ („“ – jei prekė turi vieną variantą) */
  attr: string;
  /** Skaitinis SKU numeris (siuntimo kainai) */
  skuId: string;
  label: string;
  price: string;
  currency: string;
  /** Ar kainoje jau yra PVM (AliExpress price_include_tax) */
  includesTax: boolean;
  /** Variantas „Ships From“ (pvz. „Spain“), jei toks yra */
  shipsFrom: string | null;
  stock: number | null;
}
export interface AeProduct {
  id: string;
  title: string;
  skus: AeSku[];
}

/** AliExpress JSON kartais įdeda masyvą į objektą ({ x: { x_d_t_o: [...] } }) – ištraukiame */
function list(v: unknown): Json[] {
  if (Array.isArray(v)) return v as Json[];
  if (v && typeof v === 'object') {
    const inner = Object.values(v as Json).find(Array.isArray);
    if (inner) return inner as Json[];
  }
  return [];
}

export async function getProduct(env: Env, session: string, productId: string): Promise<AeProduct> {
  const data = await aeCall(env, 'aliexpress.ds.product.get', session, {
    product_id: productId,
    ship_to_country: 'LT',
    target_currency: 'EUR',
    target_language: 'en',
  });
  const r = (data.aliexpress_ds_product_get_response as Json | undefined)?.result as Json | undefined;
  if (!r) {
    const resp = data.aliexpress_ds_product_get_response as Json | undefined;
    throw new AeError(String(resp?.rsp_msg ?? 'Prekė nerasta arba nepasiekiama'));
  }
  const base = (r.ae_item_base_info_dto ?? {}) as Json;
  const skus = list(r.ae_item_sku_info_dtos).map((s): AeSku => {
    const props = list(s.ae_sku_property_dtos ?? s.aeop_s_k_u_propertys);
    const stock = Number(s.sku_available_stock ?? s.s_k_u_available_stock ?? s.ipm_sku_stock);
    const ship = props.find((p) => /ship/i.test(String(p.sku_property_name ?? '')));
    return {
      attr: String(s.sku_attr ?? s.id ?? ''),
      skuId: String(s.sku_id ?? ''),
      label: props.map((p) => `${p.sku_property_name}: ${p.property_value_definition_name || p.sku_property_value}`).join(', ') || 'Vienas variantas',
      price: String(s.offer_sale_price || s.sku_price || ''),
      currency: String(s.currency_code ?? 'EUR'),
      includesTax: s.price_include_tax === true || s.price_include_tax === 'true',
      shipsFrom: ship ? String(ship.property_value_definition_name || ship.sku_property_value || '') : null,
      stock: Number.isFinite(stock) ? stock : null,
    };
  });
  return { id: productId, title: String(base.subject ?? ''), skus };
}

// ---------------------------------------------------------------- Siuntimas ir savikaina

export interface AeShipping {
  /** logistics_service_name užsakymui, pvz. CAINIAO_STANDARD */
  code: string;
  company: string;
  fee: number;
  minDays: number | null;
  maxDays: number | null;
  /** Iš kur siunčiama (šalies kodas, pvz. CN, ES) */
  from: string | null;
}

/** aliexpress.ds.freight.query – siuntimo būdai į Lietuvą (pigiausias pirmas) */
export async function shippingOptions(env: Env, session: string, productId: string, skuId: string, qty = 1): Promise<AeShipping[]> {
  const data = await aeCall(env, 'aliexpress.ds.freight.query', session, {
    queryDeliveryReq: JSON.stringify({ quantity: qty, shipToCountry: 'LT', productId, selectedSkuId: skuId, language: 'en_US', currency: 'EUR', locale: 'en_US' }),
  });
  const r = (data.aliexpress_ds_freight_query_response as Json | undefined)?.result as Json | undefined;
  if (!r || r.success === false) throw new AeError(String(r?.msg ?? 'Siuntimas į Lietuvą negalimas'));
  const num = (v: unknown) => (v === undefined || v === null || v === '' ? null : Number(String(v).replace(',', '.')));
  return list(r.delivery_options)
    .map((o) => ({
      code: String(o.code ?? ''),
      company: String(o.company ?? ''),
      fee: o.free_shipping === true || o.free_shipping === 'true' ? 0 : (num(o.shipping_fee_cent) ?? 0),
      minDays: num(o.min_delivery_days),
      maxDays: num(o.max_delivery_days),
      from: o.ship_from_country ? String(o.ship_from_country).toUpperCase() : null,
    }))
    .filter((o) => o.code)
    .sort((a, b) => a.fee - b.fee || (a.maxDays ?? 99) - (b.maxDays ?? 99));
}

export interface AeSkuCost extends AeSku {
  landed: Landed | null;
  shipping: AeShipping | null;
  /** Kodėl savikainos nepavyko apskaičiuoti */
  costError?: string;
}

/**
 * Kiekvieno varianto savikaina Lietuvoje: prekė (su PVM) + pigiausias siuntimas + muitas (jei ne iš ES).
 * Siuntimo kaina klausiama kartą kiekvienai „siunčiama iš“ grupei (kad būtų mažiau užklausų).
 */
export async function productCosts(env: Env, session: string, productId: string): Promise<{ product: AeProduct; skus: AeSkuCost[] }> {
  const product = await getProduct(env, session, productId);
  const groups = new Map<string, Promise<AeShipping | null>>();
  const skus: AeSkuCost[] = [];
  for (const s of product.skus) {
    const key = s.shipsFrom ?? '';
    if (!groups.has(key)) {
      groups.set(
        key,
        shippingOptions(env, session, productId, s.skuId).then((o) => o[0] ?? null),
      );
    }
    let shipping: AeShipping | null = null;
    let costError: string | undefined;
    try {
      shipping = await groups.get(key)!;
      if (!shipping) costError = 'Siuntimas į Lietuvą negalimas';
    } catch (e) {
      costError = (e as Error).message;
    }
    const price = Number(s.price);
    skus.push({
      ...s,
      shipping,
      costError,
      landed: shipping && price > 0 ? landedCost({ price, includesTax: s.includesTax, shipping: shipping.fee, from: shipping.from }) : null,
    });
  }
  return { product, skus };
}

// ---------------------------------------------------------------- Užsakymai

/**
 * Lietuvos apskritys AliExpress adresų sąraše.
 * Jei AliExpress atmestų adresą („Please select a State/Province/County“), pataisykite pavadinimą čia.
 */
export const AE_PROVINCES: Record<string, string> = {
  alytaus: 'Alytus',
  kauno: 'Kaunas',
  klaipedos: 'Klaipeda County',
  marijampoles: 'Marijampole County',
  panevezio: 'Panevezys',
  siauliu: 'Siauliai',
  taurages: 'Taurage County',
  telsiu: 'Telsiai',
  utenos: 'Utena',
  vilniaus: 'Vilnius',
};

export interface AeAddress {
  fullName: string;
  phone: string;
  address: string;
  city: string;
  postCode: string;
  region: string;
}

/** Telefonas → { phone_country: '+370', mobile_no: '61234567' } */
export function splitPhone(raw: string): { phone_country: string; mobile_no: string } {
  const plus = raw.trim().startsWith('+');
  let d = raw.replace(/\D/g, '');
  if (plus && !d.startsWith('370')) return { phone_country: '+', mobile_no: d };
  if (d.startsWith('370')) d = d.slice(3);
  else if (d.startsWith('8') || d.startsWith('0')) d = d.slice(1);
  return { phone_country: '+370', mobile_no: d };
}

export function logisticsAddress(a: AeAddress) {
  const name = a.fullName.replace(/\s+/g, ' ').trim();
  return {
    address: a.address,
    city: a.city,
    province: AE_PROVINCES[a.region] ?? '',
    country: 'LT',
    zip: a.postCode.replace(/\D/g, ''),
    contact_person: name,
    full_name: name,
    ...splitPhone(a.phone),
    locale: 'en_US',
  };
}

export interface AeOrderItem {
  productId: string;
  sku: string;
  qty: number;
  memo?: string;
  /** Siuntimo būdas (pigiausias) – kad savikaina sutaptų su apskaičiuota */
  shipping?: string;
}

export interface AeOrderResult {
  ok: boolean;
  orderIds: string[];
  /** Klaidos kodas ir tekstas (arba, kai užsakymas sukurtas, – kodėl nepavyko apmokėti automatiškai) */
  error?: string;
}

/** aliexpress.ds.order.create. outOrderId – jūsų užsakymo nr. (AliExpress 24 val. neleidžia jo pakartoti) */
export async function placeOrder(
  env: Env,
  session: string,
  o: { outOrderId: string; address: AeAddress; items: AeOrderItem[]; autoPay: boolean },
): Promise<AeOrderResult> {
  const request = {
    out_order_id: o.outOrderId,
    logistics_address: logisticsAddress(o.address),
    product_items: o.items.map((i) => ({
      product_id: Number(i.productId),
      product_count: i.qty,
      sku_attr: i.sku,
      ...(i.shipping && { logistics_service_name: i.shipping }),
      ...(i.memo && { order_memo: i.memo.slice(0, 200) }),
    })),
  };
  const params: Record<string, string> = { param_place_order_request4_open_api_d_t_o: JSON.stringify(request) };
  if (o.autoPay) params.ds_extend_request = JSON.stringify({ payment: { pay_currency: 'USD', try_to_pay: 'true' } });

  const data = await aeCall(env, 'aliexpress.ds.order.create', session, params);
  const resp = (data.aliexpress_ds_order_create_response ?? data.aliexpress_trade_buy_placeorder_response) as Json | undefined;
  const result = (resp?.result ?? {}) as Json;
  // order_list: { number: [8190439416163295] } arba tiesiog masyvas
  const orderIds = (list(result.order_list) as unknown[]).map(String);
  const success = result.is_success === true || result.is_success === 'true';
  const error = [result.error_code, result.error_msg].filter(Boolean).join(': ') || undefined;
  return { ok: success && orderIds.length > 0, orderIds, error: error ?? (success ? undefined : 'AliExpress nepateikė užsakymo numerio') };
}
