#!/usr/bin/env node
/**
 * ALIEXPRESS KAINŲ IR LIKUČIŲ PATIKRA (paleidžia .github/workflows/aliexpress-kainos.yml – kasdien ir pakeitus prekes).
 *
 * Kiekvienai prekei su AliExpress nuoroda (src/content/produktai/*.md, laukas `source`):
 *  - paklausia svetainės (/api/aliexpress/kainos) savikainos Lietuvoje: prekė (su PVM) + pigiausias siuntimas + muitas (ne iš ES);
 *  - kaina = savikaina × (1 + antkainis %) + priedas, apvalinant iki ,99 (src/lib/pricing.ts; laukai markup, markupFixed, priceRound);
 *  - variantams su „AliExpress varianto kodu“ – atskira kaina pagal jų savikainą;
 *  - jei AliExpress prekės/varianto nebėra – pažymima „neturime“ (inStock: false, sourceOut: true), kai vėl yra – grąžinama;
 *  - savikaina pasikeitė daugiau nei 2,5 karto – nekeičiama, tik pranešama (gali būti klaida).
 *
 * node --experimental-strip-types scripts/aliexpress-kainos.mjs                 – patikra, pakeisti failai, ataskaita į $REPORT_FILE
 * node --experimental-strip-types scripts/aliexpress-kainos.mjs --report FAILAS – išsiųsti ataskaitą laišku (po git push)
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(process.env.YAML_FROM ? `${process.env.YAML_FROM.replace(/\/?$/, '/')}` : import.meta.url);
const { parseDocument } = require('yaml');
const { salePrice, markupOf } = await import('../src/lib/pricing.ts');

const SITE = process.env.SITE_URL || 'https://stiklutamsinimas.eu';
const DIR = 'src/content/produktai';
const AUDIENCE = 'stiklutamsinimas-kainos';
const BATCH = 3;
const MAX_FACTOR = 2.5;
const today = new Date().toISOString().slice(0, 10);

const eur = (n) => `${n.toFixed(2).replace('.', ',')} €`;
const r2 = (n) => Math.round(n * 100) / 100;

export function aliexpressId(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    if (!/(^|\.)aliexpress\.[a-z]{2,3}$/.test(u.hostname)) return null;
    const m = u.pathname.match(/\/(?:item|i)\/(?:[^/]*\/)?(\d{6,20})\.html/) ?? u.search.match(/[?&](?:productId|product_id|itemId|item_id)=(\d{6,20})/);
    return m?.[1] ?? null;
  } catch {
    return null;
  }
}

async function oidcToken() {
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const tok = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !tok) throw new Error('Paleiskite per GitHub Actions (reikia „id-token: write“).');
  const r = await fetch(`${url}&audience=${AUDIENCE}`, { headers: { Authorization: `bearer ${tok}` } });
  if (!r.ok) throw new Error(`GitHub OIDC klaida ${r.status}`);
  return (await r.json()).value;
}

async function api(token, body) {
  const r = await fetch(`${SITE}/api/aliexpress/kainos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  if (!data.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

/** Frontmatter + tekstas */
function splitMd(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  return m ? { fm: m[1], body: m[2] } : null;
}

/**
 * Vienos prekės apdorojimas (keičia doc). info – /api/aliexpress/kainos atsakymas šiai prekei.
 * Grąžina true, jei kas nors pakeista.
 */
