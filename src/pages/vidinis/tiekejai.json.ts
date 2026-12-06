/**
 * VIDINIS tiekėjų sąrašas serveriui (functions): kur užsakyti prekę, kai ją nuperka klientas (AliExpress nuoroda ir variantų kodai).
 * Pirkėjams nepasiekiamas – adresą /vidinis/* perima functions/vidinis/[[path]].ts ir grąžina 404,
 * o serveris failą skaito tiesiai iš svetainės failų (env.ASSETS).
 */
import type { APIRoute } from 'astro';
import { getProducts } from '@/lib/shop';
import type { SupplierEntry } from '@/lib/shop-core';

export const GET: APIRoute = async () => {
  const list: SupplierEntry[] = (await getProducts())
    .filter((p) => p.data.source)
    .map((p) => ({
      id: p.id,
      source: p.data.source!,
      sourceSku: p.data.sourceSku ?? null,
      variants: p.data.variants.map((v) => ({ name: v.name, sourceSku: v.sourceSku ?? null })),
    }));
  return new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};
