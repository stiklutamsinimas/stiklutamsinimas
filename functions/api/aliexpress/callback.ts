/**
 * GET /api/aliexpress/callback – AliExpress paskyros prijungimas (2 žingsnis).
 * AliExpress grąžina kodą → gauname raktą ir įrašome į KV. Šis adresas įrašytas AliExpress programėlėje (Callback URL).
 */
import type { Ctx } from '../../../src/server/shop/env.ts';
import { aeConfigured, createToken } from '../../../src/server/shop/aliexpress.ts';
import { checkConnectState, clearStateCookie } from '../../../src/server/shop/admin.ts';

// <!--email_off--> – kad Cloudflare nepaslėptų el. pašto adreso (jo atkodavimo skriptą blokuoja šio puslapio CSP)

function page(ok: boolean, text: string) {
  const esc = text.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
  return new Response(
    `<!doctype html><html lang="lt"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>AliExpress prijungimas</title>
<body style="font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;line-height:1.6">
<h1 style="font-size:1.4rem">${ok ? '✅ AliExpress prijungtas' : '❌ AliExpress prijungti nepavyko'}</h1>
<!--email_off--><p>${esc}</p><!--/email_off-->
<p><a href="/admin/aliexpress">← Grįžti į AliExpress nustatymus</a></p></body></html>`,
    {
      status: ok ? 200 : 400,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        'Set-Cookie': clearStateCookie,
      },
    },
  );
}

export const onRequestGet = async ({ request, env }: Ctx) => {
  if (!aeConfigured(env)) return page(false, 'Svetainėje neįrašyti AliExpress nustatymai (ALIEXPRESS_APP_SECRET, PARDUOTUVE_KV).');
  const url = new URL(request.url);
  if (url.searchParams.get('error')) return page(false, `AliExpress: ${url.searchParams.get('error_description') ?? url.searchParams.get('error')}`);

  const nonce = await checkConnectState(env, request);
  const state = url.searchParams.get('state');
  // Apsauga: prijungti gali tik tas, kas pradėjo prijungimą /admin/aliexpress (slapukas), ir tik per 30 min.
  if (!nonce || (state && state !== nonce)) return page(false, 'Prijungimo laikas baigėsi arba jis pradėtas ne iš /admin/aliexpress. Bandykite dar kartą.');
  const code = url.searchParams.get('code');
  if (!code) return page(false, 'AliExpress negrąžino kodo. Bandykite dar kartą.');

  try {
    const t = await createToken(env, code);
    const until = t.refreshExpires ? new Date(t.refreshExpires).toLocaleDateString('lt-LT') : '';
    return page(true, `Paskyra ${t.account || ''} prijungta. Apmokėti užsakymai su AliExpress prekėmis bus užsakomi automatiškai.${until ? ` Prisijungimas galioja iki ${until}.` : ''}`);
  } catch (e) {
    console.error('AliExpress rakto klaida', e);
    return page(false, `AliExpress atsakė: ${(e as Error).message}`);
  }
};