export function applyInfo(doc, info, report) {
  const d = doc.toJS();
  const title = d.title ?? '?';
  const m = markupOf(d);
  let changed = false;
  const set = (path, value) => {
    if (doc.getIn(path) === value) return;
    doc.setIn(path, value);
    changed = true;
  };
  const del = (path) => {
    if (doc.hasIn(path)) {
      doc.deleteIn(path);
      changed = true;
    }
  };
  /** Prieinamumas: pažymime „neturime“ tik patys ir tik patys grąžiname */
  const availability = (path, available, label) => {
    const inStock = doc.getIn([...path, 'inStock']) !== false;
    const ours = doc.getIn([...path, 'sourceOut']) === true;
    if (!available && inStock) {
      set([...path, 'inStock'], false);
      set([...path, 'sourceOut'], true);
      report.out.push(label);
    } else if (available && !inStock && ours) {
      set([...path, 'inStock'], true);
      del([...path, 'sourceOut']);
      report.back.push(label);
    }
  };
  /** Kaina pagal savikainą. path – prekė ([]) arba variantas (['variants', i]) */
  const reprice = (path, sku, label) => {
    const prevCost = doc.getIn([...path, 'sourceCost']);
    const cost = sku.cost;
    if (prevCost > 0 && (cost / prevCost > MAX_FACTOR || prevCost / cost > MAX_FACTOR)) {
      report.problems.push(`${label}: savikaina pasikeitė per daug (${eur(prevCost)} → ${eur(cost)}) – kainos nekeičiau, patikrinkite AliExpress.`);
      return;
    }
    const price = doc.getIn([...path, 'price']);
    const next = salePrice(cost, m);
    set([...path, 'sourceCost'], cost);
    if (path.length === 0) {
      set(['sourcePrice'], sku.item);
      set(['sourceShipping'], sku.shipping);
      set(['sourceDuty'], sku.duty);
      if (sku.from) set(['sourceFrom'], sku.from);
      set(['sourceCurrency'], 'EUR');
    }
    if (next !== price) {
      set([...path, 'price'], next);
      const old = doc.getIn([...path, 'oldPrice']);
      if (old > 0 && price > 0) set([...path, 'oldPrice'], salePrice((old / price) * cost, m));
      const why = `savikaina ${eur(cost)} = prekė ${eur(sku.item)} + siuntimas ${eur(sku.shipping)}${sku.duty ? ` + muitas ${eur(sku.duty)}` : ''}${sku.from ? `, siunčiama iš ${sku.from}` : ''}`;
      (prevCost > 0 ? report.changes : report.started).push(`${label}: ${price > 0 ? eur(price) : '–'} → ${eur(next)} (${why})`);
    }
  };

  if (!info) return false;
  if (!info.ok) {
    if (info.gone) availability([], false, `${title} (AliExpress prekės nebėra)`);
    else report.problems.push(`${title}: nepavyko patikrinti (${info.error}).`);
    return changed;
  }

  const skus = (info.skus ?? []).filter((s) => s && typeof s.attr === 'string');
  const avail = (s) => s.stock == null || s.stock > 0;
  const priced = (s) => s && s.cost > 0;
  const variants = d.variants ?? [];
  const coded = variants.map((v, i) => ({ v, i })).filter(({ v }) => v?.sourceSku);

  // --- Variantai su AliExpress kodu: kiekvienas turi savo kainą
  for (const { v, i } of coded) {
    const label = `${title} – ${v.name}`;
    const s = skus.find((x) => x.attr === v.sourceSku);
    if (!s) {
      report.problems.push(`${label}: AliExpress nebėra varianto „${v.sourceSku}“.`);
      continue;
    }
    availability(['variants', i], avail(s), label);
    if (priced(s)) reprice(['variants', i], s, label);
    else report.problems.push(`${label}: nepavyko apskaičiuoti savikainos (${s.error || 'nėra siuntimo į Lietuvą'}).`);
  }

  // --- Prekė
  let base = null;
  let available = null;
  if (coded.length) {
    // Prekės kaina – brangiausio užkoduoto varianto (kad variantai be savo kainos nebūtų nuostolingi)
    const list = coded.map(({ v }) => skus.find((x) => x.attr === v.sourceSku)).filter(priced);
    base = list.sort((a, b) => b.cost - a.cost)[0] ?? null;
    if (skus.length) available = true; // grąžinti, jei buvome pažymėję; variantų likučiai – atskirai
  } else if (d.sourceSku) {
    base = skus.find((s) => s.attr === d.sourceSku) ?? null;
    if (!base) report.problems.push(`${title}: AliExpress nebėra varianto „${d.sourceSku}“ – patikrinkite „AliExpress varianto kodą“.`);
    else available = avail(base);
  } else if (skus.length) {
    // Vienas variantas – jis; keli be kodo – brangiausias (saugiausia), užsakyti automatiškai reikės kodo
    base = skus.filter(priced).sort((a, b) => b.cost - a.cost)[0] ?? skus[0];
    available = skus.some(avail);
    // Įspėjame vieną kartą (ne kasdien)
    if (skus.length > 1 && !d.sourceWarned) {
      report.problems.push(`${title}: AliExpress prekė turi ${skus.length} variantus – įrašykite „AliExpress varianto kodą“ (/admin/aliexpress → Prekės variantai), kitaip užsakymas automatiškai nebus sukurtas. Kol kas kaina – pagal brangiausią variantą.`);
      set(['sourceWarned'], true);
    }
  }
  if (coded.length || d.sourceSku) del(['sourceWarned']);
  if (available !== null) availability([], available, title);
  if (base && priced(base)) reprice([], base, title);
  else if (base) report.problems.push(`${title}: nepavyko apskaičiuoti savikainos (${base.error || 'nėra siuntimo į Lietuvą'}).`);

  // Senoji „kainos sekimo pradžia“ nebereikalinga
  del(['sourceSince']);
  return changed;
}

