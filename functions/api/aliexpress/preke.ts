/**
 * POST /api/aliexpress/preke {url} – AliExpress prekės variantai (spalva, dydis…), jų kodai (sku_attr)
 * ir savikaina Lietuvoje (prekė + pigiausias siuntimas + muitas, iš kur siunčiama, per kiek dienų).
 * Kodą įrašote prekės nustatymuose („AliExpress varianto kodas“), kad automatinis užsakymas žinotų, kurį variantą pirkti.
 */
import { json, type Ctx } from '../../../src/server/shop/env.ts';
import { accessToken, productCosts, productIdFromUrl } from '../../../src/server/shop/aliexpress.ts';
import { requireAdmin } from '../../../src/server/shop/admin.ts';

export const onRequestPost = async ({ request, env }: Ctx) => {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as { url?: string };
  const id = productIdFromUrl(body.url) ?? (/^\d{6,20}$/.test(String(body.url ?? '').trim()) ? String(body.url).trim() : null);
  if (!id) return json({ ok: false, error: 'Įklijuokite AliExpress prekės nuorodą (…aliexpress.com/item/1005….html).' }, 400);
  const session = await accessToken(env);
  if (!session) return json({ ok: false, error: 'AliExpress neprijungtas – spauskite „Prijungti AliExpress“.' }, 400);
  try {
    const { product, skus } = await productCosts(env, session, id);
    return json({ ok: true, product: { ...product, skus } });
  } catch (e) {
    return json({ ok: false, error: `AliExpress: ${(e as Error).message}` }, 422);
  }
};
