/**
 * POST /api/aliexpress/preke {url} – AliExpress prekės variantai (spalva, dydis…) ir jų kodai (sku_attr).
 * Kodą įrašote prekės nustatymuose („AliExpress varianto kodas“), kad automatinis užsakymas žinotų, kurį variantą pirkti.
 */
import { json, type Ctx } from '../../../src/server/shop/env.ts';
import { accessToken, aeCall, getProduct, productIdFromUrl } from '../../../src/server/shop/aliexpress.ts';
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
    // Laikinai: neapdorotas AliExpress atsakymas (tik administratoriui) – kainos, PVM ir siuntimo laukams patikrinti
    if ((body as { debug?: boolean }).debug) {
      const raw = await aeCall(env, 'aliexpress.ds.product.get', session, { product_id: id, ship_to_country: 'LT', target_currency: 'EUR', target_language: 'en' });
      const result = (raw.aliexpress_ds_product_get_response as Record<string, unknown> | undefined)?.result as Record<string, unknown> | undefined;
      if (result) delete result.ae_multimedia_info_dto;
      const base = result?.ae_item_base_info_dto as Record<string, unknown> | undefined;
      if (base) delete base.detail;
      const skus = (result?.ae_item_sku_info_dtos as Record<string, unknown[]> | undefined)?.ae_item_sku_info_d_t_o as Record<string, unknown>[] | undefined;
      const skuId = String(skus?.[0]?.sku_id ?? '');
      const freight = await aeCall(env, 'aliexpress.ds.freight.query', session, {
        queryDeliveryReq: JSON.stringify({ quantity: 1, shipToCountry: 'LT', productId: id, selectedSkuId: skuId, language: 'en_US', currency: 'EUR', locale: 'en_US' }),
      }).catch((e) => ({ error: (e as Error).message }));
      return json({ ok: true, raw: result, freight });
    }
    return json({ ok: true, product: await getProduct(env, session, id) });
  } catch (e) {
    return json({ ok: false, error: `AliExpress: ${(e as Error).message}` }, 422);
  }
};