async function main() {
  const reportFile = process.env.REPORT_FILE;
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.md'));
  const items = [];
  for (const f of files) {
    const path = join(DIR, f);
    const text = await readFile(path, 'utf8');
    const parts = splitMd(text);
    if (!parts) continue;
    const doc = parseDocument(parts.fm);
    const id = aliexpressId(doc.get('source'));
    if (id) items.push({ path, parts, doc, id });
  }
  console.log(`AliExpress prekių: ${items.length}`);
  const report = { changes: [], out: [], back: [], problems: [], started: [] };
  const token = await oidcToken();
  // Prieigos patikra – klaida (pvz. pasikeitė apsauga) matoma iškart, net kai prekių dar nėra
  await api(token, { action: 'lookup', ids: [] });
  if (items.length) {
    const ids = [...new Set(items.map((i) => i.id))];
    const results = {};
    for (let i = 0; i < ids.length; i += BATCH) {
      const data = await api(token, { action: 'lookup', ids: ids.slice(i, i + BATCH) });
      Object.assign(results, data.results);
    }
    for (const it of items) {
      if (applyInfo(it.doc, results[it.id], report)) {
        await writeFile(it.path, `---\n${it.doc.toString({ lineWidth: 0 })}---\n${it.parts.body}`);
        console.log(`Atnaujinta: ${it.path}`);
      }
    }
  }
  console.log(JSON.stringify(report, null, 2));
  if (reportFile) await writeFile(reportFile, JSON.stringify(report));
}

/** Laiškas savininkui (tik jei yra ką pranešti) */
async function sendReport(file) {
  const r = JSON.parse(await readFile(file, 'utf8'));
  if (!r.changes.length && !r.out.length && !r.back.length && !r.problems.length && !r.started.length) {
    console.log('Pranešti nėra ką.');
    return;
  }
  const block = (title, list) => (list.length ? `${title}\n${list.map((x) => `• ${x}`).join('\n')}\n\n` : '');
  const text =
    `AliExpress kainų patikra (${today}).\n\n` +
    block('Pakeistos kainos (svetainė atsinaujins per kelias minutes):', r.changes) +
    block('AliExpress nebeparduodama – pažymėta „Laikinai neturime“:', r.out) +
    block('Vėl galima pirkti:', r.back) +
    block('Reikia jūsų dėmesio:', r.problems) +
    block('Naujos prekės – kaina apskaičiuota su siuntimu ir mokesčiais:', r.started) +
    'Prekes galite peržiūrėti ir pataisyti: https://stiklutamsinimas.eu/admin\nŠį laišką siunčia jūsų svetainė automatiškai.';
  const n = r.changes.length + r.out.length + r.back.length + r.started.length;
  const subject = n ? `AliExpress kainos: ${n} pakeitim${n === 1 ? 'as' : n < 10 ? 'ai' : 'ų'}` : 'AliExpress kainų patikra: reikia dėmesio';
  await api(await oidcToken(), { action: 'report', subject, text });
  console.log('Ataskaita išsiųsta.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--report');
  (i > 0 ? sendReport(process.argv[i + 1]) : main()).catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}
