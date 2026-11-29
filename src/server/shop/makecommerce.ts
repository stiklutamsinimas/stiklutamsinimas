/**
 * MakeCommerce (Maksekeskus) – Lietuvos banko nuorodos: https://developer.makecommerce.net/
 * 1) POST /v1/transactions (Basic Auth: Shop ID + Secret key) → atsakyme yra banklinks[].url; pirkėjas nukreipiamas url + sandorio ID.
 * 2) Pranešimas (notification_url): parametrai json + mac, mac = UPPERCASE(HEX(SHA-512(json + Secret key))).
 *    Apmokėjimas patvirtinamas dar kartą per GET /v1/transactions/{id} – pranešimo turiniu nepasitikime.
 */
import type { Env } from './env.ts';
import type { Customer } from '../../lib/shop-core.ts';

const apiBase = (env: Env) => (env.MAKECOMMERCE_TEST === '1' ? 'https://api.test.maksekeskus.ee' : 'https://api.maksekeskus.ee');
const authHeader = (env: Env) => `Basic ${btoa(`${env.MAKECOMMERCE_SHOP_ID}:${env.MAKECOMMERCE_SECRET_KEY}`)}`;

export interface MkBank {
  name: string;
  label: string;
}

interface RawBanklink {
  name?: string;
  url?: string;
  country?: string;
  countries?: string[];
  display_name?: string;
  channel?: string;
}

const isLt = (b: RawBanklink) => [b.country, ...(b.countries ?? [])].some((c) => c?.toLowerCase() === 'lt');

async function mk(env: Env, path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${apiBase(env)}${path}`, {
    ...init,
    headers: { Authorization: authHeader(env), 'Content-Type': 'application/json', Accept: 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`MakeCommerce ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/** Lietuvos bankų sąrašas pirkėjo pasirinkimui (tuščias, jei nepavyko gauti) */
export async function makecommerceBanks(env: Env): Promise<MkBank[]> {
  try {
    const cfg = await mk(env, '/v1/shop/configuration');
    const list: RawBanklink[] = cfg?.payment_methods?.banklinks ?? cfg?.banklinks ?? [];
    return list.filter((b) => b.name && isLt(b)).map((b) => ({ name: b.name!, label: b.display_name || b.channel || b.name! }));
  } catch (e) {
    console.error('MakeCommerce bankų sąrašas', e);
    return [];
  }
}

/** Sukuria sandorį ir grąžina pasirinkto banko apmokėjimo nuorodą */
export async function makecommercePaymentUrl(
  env: Env,
  o: { orderNo: string; total: number; customer: Customer; origin: string; ip: string; bank: string },
): Promise<string> {
  const q = encodeURIComponent(o.orderNo);
  const tx = await mk(env, '/v1/transactions', {
    method: 'POST',
    body: JSON.stringify({
      transaction: {
        amount: Number((o.total / 100).toFixed(2)),
        currency: 'EUR',
        reference: o.orderNo,
        transaction_url: {
          return_url: { url: `${o.origin}/parduotuve/aciu?nr=${q}&b=apmoketa`, method: 'GET' },
          cancel_url: { url: `${o.origin}/parduotuve/krepselis?atsaukta=1`, method: 'GET' },
          notification_url: { url: `${o.origin}/api/mokejimas/makecommerce`, method: 'POST' },
        },
      },
      customer: { email: o.customer.email, ip: o.ip || '127.0.0.1', country: 'LT', locale: 'lt' },
      app_info: { name: 'stiklutamsinimas.eu', version: '1.0', platform: 'Astro/Cloudflare' },
    }),
  });
  const link: RawBanklink | undefined = (tx?.payment_methods?.banklinks ?? []).find((b: RawBanklink) => b.name === o.bank && isLt(b));
  if (!link?.url || !tx?.id) throw new Error('MakeCommerce: pasirinktas bankas nerastas');
  return `${link.url}${tx.id}`;
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();

/** Iš užklausos kūno ištraukia json + mac (form-urlencoded arba JSON kūnas su laukais json ir mac) */
export function parseMakecommerceBody(raw: string): { json: string; mac: string } {
  const text = raw.trim();
  if (text.startsWith('{')) {
    try {
      const o = JSON.parse(text);
      if (typeof o?.json === 'string' && typeof o?.mac === 'string') return { json: o.json, mac: o.mac };
    } catch {
      /* krentame į form-urlencoded */
    }
    return { json: '', mac: '' };
  }
  const p = new URLSearchParams(text);
  return { json: p.get('json') ?? '', mac: p.get('mac') ?? '' };
}

/** Patikrina pranešimo parašą ir grąžina sandorio ID arba null */
export async function verifyMakecommerceNotification(env: Env, json: string, mac: string): Promise<string | null> {
  if (!json || !mac) return null;
  const digest = hex(await crypto.subtle.digest('SHA-512', new TextEncoder().encode(json + env.MAKECOMMERCE_SECRET_KEY)));
  if (digest !== mac.trim().toUpperCase()) return null;
  try {
    const p = JSON.parse(json);
    // dokumentacijoje „transaction“ – sandorio ID (tekstas); SDK pavyzdyje – objektas su id
    const t = p?.transaction;
    const id = typeof t === 'string' ? t : t?.id ?? p?.id;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

export interface MkPaid {
  orderNo: string;
  /** centais */
  amount: number;
  email: string;
  test: boolean;
}

/** Sandorio būsena iš API: grąžina duomenis tik jei apmokėta (COMPLETED) */
export async function makecommerceCompleted(env: Env, id: string): Promise<MkPaid | null> {
  const tx = await mk(env, `/v1/transactions/${encodeURIComponent(id)}`);
  if (tx?.status !== 'COMPLETED') return null;
  return {
    orderNo: String(tx.reference ?? ''),
    amount: Math.round(Number(tx.amount) * 100),
    email: tx.customer?.email ?? '',
    test: env.MAKECOMMERCE_TEST === '1',
  };
}
