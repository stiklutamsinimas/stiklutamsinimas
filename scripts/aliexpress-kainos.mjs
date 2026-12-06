#!/usr/bin/env node
/**
 * KASDIENĖ ALIEXPRESS KAINŲ IR LIKUČIŲ PATIKRA (paleidžia .github/workflows/aliexpress-kainos.yml).
 *
 * Kiekvienai prekei su AliExpress nuoroda (src/content/produktai/*.md, laukas `source`):
 *  - paklausia svetainės (/api/aliexpress/kainos) dabartinės AliExpress kainos eurais ir likučio;
 *  - jei tiekėjo kaina pasikeitė ≥ 1 % – jūsų kaina perskaičiuojama tuo pačiu santykiu (antkainis išlieka),
 *    apvalinant kaip buvo (x,99 ar sveiki eurai – į viršų);
 *  - jei AliExpress prekės/varianto nebėra – pažymima „neturime“ (inStock: false, sourceOut: true),
 *    o kai vėl atsiranda – grąžinama (tik jei pažymėjo šis scenarijus);
 *  - pirmą kartą tik įsimena tiekėjo kainą eurais (sourcePrice, sourceSince) – jūsų kaina nekeičiama;
 *  - pokytis daugiau nei 2,5 karto – nekeičiama, tik pranešama (gali būti klaida).
 *
 * node scripts/aliexpress-kainos.mjs                 – patikra, pakeisti failai, ataskaita į $REPORT_FILE
 * node scripts/aliexpress-kainos.mjs --report FAILAS – išsiųsti ataskaitą laišku (po git push)
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(process.env.YAML_FROM ? `${process.env.YAML_FROM.replace(/\/?$/, '/')}` : import.meta.url);
const { parseDocument, Scalar } = require('yaml');

const SITE = process.env.SITE_URL || 'https://stiklutamsinimas.eu';
const DIR = 'src/content/produktai';
const AUDIENCE = 'stiklutamsinimas-kainos';
const BATCH = 5;
const MIN_CHANGE = 0.01; // 1 %
const MAX_FACTOR = 2.5;
const today = new Date().toISOString().slice(0, 10);

const eur = (n) => `${n.toFixed(2).replace('.', ',')} €`;
const r2 = (n) => Math.round(n * 100) / 100;

/** Nauja kaina pagal tiekėjo pokytį, apvalinant kaip sena: x,99 → x,99; sveiki → sveiki (į viršų); kita – centais */
export function scalePrice(old, factor) {
  const raw = old * factor;
  const cents = Math.round(old * 100) % 100;
  if (cents === 99) return r2(Math.max(0.99, Math.ceil(raw + 0.01 - 1e-9) - 0.01));
  if (cents === 0) return Math.max(1, Math.ceil(raw - 1e-9));
  return r2(raw);
}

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

const quoted = (v) => Object.assign(new Scalar(v), { type: 'QUOTE_SINGLE' });

/**
 * Vienos prekės apdorojimas. Grąžina pakeitimų aprašus (ir keičia doc).
 * info – /api/aliexpress/kainos atsakymas šiai prekei.
 */
