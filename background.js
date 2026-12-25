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
      removeRuleIds: [1, 2, 3, 4],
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
        },
        /* CDN de fotos: Instagram/Facebook y TikTok solo entregan la imagen si la petición imita su web
           (Referer de la plataforma y sin Origin). Mismo criterio que RASTRO Social-ID. */
        {
          id: 3, priority: 3,
          action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }, { header: 'referer', operation: 'set', value: 'https://www.instagram.com/' }] },
          condition: { initiatorDomains: [id], requestDomains: ['cdninstagram.com', 'fbcdn.net'], resourceTypes: [...xhr, 'image'] }
        },
        {
          id: 4, priority: 3,
          action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }, { header: 'referer', operation: 'set', value: 'https://www.tiktok.com/' }] },
          condition: { initiatorDomains: [id], requestDomains: ['tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokcdn-eu.com', 'ibyteimg.com', 'byteimg.com'], resourceTypes: [...xhr, 'image'] }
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
  if (!opts.direct) {                                 // pedida desde una consola: la incorpora ella misma
    await navigator.locks.request('rhInbox', async () => {
      const { rhInbox = [] } = await chrome.storage.local.get('rhInbox');
      if (!rhInbox.includes(cap.id)) rhInbox.push(cap.id);
      await chrome.storage.local.set({ rhInbox });
    });
    updateBadge();
  }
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
  const res = await capturePage(await chrome.tabs.get(tab.id), { via: 'selector de pestañas', direct: true });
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

/* ---------- Consultas dentro de la web de la plataforma (0.10) ----------
   Abre (o reutiliza) una pestaña de fondo del sitio y ejecuta allí la consulta, como haría su propia web:
   mismo origen, sus cookies y su token CSRF. Solo se permiten los sitios de esta lista y peticiones a sus
   propios dominios. Las sondas no envían códigos, no inician recuperaciones y no modifican cuentas. */
