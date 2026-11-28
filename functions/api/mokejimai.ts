/** GET /api/mokejimai – kurie el. mokėjimai įjungti (be jokių slaptų duomenų) */
import { emailEnabled, json, onlineMethods, type Ctx } from '../../src/server/shop/env.ts';
import { makecommerceBanks, type MkBank } from '../../src/server/shop/makecommerce.ts';

export const onRequestGet = async ({ env }: Ctx) => {
  let online = onlineMethods(env);
  let banks: MkBank[] = [];
  if (online.includes('makecommerce')) {
    banks = await makecommerceBanks(env);
    // Be bankų sąrašo MakeCommerce pasirinkti neįmanoma
    if (!banks.length) online = online.filter((m) => m !== 'makecommerce');
  }
  return json({ online, email: emailEnabled(env), banks });
};
