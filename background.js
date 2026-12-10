'use strict';
/* RASTRO · HUELLA — service worker
   - Abre la consola de investigación al pulsar el icono.
   - Menú contextual sobre texto seleccionado.
   - Reglas de cabeceras SOLO para las peticiones que lanza la propia extensión:
     elimina la cabecera Origin (chrome-extension://…) que muchas plataformas rechazan
     y aplica el consentimiento de cookies mínimo de YouTube para evitar el muro de la UE. */

const APP = 'app.html';

async function ensureRules() {
  const id = chrome.runtime.id;
  const xhr = ['xmlhttprequest', 'other'];
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [1, 2],
      addRules: [
        {
          id: 1, priority: 1,
          action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
          condition: { initiatorDomains: [id], resourceTypes: xhr }
        },
        {
          id: 2, priority: 2,
          action: {
            type: 'modifyHeaders', requestHeaders: [
              { header: 'origin', operation: 'remove' },
              { header: 'cookie', operation: 'set', value: 'SOCS=CAI; CONSENT=YES+cb' }
            ]
          },
          condition: { initiatorDomains: [id], requestDomains: ['youtube.com'], resourceTypes: xhr }
        }
      ]
    });
  } catch (e) {
    console.warn('RASTRO HUELLA: no se pudieron instalar las reglas de cabeceras', e);
  }
}

function openApp(query) {
  const url = chrome.runtime.getURL(APP) + (query ? '?q=' + encodeURIComponent(query) : '');
  chrome.tabs.create({ url });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'rh-search', title: 'RASTRO HUELLA: buscar «%s»', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'rh-cap-sel', title: 'RASTRO HUELLA: añadir la selección como evidencia', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'rh-cap-page', title: 'RASTRO HUELLA: añadir esta página a la investigación', contexts: ['page', 'frame', 'link', 'image'] });
  });
  ensureRules();
  updateBadge();
});

chrome.runtime.onStartup.addListener(ensureRules);
ensureRules();

chrome.action.onClicked.addListener(() => openApp());

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'rh-search' && info.selectionText) openApp(info.selectionText.trim().slice(0, 320));
  if ((info.menuItemId === 'rh-cap-page' || info.menuItemId === 'rh-cap-sel') && tab && /^https?:/.test(tab.url || '')) {
    capturePage(tab, { via: info.menuItemId === 'rh-cap-sel' ? 'menú contextual (selección)' : 'menú contextual', selection: info.selectionText || '', linkUrl: info.linkUrl || '' })
      .then(c => notifyInPage(tab.id, c.ok ? `RASTRO HUELLA: página añadida (${c.id}). Revísala en «Comprobación manual».` : 'RASTRO HUELLA: no se pudo capturar: ' + c.error, c.ok));
  }
});

/* ---------- Capturas de pestaña (aportación manual del investigador) ----------
   Imagen del área visible (JPEG), HTML renderizado, selección y SHA-256 de cada pieza. Se guardan en
   chrome.storage.local («rhCap:<id>») y se anuncian en «rhInbox» para que la consola las incorpore. */
const CAP_HTML_MAX = 3_000_000;
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async data => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data));
const dataUrlBytes = d => Uint8Array.from(atob(String(d).split(',')[1] || ''), c => c.charCodeAt(0));

async function updateBadge() {
  try {
    const { rhInbox = [] } = await chrome.storage.local.get('rhInbox');
    await chrome.action.setBadgeBackgroundColor({ color: '#e3b341' });
    await chrome.action.setBadgeText({ text: rhInbox.length ? String(Math.min(rhInbox.length, 99)) : '' });
  } catch { /* */ }
}

async function capturePage(tab, opts = {}) {
  const ts = new Date().toISOString();
  const errors = [];
  let img = null, page = null;
  try { img = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 88 }); }
  catch (e) { errors.push('Imagen no disponible: ' + ((e && e.message) || e)); }
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: max => ({ url: location.href, title: document.title, html: document.documentElement.outerHTML.slice(0, max + 1), selection: String(getSelection() || '').slice(0, 12000) }),
      args: [CAP_HTML_MAX]
    });
    page = result;
  } catch (e) { errors.push('HTML no disponible: ' + ((e && e.message) || e)); }
  if (!img && !page) return { ok: false, error: errors.join(' · ') };
  const html = page ? String(page.html || '') : '';
  const truncated = html.length > CAP_HTML_MAX;
  const body = truncated ? html.slice(0, CAP_HTML_MAX) : html;
  const selection = String(opts.selection || (page && page.selection) || '').slice(0, 12000);
  const bytes = img ? dataUrlBytes(img) : null;
  const cap = {
    id: 'C-' + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1296).toString(36).toUpperCase(),
    ts, via: opts.via || 'selector', url: (page && page.url) || tab.url, title: (page && page.title) || tab.title || '',
    html: body, truncated, sha256Html: page ? await sha256(body) : null,
    img, imgType: img ? 'image/jpeg' : null, imgBytes: bytes ? bytes.length : 0, sha256Img: bytes ? await sha256(bytes) : null,
    selection: selection || null, sha256Selection: selection ? await sha256(selection) : null, linkUrl: opts.linkUrl || null, errors
  };
  await chrome.storage.local.set({ ['rhCap:' + cap.id]: cap });
  const { rhInbox = [] } = await chrome.storage.local.get('rhInbox');
  if (!rhInbox.includes(cap.id)) rhInbox.push(cap.id);
  await chrome.storage.local.set({ rhInbox });
  updateBadge();
  return { ok: true, id: cap.id, url: cap.url, title: cap.title, sha256Html: cap.sha256Html, sha256Img: cap.sha256Img, errors };
}

