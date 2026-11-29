/** /api/mokejimas/makecommerce – MakeCommerce pranešimas apie mokėjimą (notification_url). Atsakymas – 2xx. */
import { loadCatalog, type Ctx } from '../../../src/server/shop/env.ts';
import { makecommerceCompleted, parseMakecommerceBody, verifyMakecommerceNotification } from '../../../src/server/shop/makecommerce.ts';
import { notifyPaid } from '../../../src/server/shop/notify.ts';

export const onRequest = async ({ request, env }: Ctx) => {
  if (!env.MAKECOMMERCE_SHOP_ID || !env.MAKECOMMERCE_SECRET_KEY) return new Response('Not configured', { status: 404 });
  const raw = request.method === 'POST' ? await request.text() : new URL(request.url).searchParams.toString();
  const { json, mac } = parseMakecommerceBody(raw);
  const id = await verifyMakecommerceNotification(env, json, mac);
  if (!id) {
    console.error('MakeCommerce pranešimas atmestas (parašas arba formatas), kūno ilgis:', raw.length);
    return new Response('Bad signature', { status: 400 });
  }

  try {
    const paid = await makecommerceCompleted(env, id);
    if (paid?.orderNo) {
      const catalog = await loadCatalog(request, env);
      await notifyPaid(env, catalog, { ...paid, provider: 'MakeCommerce' });
    }
  } catch (e) {
    console.error('MakeCommerce pranešimo klaida', e);
    return new Response('Retry', { status: 500 });
  }
  return new Response('OK', { headers: { 'Content-Type': 'text/plain' } });
};
