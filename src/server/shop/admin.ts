/** /admin/aliexpress serverio pagalbininkai: prisijungimo patikra (tas pats GitHub raktas kaip /admin) ir prijungimo slapukas */
import { bearer, checkPush } from './github.ts';
import { json, type Env } from './env.ts';
import { hmacHex } from './aliexpress.ts';

/** null – galima tęsti; kitaip – klaidos atsakymas */
export async function requireAdmin(request: Request): Promise<Response | null> {
  const auth = await checkPush(bearer(request));
  return auth.ok ? null : json({ ok: false, error: auth.error }, auth.status);
}

export const STATE_COOKIE = 'ae_connect';
const STATE_TTL = 30 * 60;

/** Pasirašyta „būsena“: įrodo, kad AliExpress prijungimą pradėjo prisijungęs administratorius (galioja 30 min.) */
export async function newConnectState(env: Env): Promise<{ nonce: string; cookie: string }> {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const ts = Math.floor(Date.now() / 1000);
  const sig = await hmacHex(env.ALIEXPRESS_APP_SECRET!, `ae-connect:${ts}.${nonce}`);
  return {
    nonce,
    cookie: `${STATE_COOKIE}=${ts}.${nonce}.${sig}; Path=/api/aliexpress/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=${STATE_TTL}`,
  };
}

/** Grąžina nonce, jei slapukas tikras ir nepasenęs */
export async function checkConnectState(env: Env, request: Request): Promise<string | null> {
  const raw = request.headers.get('Cookie')?.match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=(\\d+)\\.([a-f0-9]{32})\\.([a-f0-9]{64})`));
  if (!raw) return null;
  const [, ts, nonce, sig] = raw;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > STATE_TTL) return null;
  const expected = await hmacHex(env.ALIEXPRESS_APP_SECRET!, `ae-connect:${ts}.${nonce}`);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig!.charCodeAt(i);
  return diff === 0 ? nonce! : null;
}

export const clearStateCookie = `${STATE_COOKIE}=; Path=/api/aliexpress/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