async function notifyInPage(tabId, text, ok) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (t, good) => {
        const d = document.createElement('div');
        d.textContent = t;
        d.style.cssText = `position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:420px;padding:10px 14px;border-radius:8px;font:13px/1.4 system-ui,sans-serif;color:#fff;background:${good ? '#0b5d2a' : '#8a1c1c'};box-shadow:0 4px 18px rgba(0,0,0,.35)`;
        document.documentElement.append(d);
        setTimeout(() => d.remove(), 3500);
      },
      args: [text, !!ok]
    });
  } catch { /* la página no admite scripts */ }
}

/* Captura desde la consola: activa la pestaña elegida un instante, la captura y vuelve a la consola */
async function captureTabById(tabId, returnTabId) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return { ok: false, error: 'La pestaña ya no existe' }; }
  if (!/^https?:/.test(tab.url || '')) return { ok: false, error: 'Solo se pueden capturar páginas web (http/https)' };
  try {
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tab.id, { active: true });
    await sleep(650);
  } catch { /* */ }
  const res = await capturePage(await chrome.tabs.get(tab.id), { via: 'selector de pestañas' });
  if (returnTabId) try { const back = await chrome.tabs.get(returnTabId); await chrome.windows.update(back.windowId, { focused: true }); await chrome.tabs.update(back.id, { active: true }); } catch { /* */ }
  return res;
}

async function listTabs() {
  const own = chrome.runtime.getURL('');
  const tabs = await chrome.tabs.query({});
  return tabs.filter(t => /^https?:/.test(t.url || '') && !(t.url || '').startsWith(own))
    .map(t => ({ id: t.id, windowId: t.windowId, title: t.title || '', url: t.url, active: t.active, lastAccessed: t.lastAccessed || 0 }))
    .sort((a, b) => b.lastAccessed - a.lastAccessed);
}

/* ---------- Verificación en pestaña ----------
   Abre la URL en una pestaña de fondo, espera a que cargue (y a que termine un posible reto anti-bot),
   lee la página renderizada y cierra la pestaña. Usa la sesión normal del navegador. */
const CHALLENGE = /just a moment|un momento|attention required|checking your browser|comprobando|verifying you are human|verificando|access denied|captcha|ddos-guard|please wait/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function waitComplete(tabId, ms) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(t); chrome.tabs.onUpdated.removeListener(l); resolve(); };
    const l = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(l);
    chrome.tabs.get(tabId).then(tab => { if (tab.status === 'complete') done(); }).catch(done);
  });
}

async function readTab(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({ url: location.href, title: document.title, html: document.documentElement.outerHTML.slice(0, 900000) })
  });
  return result;
}

async function tabProbe(url, wait, waitTitle) {
  const t0 = Date.now();
  let tab;
  try {
    tab = await chrome.tabs.create({ url, active: false });
    await waitComplete(tab.id, 20000);
    await sleep(1200);                                  // margen para páginas que se pintan con JavaScript
    let page = await readTab(tab.id);
    if (waitTitle) {                                    // SPA (X, Facebook): esperar a que el título refleje el perfil
      let re; try { re = new RegExp(waitTitle, 'i'); } catch { re = null; }
      const until = Date.now() + Math.min(Number(wait) || 4000, 10000);
      while (re && !re.test(page.title || '') && Date.now() < until) { await sleep(500); page = await readTab(tab.id); }
      await sleep(700);
      page = await readTab(tab.id);
    }
    for (let i = 0; i < 8 && CHALLENGE.test(page.title || ''); i++) {   // reto anti-bot: esperar a que se resuelva
      await sleep(1500);
      await waitComplete(tab.id, 5000);
      page = await readTab(tab.id);
    }
    return { ok: true, ...page, challenge: CHALLENGE.test(page.title || ''), ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), ms: Date.now() - t0 };
  } finally {
    if (tab) try { await chrome.tabs.remove(tab.id); } catch { /* ya cerrada */ }
  }
}

/* ---------- Google por correo (opcional, con la sesión de Google del navegador) ----------
   Abre photos.google.com en una pestaña de fondo y, dentro de esa página, consulta la People API
   interna con la cabecera SAPISIDHASH que usan las propias webs de Google. Solo lectura: no
   modifica la cuenta ni notifica al titular del correo. Google registra la consulta en la cuenta
   con sesión iniciada: usar SIEMPRE una cuenta de investigación. */
