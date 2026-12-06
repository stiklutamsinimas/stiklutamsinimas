/** POST /api/aliexpress/busena – AliExpress ryšio būsena ir naujausi tiekėjo užsakymai (/admin/aliexpress) */
import { json, type Ctx } from '../../../src/server/shop/env.ts';
import { accessToken, aeConfigured, appKey, loadToken } from '../../../src/server/shop/aliexpress.ts';
import { listOrders } from '../../../src/server/shop/dropship.ts';
import { requireAdmin } from '../../../src/server/shop/admin.ts';

export const onRequestPost = async ({ request, env }: Ctx) => {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  // Kartu atnaujina raktą, jei jis greitai baigsis
  const session = aeConfigured(env) ? await accessToken(env) : null;
  const t = await loadToken(env);
  return json({
    ok: true,
    appKey: appKey(env),
    secret: Boolean(env.ALIEXPRESS_APP_SECRET?.trim()),
    kv: Boolean(env.PARDUOTUVE_KV),
    email: Boolean(env.RESEND_API_KEY && env.ORDER_EMAIL_FROM),
    autoPay: env.ALIEXPRESS_AUTO_PAY === '1',
    connected: Boolean(session),
    account: t?.account ?? '',
    accessExpires: t?.accessExpires ?? 0,
    refreshExpires: t?.refreshExpires ?? 0,
    orders: await listOrders(env),
  });
};
