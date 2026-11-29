/**
 * Mygtukas „➕ Į mano parduotuvę“ prekės puslapyje.
 * Prekė atpažįstama extract.js (sugeneruota iš src/lib/import-extract.ts – tas pats kodas kaip žymių juostos mygtuke)
 * ir perduodama fono skriptui, kuris atidaro / atnaujina stiklutamsinimas.eu/admin/importas skirtuką.
 */
(() => {
  if (window.__stImportas) return;
  window.__stImportas = true;

  // Ar tai konkrečios prekės puslapis (o ne paieška, kategorija, pradžia)
  const isProductPage = () => {
    const h = location.hostname;
    const p = location.pathname;
    if (/aliexpress/.test(h)) return /\/item\/|\/i\/\d+/.test(p);
    if (/temu\./.test(h)) return /-g-\d+\.html|goods\.html/.test(p + location.search) || /goods_id=/.test(location.search);
    if (/ebay\./.test(h)) return /\/itm\//.test(p);
    if (/amazon\./.test(h)) return /\/dp\/|\/gp\/product\//.test(p);
    if (/alibaba\./.test(h)) return /\/product-detail\//.test(p);
    return true;
  };

  let host;
  let shadow;
  function ensureUi() {
    if (host) return;
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;';
    shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        button{all:unset;cursor:pointer;display:flex;align-items:center;gap:8px;background:#008ED2;color:#fff;
          font:600 14px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:12px 16px;border-radius:999px;
          box-shadow:0 6px 20px rgba(0,0,0,.25)}
        button:hover{background:#0079b4}
        button[disabled]{opacity:.7;cursor:wait}
        .t{position:absolute;right:0;bottom:56px;width:max-content;max-width:300px;background:#1f2937;color:#fff;
          font:13px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:9px 12px;border-radius:10px;
          box-shadow:0 6px 20px rgba(0,0,0,.25);display:none}
      </style>
      <div class="t" role="status"></div>
      <button type="button" title="Perkelti šią prekę į stiklutamsinimas.eu importą">➕ Į mano parduotuvę</button>`;
    shadow.querySelector('button').addEventListener('click', () => sendProduct());
    document.documentElement.appendChild(host);
  }

  let toastTimer;
  function toast(msg) {
    if (!shadow) {
      ensureUi();
      host.style.display = '';
    }
    const t = shadow.querySelector('.t');
    t.textContent = msg;
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.style.display = 'none'), 5000);
  }

  async function sendProduct() {
    let d;
    try {
      d = extractProduct(document, location.href, true);
    } catch (e) {
      console.error('[stiklutamsinimas] atpažinimo klaida', e);
    }
    if (!d || !d.title || (!d.images.length && d.price === null)) {
      toast('Nepavyko atpažinti prekės. Atidarykite konkrečios prekės puslapį, palaukite, kol jis įsikels, ir spauskite dar kartą.');
      return;
    }
    const btn = shadow && shadow.querySelector('button');
    if (btn) btn.disabled = true;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'st-open-import', product: d });
      toast(r && r.ok ? `✓ Išsiųsta: ${d.title.slice(0, 70)}` : 'Nepavyko atidaryti importo puslapio.');
    } catch (e) {
      // Plėtinys buvo atnaujintas – reikia perkrauti puslapį
      toast('Perkraukite šį puslapį (F5) ir spauskite dar kartą.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // Plėtinio ženkliuko paspaudimas (veikia bet kurioje parduotuvėje)
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg && msg.type === 'st-import-now') {
      sendProduct();
      reply({ ok: true });
    }
  });

  // AliExpress ir kt. keičia puslapį be perkrovimo – mygtukas rodomas tik prekės puslapyje
  let last = '';
  function sync() {
    if (location.href === last) return;
    last = location.href;
    const show = isProductPage();
    if (show) ensureUi();
    if (host) host.style.display = show ? '' : 'none';
  }
  sync();
  setInterval(sync, 1000);
})();