const GOOGLE_KEY = 'AIzaSyAa2odBewW-sPJu3jMORr0aNedh3YlkiQc';   // clave pública del cliente web de Google Fotos

/* Se serializa y se ejecuta en la pestaña (mundo aislado): debe ser autocontenida */
async function googleInPage(email, key) {
  const cookie = document.cookie.match(/(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/);
  if (!cookie) return { ok: false, error: 'nosession' };
  const origin = location.origin;
  const sha1 = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const params = new URLSearchParams([
    ['id', email], ['type', 'EMAIL'], ['match_type', 'EXACT'],
    ['extension_set.extension_names', 'DYNAMITE_ADDITIONAL_DATA'], ['extension_set.extension_names', 'DYNAMITE_ORGANIZATION_INFO'],
    ...['person.metadata.best_display_name', 'person.photo', 'person.cover_photo', 'person.metadata', 'person.in_app_reachability',
      'person.name', 'person.read_only_profile_info', 'person.email'].map(p => ['request_mask.include_field.paths', p]),
    // Solo contenedores del propio titular: así el nombre no procede de los contactos de la cuenta de investigación
    ['request_mask.include_container', 'PROFILE'], ['request_mask.include_container', 'DOMAIN_PROFILE'],
    ['core_id_params.enable_private_names', 'true']
  ]);
  const call = async k => {
    const ts = Math.floor(Date.now() / 1000);
    const hash = await sha1(`${ts} ${cookie[1]} ${origin}`);
    const r = await fetch(`https://people-pa.clients6.google.com/v2/people/lookup?${params}&key=${encodeURIComponent(k)}`, {
      credentials: 'include', headers: { Authorization: `SAPISIDHASH ${ts}_${hash}`, 'X-Goog-AuthUser': '0' }
    });
    return { status: r.status, text: await r.text() };
  };
  let res = await call(key), keyUsed = 'cliente Google Fotos';
  if (res.status === 400 || res.status === 403) {                // clave rotada: probar las claves públicas que publica la propia página
    const keys = [...new Set(document.documentElement.innerHTML.match(/AIza[0-9A-Za-z_-]{35}/g) || [])].filter(k => k !== key).slice(0, 3);
    for (const k of keys) {
      const alt = await call(k);
      if (alt.status === 200) { res = alt; keyUsed = 'clave publicada en la página'; break; }
    }
  }
  return { ok: true, status: res.status, text: res.text.slice(0, 400000), keyUsed };
}

let googleBusy = Promise.resolve();
function googleLookup(email) {
  const job = googleBusy.then(async () => {           // en serie: una sola pestaña de Google cada vez
    const t0 = Date.now();
    let tab;
    try {
      tab = await chrome.tabs.create({ url: 'https://photos.google.com/', active: false });
      await waitComplete(tab.id, 20000);
      await sleep(600);
      const info = await chrome.tabs.get(tab.id);
      let host = '';
      try { host = new URL(info.url || info.pendingUrl || '').hostname; } catch { /* */ }
      if (host !== 'photos.google.com') return { ok: false, error: 'nosession', ms: Date.now() - t0 };
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: googleInPage, args: [email, GOOGLE_KEY] });
      return { ...(result || { ok: false, error: 'sin resultado' }), ms: Date.now() - t0 };
    } catch (e) {
      const m = String((e && e.message) || e);
      return { ok: false, error: /error page/i.test(m) ? 'No se pudo cargar photos.google.com (sin conexión, proxy o bloqueo)' : m, ms: Date.now() - t0 };
    } finally {
      if (tab) try { await chrome.tabs.remove(tab.id); } catch { /* ya cerrada */ }
    }
  });
  googleBusy = job.catch(() => {});
  return job;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (_sender.id !== chrome.runtime.id) return false;
  if (msg && msg.type === 'ensureRules') { ensureRules().then(() => sendResponse({ ok: true })); return true; }
  if (msg && msg.type === 'tabProbe' && /^https:\/\//.test(msg.url || '')) { tabProbe(msg.url, msg.wait, msg.waitTitle).then(sendResponse); return true; }
  if (msg && msg.type === 'googleLookup' && typeof msg.email === 'string' && msg.email.length < 320) { googleLookup(msg.email).then(sendResponse); return true; }
  if (msg && msg.type === 'listTabs') { listTabs().then(tabs => sendResponse({ ok: true, tabs })).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) })); return true; }
  if (msg && msg.type === 'captureTab' && Number.isInteger(msg.tabId)) { captureTabById(msg.tabId, _sender.tab && _sender.tab.id).then(sendResponse); return true; }
  if (msg && msg.type === 'updateBadge') { updateBadge().then(() => sendResponse({ ok: true })); return true; }
  return false;
});
