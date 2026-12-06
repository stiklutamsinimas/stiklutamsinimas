/**
 * GET /api/aliexpress/priminimas – kasdien kviečia GitHub Actions (.github/workflows/aliexpress-priminimas.yml).
 * Jei AliExpress prisijungimas greitai baigsis – laiškas savininkui (kiekvienas priminimas tik kartą). Nieko slapto negrąžina.
 */
import { json, loadCatalog, type Ctx } from '../../../src/server/shop/env.ts';
import { remindReconnect } from '../../../src/server/shop/dropship.ts';

export const onRequestGet = async ({ request, env }: Ctx) => {
  try {
    const r = await remindReconnect(env, await loadCatalog(request, env));
    return json({ ok: true, ...r });
  } catch (e) {
    console.error('AliExpress priminimo klaida', e);
    return json({ ok: false, error: 'Priminimo patikra nepavyko.' }, 500);
  }
};