export function applyInfo(doc, info, report) {
  const d = doc.toJS();
  const title = d.title ?? '?';
  let changed = false;
  const set = (path, value) => {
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
  /** Kaina: path – kur kaina (price), costPath – kur tiekėjo kaina (sourcePrice) */
  const reprice = (path, cost, label, baselineOnly) => {
    const price = doc.getIn([...path, 'price']);
    const base = doc.getIn([...path, 'sourcePrice']);
    if (!(cost > 0)) return;
    if (baselineOnly || !(base > 0)) {
      if (base !== cost) set([...path, 'sourcePrice'], cost);
      return;
    }
    const factor = cost / base;
    if (Math.abs(factor - 1) < MIN_CHANGE || Math.abs(cost - base) < 0.02) return;
    if (!(price > 0)) {
      set([...path, 'sourcePrice'], cost);
      return;
    }
    if (factor > MAX_FACTOR || factor < 1 / MAX_FACTOR) {
      report.problems.push(`${label}: AliExpress kaina pasikeitė per daug (${eur(base)} → ${eur(cost)}) – kainos nekeičiau, patikrinkite.`);
      return;
    }
    const next = scalePrice(price, factor);
    set([...path, 'sourcePrice'], cost);
    if (next !== price) {
      set([...path, 'price'], next);
      const old = doc.getIn([...path, 'oldPrice']);
      if (old > 0) set([...path, 'oldPrice'], scalePrice(old, factor));
      report.changes.push(`${label}: ${eur(price)} → ${eur(next)} (AliExpress ${eur(base)} → ${eur(cost)})`);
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
  // Pirmas kartas (arba kaina buvo ne eurais) – tik įsimename tiekėjo kainą eurais
  const first = !d.sourceSince || (d.sourceCurrency && d.sourceCurrency !== 'EUR');

  // --- Prekė. Kaina skaičiuojama nuo pigiausio tinkamo varianto (ne pagal likutį – kad išparduotas variantas nekeistų kainos)
  const minPrice = (list) => {
    const p = list.map((s) => s.price).filter((x) => x > 0);
    return p.length ? Math.min(...p) : null;
  };
  const variantCodes = (d.variants ?? []).filter((v) => v?.sourceSku);
  let cost = null;
  let available = null;
  if (variantCodes.length) {
    // Variantai su kodais tvarkomi atskirai; prekės kaina – variantams be savo kainos
    const own = variantCodes.filter((v) => v.price == null).map((v) => skus.find((s) => s.attr === v.sourceSku)).filter(Boolean);
    cost = minPrice(own);
    // Prekė vėl yra AliExpress – grąžiname, jei buvome pažymėję „neturime“ (variantų likučiai – atskirai)
    if (skus.length) available = true;
  } else if (d.sourceSku) {
    const base = skus.find((s) => s.attr === d.sourceSku);
    if (!base) report.problems.push(`${title}: AliExpress nebėra varianto „${d.sourceSku}“ – patikrinkite „AliExpress varianto kodą“.`);
    else {
      cost = base.price;
      available = avail(base);
    }
  } else if (skus.length) {
    cost = minPrice(skus);
    available = skus.some(avail);
  }
  if (available !== null) availability([], available, title);
  if (cost) reprice([], r2(cost), title, first);

  // --- Variantai su AliExpress kodu
  (d.variants ?? []).forEach((v, i) => {
    if (!v?.sourceSku) return;
    const label = `${title} – ${v.name}`;
    const s = skus.find((x) => x.attr === v.sourceSku);
    if (!s) {
      report.problems.push(`${label}: AliExpress nebėra varianto „${v.sourceSku}“.`);
      return;
    }
    availability(['variants', i], avail(s), label);
    if (v.price != null) reprice(['variants', i], r2(s.price), label, first || v.sourcePrice == null);
  });

  if (first) {
    if (d.sourceCurrency !== 'EUR') set(['sourceCurrency'], 'EUR');
    set(['sourceSince'], quoted(today));
    report.started.push(title);
  }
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
  if (!r.changes.length && !r.out.length && !r.back.length && !r.problems.length) {
    console.log('Pranešti nėra ką.');
    return;
  }
  const block = (title, list) => (list.length ? `${title}\n${list.map((x) => `• ${x}`).join('\n')}\n\n` : '');
  const text =
    `AliExpress kainų patikra (${today}).\n\n` +
    block('Pakeistos kainos (antkainis išlaikytas, svetainė atsinaujins per kelias minutes):', r.changes) +
    block('AliExpress nebeparduodama – pažymėta „Laikinai neturime“:', r.out) +
    block('Vėl galima pirkti:', r.back) +
    block('Reikia jūsų dėmesio:', r.problems) +
    block('Pradėtos sekti kainos:', r.started) +
    'Prekes galite peržiūrėti ir pataisyti: https://stiklutamsinimas.eu/admin\nŠį laišką siunčia jūsų svetainė automatiškai.';
  const n = r.changes.length + r.out.length + r.back.length;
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
