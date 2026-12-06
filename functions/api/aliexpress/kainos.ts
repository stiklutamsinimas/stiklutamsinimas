/**
 * POST /api/aliexpress/kainos – kasdienė AliExpress kainų ir likučių patikra (scripts/aliexpress-kainos.mjs).
 * Kviesti gali tik šios saugyklos GitHub Actions darbas „aliexpress-kainos.yml“ (GitHub OIDC raktas – slaptažodžių nereikia).
 *   { action: 'lookup', ids: ['1005…', …] } → kiekvieno varianto savikaina Lietuvoje (prekė + siuntimas + muitas) ir likučiai
 *   { action: 'report', subject, text }     → laiškas savininkui
 */
import { json, loadCatalog, type Ctx } from '../../../src/server/shop/env.ts';
import { accessToken, productCosts } from '../../../src/server/shop/aliexpress.ts';
import { mailOwner } from '../../../src/server/shop/dropship.ts';
import { verifyGithubOidc } from '../../../src/server/shop/oidc.ts';

const AUDIENCE = 'stiklutamsinimas-kainos';
/** Kiek prekių per vieną užklausą (Cloudflare apribojimai) */
const MAX_IDS = 3;

export const onRequestPost = async ({ request, env }: Ctx) => {
  const token = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
  const denied = await verifyGithubOidc(token, { audience: AUDIENCE, workflow: 'aliexpress-kainos.yml' }).catch((e) => (e as Error).message);
  if (denied) return json({ ok: false, error: `Prieiga uždrausta: ${denied}` }, 403);

  const body = (await request.json().catch(() => ({}))) as { action?: string; ids?: unknown; subject?: string; text?: string };

  if (body.action === 'report') {
    const catalog = await loadCatalog(request, env);
    const sent = await mailOwner(env, catalog, String(body.subject ?? 'AliExpress kainų patikra'), String(body.text ?? ''));
    return json({ ok: true, sent });
  }

  if (body.action !== 'lookup' || !Array.isArray(body.ids)) return json({ ok: false, error: 'Netinkama užklausa' }, 400);
  const ids = body.ids.map(String).filter((id) => /^\d{6,20}$/.test(id));
  if (ids.length > MAX_IDS) return json({ ok: false, error: `Ne daugiau kaip ${MAX_IDS} prekės per kartą` }, 400);

  // Tuščias sąrašas – tik prieigos patikra (kasdien, net kai AliExpress prekių dar nėra)
  if (!ids.length) return json({ ok: true, results: {} });
  const session = await accessToken(env);
  if (!session) return json({ ok: false, error: 'AliExpress neprijungtas arba prisijungimas baigėsi' }, 409);

  const results: Record<string, unknown> = {};
  for (const id of ids) {
    try {
      const { skus } = await productCosts(env, session, id);
      results[id] = {
        ok: true,
        skus: skus.map((s) => ({
          attr: s.attr,
          price: Number(s.price) || 0,
          stock: s.stock,
          cost: s.landed?.total ?? null,
          item: s.landed?.item ?? null,
          shipping: s.landed?.shipping ?? null,
          duty: s.landed?.duty ?? null,
          from: s.landed?.from ?? null,
          days: s.shipping?.maxDays ? `${s.shipping.minDays ?? '?'}–${s.shipping.maxDays}` : null,
          error: s.costError,
        })),
      };
    } catch (e) {
      const error = (e as Error).message || 'klaida';
      results[id] = { ok: false, error, gone: /ITEM_ID_NOT_FOUND|unsaleable|not\s*exist|off.?shelf|not found/i.test(error) };
    }
  }
  return json({ ok: true, results });
};
