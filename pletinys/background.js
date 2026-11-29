/**
 * Fono skriptas: atidaro (arba pakartotinai naudoja) stiklutamsinimas.eu/admin/importas skirtuką
 * ir perduoda prekę adreso dalyje #preke=<JSON> – importo puslapis ją priima (hashchange).
 */
const TARGET = 'https://stiklutamsinimas.eu/admin/importas';

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (!msg || msg.type !== 'st-open-import' || !msg.product) return;
  openImport(msg.product)
    .then(() => reply({ ok: true }))
    .catch((e) => {
      console.error(e);
      reply({ ok: false });
    });
  return true; // atsakymas asinchroninis
});

async function openImport(product) {
  const url = `${TARGET}#preke=${encodeURIComponent(JSON.stringify(product))}`;
  const [tab] = await chrome.tabs.query({ url: `${TARGET}*` });
  if (tab && tab.id !== undefined) {
    await chrome.tabs.update(tab.id, { url });
  } else {
    // Naujas skirtukas fone – galima toliau rinktis prekes
    await chrome.tabs.create({ url, active: false });
  }
}

// Paspaudus plėtinio ženkliuką įrankių juostoje – importuojama atidaryta prekė (veikia ir kitose parduotuvėse)
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !/^https?:/.test(tab.url || '')) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'st-import-now' });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extract.js', 'content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'st-import-now' });
  }
});