const SITE_ALLOW = [
  [/^https:\/\/www\.instagram\.com\//, /^https:\/\/(www|i)\.instagram\.com\//],
  [/^https:\/\/accounts\.snapchat\.com\//, /^https:\/\/accounts\.snapchat\.com\//],
  [/^https:\/\/www\.amazon\.es\//, /^https:\/\/www\.amazon\.es\//],
  [/^https:\/\/x\.com\//, /^https:\/\/(api\.)?x\.com\//],
  [/^https:\/\/(www|es)\.pinterest\.(com|es)\//, /^https:\/\/(www|es)\.pinterest\.(com|es)\//],
  [/^https:\/\/www\.vinted\.es\//, /^https:\/\/www\.vinted\.es\//],
  [/^https:\/\/www\.google\.(es|com)\/search\?/, null],
  [/^https:\/\/www\.bing\.com\/search\?/, null]
];
const siteTabs = new Map();       // origen → { tabId, timer }
const siteChains = new Map();     // origen → promesa: una consulta cada vez por sitio

/* Sonda genérica: una petición desde la página, con tokens CSRF tomados de sus cookies */
async function pageFetch(spec) {
  const H = Object.assign({}, spec.headers || {});
  for (const [c, h] of spec.csrf || []) {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + c + '=([^;]+)'));
    if (m) H[h] = decodeURIComponent(m[1]);
  }
  try {
    const r = await fetch(spec.url, { method: spec.method || 'GET', headers: H, body: spec.body || undefined, credentials: spec.credentials || 'include' });
    const t = await r.text();
    return { status: r.status, text: t.slice(0, 600000), finalUrl: r.url, cookies: (spec.csrf || []).map(([c]) => [c, new RegExp('(?:^|;\\s*)' + c + '=').test(document.cookie)]) };
  } catch (e) { return { status: 0, text: '', error: String((e && e.message) || e) }; }
}

/* Instagram por usuario: misma secuencia que RASTRO Social-ID */
async function igProfileProbe(u, creds) {
  const cred = creds ? 'include' : 'omit';
  const csrf = (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';
  const H = { 'X-IG-App-ID': '936619743392459', 'X-Requested-With': 'XMLHttpRequest', Accept: '*/*' };
  if (csrf && creds) H['X-CSRFToken'] = csrf;
  const out = { steps: [], loggedIn: /(?:^|;\s*)ds_user_id=/.test(document.cookie) };
  for (const host of ['https://www.instagram.com', 'https://i.instagram.com']) {
    try {
      const r = await fetch(`${host}/api/v1/users/web_profile_info/?username=${encodeURIComponent(u)}`, { headers: H, credentials: cred });
      out.steps.push(`${host.slice(8)} web_profile_info → HTTP ${r.status}`);
      if (r.status === 429) return { ...out, limited: true, status: 429 };
      if (r.status === 404) break;
      if (r.ok && /json/.test(r.headers.get('content-type') || '')) {
        const j = await r.json();
        if (String(j?.data?.user?.username || "").toLowerCase() === u.toLowerCase()) { out.user = j.data.user; out.method = 'web_profile_info (' + host.slice(8) + ')'; break; }
        if (j?.data) break;
      }
    } catch (e) { out.steps.push(`${host.slice(8)} → error`); }
  }
  if (!out.user) {
    try {
      const r = await fetch(`/${encodeURIComponent(u)}/`, { credentials: cred, headers: { Accept: 'text/html' } });
      out.steps.push(`HTML del perfil → HTTP ${r.status}`);
      if (r.status === 429) return { ...out, limited: true, status: 429 };
      if (r.redirected) return out;
      if (r.status === 404) out.notFound = true;
      else if (r.ok) {
        const h = await r.text();
        const esc = u.replace(/[.]/g, '\\.');
        const m = h.match(new RegExp(`"id":"(\\d{3,25})","username":"${esc}"`, 'i')) || h.match(new RegExp(`"username":"${esc}"[^{}]{0,600}?"(?:id|pk)":"(\\d{3,25})"`, 'i'));
        if (m) out.htmlId = m[1];
      }
    } catch { out.steps.push('HTML del perfil → error'); }
  }
  if (!out.user && out.htmlId && creds) {
    try {
      const r = await fetch(`/api/v1/users/${out.htmlId}/info/`, { headers: H, credentials: 'include' });
      out.steps.push(`users/{id}/info → HTTP ${r.status}`);
      if (r.status === 429) return { ...out, limited: true, status: 429 };
      if (r.ok) { const j = await r.json(); if (j && j.user && String(j.user.username || '').toLowerCase() === u.toLowerCase()) { out.user = j.user; out.method = 'users/{id}/info'; } else if (j && j.user) { out.steps.push('el ID corresponde a otra cuenta'); out.htmlId = null; } }
    } catch { out.steps.push('users/{id}/info → error'); }
  }
  return out;
}

/* Amazon.es: primer paso del inicio de sesión (solo el correo; no se envía contraseña ni código) */
async function amazonEmailProbe(email) {
  const form = document.querySelector('form[name="signIn"]') || document.querySelector('form#ap_login_form') || [...document.forms].find(f => f.querySelector('input[name="email"]'));
  if (!form) return { verdict: 'unknown', detail: 'Formulario de acceso no encontrado (¿sesión iniciada en Amazon o página distinta?)' };
  const fd = new FormData(form);
  fd.set('email', email);
  fd.delete('password');
  try {
    const r = await fetch(form.action || location.href, { method: 'POST', body: new URLSearchParams([...fd.entries()]), credentials: 'include' });
    const t = await r.text();
    let verdict = 'unknown';
    if (/captcha|auth-captcha|cvf-page|aa-challenge/i.test(t)) verdict = 'challenge';
    else if (/id="ap_password"|name="password"[^>]*type="password"|type="password"[^>]*name="password"/i.test(t)) verdict = 'exists';
    else if (/No encontramos ninguna cuenta|No se ha encontrado ninguna cuenta|We cannot find an account|Parece que eres nuevo|Looks like you(?:'|’)re new|createAccountSubmit|ap_register/i.test(t)) verdict = 'missing';
    return { verdict, status: r.status, finalUrl: r.url, snippet: t.replace(/\s+/g, ' ').slice(0, 3000) };
  } catch (e) { return { verdict: 'unknown', detail: String((e && e.message) || e) }; }
}

/* Resultados de buscador que contienen literalmente el correo */
function serpProbe(needle) {
  const n = String(needle).toLowerCase();
  const body = (document.body && document.body.innerText) || '';
  if (/\/sorry\/|captcha/i.test(location.href) || /unusual traffic|tráfico inusual|nuestros sistemas han detectado|solve the challenge/i.test(body.slice(0, 3000))) return { captcha: true, url: location.href };
  const out = [], seen = new Set();
  const isBing = /bing\.com$/.test(location.hostname);
  const items = isBing ? [...document.querySelectorAll('li.b_algo')].map(li => ({ a: li.querySelector('h2 a'), box: li }))
    : [...document.querySelectorAll('#search a[href^="http"]')].filter(a => a.querySelector('h3')).map(a => ({ a, box: a.closest('div.MjjYud, div.g, div[data-hveid]') || a.parentElement }));
  for (const { a, box } of items) {
    if (!a || !a.href) continue;
    let host = '';
    try { host = new URL(a.href).hostname; } catch { continue; }
    if (/(^|\.)google\.|(^|\.)bing\.com$|microsoft\.com$/.test(host) || seen.has(a.href)) continue;
    seen.add(a.href);
    const text = ((box && box.innerText) || '').replace(/\s+/g, ' ').trim();
    out.push({ title: (a.querySelector('h3') || a).innerText.trim().slice(0, 300), url: a.href, snippet: text.slice(0, 600), exact: text.toLowerCase().includes(n) });
    if (out.length >= 30) break;
  }
  return { results: out, engine: isBing ? 'Bing' : 'Google', url: location.href, noResults: !out.length && /No se han encontrado resultados|did not match any documents|No hay resultados|There are no results/i.test(body) };
}

const SITE_PROBES = { fetch: pageFetch, igProfile: igProfileProbe, amazonEmail: amazonEmailProbe, serp: serpProbe };

async function loadSiteTab(url) {
  const origin = new URL(url).origin;
  let st = siteTabs.get(origin);
  if (st) { clearTimeout(st.timer); try { await chrome.tabs.get(st.tabId); } catch { siteTabs.delete(origin); st = null; } }
  if (!st) {
    const tab = await chrome.tabs.create({ url, active: false });
    st = { tabId: tab.id };
    siteTabs.set(origin, st);
  } else {
    await chrome.tabs.update(st.tabId, { url });
  }
  await sleep(250);
  await waitComplete(st.tabId, 20000);
  await sleep(1200);
  for (let i = 0; i < 8; i++) {                          // reto anti-bot: esperar a que se resuelva
    const t = await chrome.tabs.get(st.tabId);
    if (!CHALLENGE.test(t.title || '')) break;
    await sleep(1500);
  }
  return st;
}
function releaseSiteTab(origin) {
  const st = siteTabs.get(origin);
  if (!st) return;
  clearTimeout(st.timer);
  st.timer = setTimeout(async () => { siteTabs.delete(origin); try { await chrome.tabs.remove(st.tabId); } catch { /* */ } }, 25000);
}

async function siteProbe(msg) {
  const t0 = Date.now();
  const rule = SITE_ALLOW.find(([re]) => re.test(msg.site || ''));
  if (!rule) return { ok: false, error: 'Sitio no permitido para consultas en pestaña' };
  if (!SITE_PROBES[msg.probe]) return { ok: false, error: 'Sonda desconocida' };
  if (msg.probe === 'fetch' && !(rule[1] && rule[1].test(((msg.args || [])[0] || {}).url || ''))) return { ok: false, error: 'Destino no permitido para este sitio' };
  const origin = new URL(msg.site).origin;
  const prev = siteChains.get(origin) || Promise.resolve();
  const job = prev.then(async () => {
    try {
      const st = await loadSiteTab(msg.site);
      const info = await chrome.tabs.get(st.tabId);
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: st.tabId }, func: SITE_PROBES[msg.probe], args: msg.args || [] });
      const r = result || {};
      return { ok: true, status: r.status ?? 200, text: msg.probe === 'fetch' ? String(r.text || '') : JSON.stringify(r), pageUrl: info.url, pageTitle: info.title, ms: Date.now() - t0, error: r.error };
    } catch (e) {
      const m = String((e && e.message) || e);
      return { ok: false, error: /error page|Cannot access/i.test(m) ? 'No se pudo cargar o leer la página de la plataforma' : m, ms: Date.now() - t0 };
    } finally { releaseSiteTab(origin); }
  });
  siteChains.set(origin, job.catch(() => {}));
  return job;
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
  if (msg && msg.type === 'siteProbe' && typeof msg.site === 'string') { siteProbe(msg).then(sendResponse); return true; }
  if (msg && msg.type === 'listTabs') { listTabs().then(tabs => sendResponse({ ok: true, tabs })).catch(e => sendResponse({ ok: false, error: String(e && e.message || e) })); return true; }
  if (msg && msg.type === 'captureTab' && Number.isInteger(msg.tabId)) { captureTabById(msg.tabId, _sender.tab && _sender.tab.id).then(sendResponse); return true; }
  if (msg && msg.type === 'updateBadge') { updateBadge().then(() => sendResponse({ ok: true })); return true; }
  return false;
});
