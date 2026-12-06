/**
 * POST /api/aliexpress/prijungti – AliExpress paskyros prijungimas (1 žingsnis).
 * Tik prisijungusiam administratoriui (GitHub raktas). Grąžina AliExpress prisijungimo nuorodą ir nustato apsauginį slapuką.
 */
import { json, type Ctx } from '../../../src/server/shop/env.ts';
import { aeConfigured, authorizeUrl } from '../../../src/server/shop/aliexpress.ts';
import { newConnectState, requireAdmin } from '../../../src/server/shop/admin.ts';

export const onRequestPost = async ({ request, env }: Ctx) => {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  if (!aeConfigured(env)) {
    return json({ ok: false, error: 'Pirmiausia Cloudflare įrašykite ALIEXPRESS_APP_SECRET ir prijunkite KV saugyklą PARDUOTUVE_KV (žr. instrukciją).' }, 400);
  }
  const { nonce, cookie } = await newConnectState(env);
  const redirect = `${new URL(request.url).origin}/api/aliexpress/callback`;
  return new Response(JSON.stringify({ ok: true, url: authorizeUrl(env, redirect, nonce) }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': cookie },
  });
};
