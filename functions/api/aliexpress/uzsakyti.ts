/**
 * POST /api/aliexpress/uzsakyti {orderNo} – užsakyti tiekėjo prekes AliExpress rankiniu paspaudimu:
 * kai klientas sumokėjo pavedimu (gavote pinigus) arba po klaidos (pataisius priežastį).
 */
import { json, loadCatalog, type Ctx } from '../../../src/server/shop/env.ts';
import { fulfilDropship } from '../../../src/server/shop/dropship.ts';
import { requireAdmin } from '../../../src/server/shop/admin.ts';

export const onRequestPost = async ({ request, env }: Ctx) => {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as { orderNo?: string };
  const orderNo = String(body.orderNo ?? '').trim().toUpperCase();
  try {
    const catalog = await loadCatalog(request, env);
    const r = await fulfilDropship(env, request, catalog, orderNo, { force: true, paid: true });
    if (!r) return json({ ok: false, error: `Užsakymas ${orderNo} nerastas.` }, 404);
    return json({ ok: r.status === 'sukurtas', result: r, error: r.status === 'sukurtas' ? undefined : r.note });
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 502);
  }
};
