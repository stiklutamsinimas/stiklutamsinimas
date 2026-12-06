/**
 * POST /api/importas/issaugoti {product, skipBuild} – įrašo importuotą prekę į svetainę:
 * atsisiunčia nuotraukas, sukuria src/content/produktai/<pavadinimas>.md ir viską įrašo vienu GitHub commit'u.
 * skipBuild: true – svetainė dar neatnaujinama (kai keliama daug prekių, atnaujinama tik po paskutinės).
 */
import { json, type Ctx } from '../../../src/server/shop/env.ts';
import { bearer, checkPush, commitFiles, emptyCommit, fileExists, type NewFile } from '../../../src/server/shop/github.ts';
import { downloadImage, normalizeProduct, productMarkdown, productSlug, type ImportProduct } from '../../../src/server/shop/import.ts';
import { accessToken, productCosts, productIdFromUrl } from '../../../src/server/shop/aliexpress.ts';
import { markupOf, salePrice } from '../../../src/lib/pricing.ts';
import type { Env } from '../../../src/server/shop/env.ts';

/**
 * AliExpress prekė: kaina iškart nuo savikainos (prekė + siuntimas + muitas) × antkainis.
 * Keli variantai be kodo – pagal brangiausią (kad nebūtų nuostolinga). Nepavykus – paliekama naršyklės kaina
 * (ją per kelias minutes pataisys kainų patikra – .github/workflows/aliexpress-kainos.yml).
 */
async function aliexpressPrice(env: Env, p: ImportProduct): Promise<void> {
  const id = productIdFromUrl(p.source);
  if (!id) return;
  const session = await accessToken(env).catch(() => null);
  if (!session) return;
  try {
    const { skus } = await productCosts(env, session, id);
    const base = skus.filter((s) => s.landed).sort((a, b) => b.landed!.total - a.landed!.total)[0];
    if (!base?.landed) return;
    const l = base.landed;
    p.price = salePrice(l.total, markupOf({ markup: p.markup ?? undefined, markupFixed: p.markupFixed ?? undefined, priceRound: p.priceRound ?? undefined }));
    p.sourcePrice = l.item;
    p.sourceCurrency = 'EUR';
    p.sourceCost = l.total;
    p.sourceShipping = l.shipping;
    p.sourceDuty = l.duty;
    p.sourceFrom = l.from;
  } catch (e) {
    console.error('AliExpress savikainos klaida importuojant', e);
  }
}

export const onRequestPost = async ({ request, env }: Ctx) => {
  const token = bearer(request);
  const auth = await checkPush(token);
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

  let body: { product?: unknown; skipBuild?: boolean; rebuild?: boolean };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Neteisinga užklausa.' }, 400);
  }
  // Tik atnaujinti svetainę (kai paskutinė iš kelių prekių nepavyko, o ankstesnės įrašytos be atnaujinimo)
  if (body.rebuild === true) {
    try {
      await emptyCommit(token, 'Parduotuvė atnaujinta po prekių importo');
      return json({ ok: true });
    } catch {
      return json({ ok: false, error: 'Nepavyko atnaujinti svetainės.' }, 502);
    }
  }
  const norm = normalizeProduct(body.product);
  if (!norm.ok) return json({ ok: false, error: norm.error }, 400);
  const p = norm.product;
  await aliexpressPrice(env, p);

  // Unikalus adresas
  let slug = productSlug(p.title);
  if (await fileExists(token, `src/content/produktai/${slug}.md`)) {
    slug = `${slug}-${Array.from(crypto.getRandomValues(new Uint8Array(2)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  }

  // Nuotraukos (tik tikri paveikslėliai: JPG, PNG, WebP, AVIF)
  const downloaded = await Promise.all(p.images.map((u) => downloadImage(u)));
  const files: NewFile[] = [];
  const paths: string[] = [];
  downloaded.forEach((img) => {
    if (!img) return;
    const name = `${slug}-${paths.length + 1}.${img.ext}`;
    files.push({ path: `src/assets/produktai/${name}`, base64: img.base64 });
    paths.push(`../../assets/produktai/${name}`);
  });
  if (!paths.length) return json({ ok: false, error: 'Nepavyko atsisiųsti nė vienos nuotraukos. Pažymėkite kitas nuotraukas.' }, 400);

  files.push({ path: `src/content/produktai/${slug}.md`, text: productMarkdown(p, paths) });

  try {
    const message = `Importuota prekė: ${p.title}${body.skipBuild ? ' [CF-Pages-Skip]' : ''}`;
    const sha = await commitFiles(token, files, message);
    return json({
      ok: true,
      slug,
      url: `/parduotuve/${p.category}/${slug}`,
      images: paths.length,
      skippedImages: p.images.length - paths.length,
      price: p.price,
      cost: p.sourceCost ?? null,
      commit: sha,
    });
  } catch (e) {
    console.error('Importo klaida', e);
    return json({ ok: false, error: 'Nepavyko įrašyti į svetainę. Bandykite dar kartą.' }, 502);
  }
};
