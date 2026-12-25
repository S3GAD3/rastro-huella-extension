/* RASTRO · HUELLA — interfaz de la consola de investigación */
import * as U from './util.js';
import { validateMention } from './email.js';
import { requestProvider, providerRows, ENDPOINT } from './enrichment.js';
import { createRequester } from './http.js';
import { SOURCES_USER, SOURCES_EMAIL, MANUAL_PIVOTS } from './sources.js';
import {
  state, newSession, parseInput, runQuery, allResults, allSources, countResults, correlationData, pendingPivots,
  isDirectOnly, wasSearched, restoreSession, persistSession, flushSession, serializeSession, hostCooldowns, MAX_AUTO_PIVOTS, sourceById
} from './engine.js';
import { listSessions, getSession, deleteSession, sweepOrphans, claimSession, liveSessions, withLock } from './sessions.js';
import { csvCell, STATUS_LABEL, CONTROL_LABEL, buildTxt, buildHtml, buildJson, buildEvidence, buildCsvSummary, buildCsvEntities, buildCsvRelations, buildCsvTrace, buildCsvManual, buildCsvCaptures } from './report.js';
import { computeConfidence, isDerivedOnly, isBlocked, verifyInTab, verifyBlockedInTab, photoItems, confirmedAliases, cacheAvatar, readUrlPage, runDiagnostic, sourceEnabled } from './engine.js';
import { loadImage, forgetImages } from './images.js';
import { zipStore } from './zip.js';
import {
  VERDICT_LABEL, MANUAL_STATUS, ORIGIN_LABEL, originOf, applyVerdict, undoVerdict, addManualFinding, manualCheck, setManualCheck,
  matchCapture, readCapture, registerCapture, normProfileUrl
} from './manual.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const REL_LABEL = { alta: 'Alta · API con respuesta explícita', media: 'Media · página o endpoint web', baja: 'Baja · anti-bot frecuente', manual: 'Aportación manual' };
const STATUS_ORDER = { found: 0, info: 1, unknown: 2, notfound: 3, na: 4, pending: 5 };
const CONF_ORDER = { alta: 0, media: 1, baja: 2 };
const CONF_LABEL = { alta: 'VÍNCULO ALTO', media: 'VÍNCULO MEDIO', baja: 'SOLO ALIAS' };
const GROUPS = [
  ['found', 'Cuentas localizadas', 'La plataforma (o tu comprobación) confirma la cuenta. La franja de color indica si algo la vincula con el objetivo.'],
  ['info', 'Inteligencia y datos técnicos', 'Filtraciones, infostealers, perfiles archivados, dominio del correo y aportaciones manuales.'],
  ['unknown', 'Requieren comprobación manual', 'Bloqueo, sesión obligatoria o respuesta ambigua. Verifica en pestaña, abre y captura, o registra tu valoración.'],
  ['pending', 'Consultando…', ''],
  ['none', 'Sin resultado', 'No encontrados y fuentes no aplicables al formato. Solo indican la ausencia en esa comprobación.']
];
const groupOf = st => (st === 'found' || st === 'info' || st === 'unknown' || st === 'pending') ? st : 'none';

/* ---------- DOM ---------- */
function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false || k === '') continue;
    n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return n;
}
function link(href, text, attrs = {}) {
  const u = U.safeUrl(href);
  return u ? el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', ...attrs }, text || u) : (text || href || '');
}
function avatarImg(url, cls, localSha) {
  const u = U.safeUrl(url);
  if (!u && !localSha) return null;
  if (localSha) {                                  // copia local (no caduca ni depende de la CDN)
    const img = el('img', { class: cls, alt: '', title: 'Copia local · SHA-256 ' + localSha });
    loadImage(localSha).then(d => { if (d) img.src = d; else if (u) img.src = u; else img.remove(); });
    img.addEventListener('error', () => img.remove());
    return img;
  }
  const img = el('img', { class: cls, src: u, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.remove());
  return img;
}
function toast(msg) {
  const t = el('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}
async function copy(text, msg = 'Copiado') {
  try { await navigator.clipboard.writeText(text); toast(msg); } catch { toast('No se pudo copiar'); }
}
function kvList(pairs) {
  const dl = el('dl', { class: 'kv' });
  pairs.forEach(([k, v]) => { if (!U.isEmpty(v)) dl.append(el('dt', {}, k), el('dd', {}, v)); });
  return dl.children.length ? dl : null;
}
const hue = s => { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const bgMsg = msg => new Promise(resolve => {
  try { chrome.runtime.sendMessage(msg, r => resolve(r || { ok: false, error: (chrome.runtime.lastError || {}).message || 'sin respuesta' })); }
  catch (e) { resolve({ ok: false, error: String(e.message || e) }); }
});

/* ---------- Ajustes y almacenamiento ---------- */
const store = {
  async get(keys) { try { return await chrome.storage.local.get(keys); } catch { return {}; } },
  async set(obj) { try { await chrome.storage.local.set(obj); } catch { /* */ } },
  async remove(k) { try { await chrome.storage.local.remove(k); } catch { /* */ } }
};
const saveSettings = () => store.set({ rhSettings: state.settings });

async function loadSettings() {
  const st = await store.get(['rhSettings', 'rhLastExp', 'rhLastAgent', 'rhView', 'rhKeys', 'rhHealth']);
  if (st.rhSettings) Object.assign(state.settings, st.rhSettings);
  state.keys = Object.assign({}, st.rhKeys || {});
  health = st.rhHealth || null;
  $('#keyHibp').value = state.keys.hibp || '';
  $('#keyHunter').value = state.keys.hunter || '';
  if (st.rhLastExp) $('#exp').value = st.rhLastExp;
  if (st.rhLastAgent) $('#rAgent').value = st.rhLastAgent;
  if (st.rhView === 'table') setView('table', false);
  $('#optAvatars').checked = state.settings.avatars;
  $('#optThird').checked = state.settings.third;
  $('#optLeaks').checked = !!state.settings.leaks;
  $('#optGoogle').checked = !!state.settings.google;
  $('#optDerived').checked = !!state.settings.derived;
  $('#optSiteTab').checked = !!state.settings.siteTab;
  $('#optIgSession').checked = state.settings.igSession !== false;
  $('#optMentions').checked = !!state.settings.mentions;
  $('#optChain').checked = state.settings.chain !== false;
  $('#optAuto').checked = state.settings.auto;
  $('#optTab').checked = !!state.settings.tab;
  $('#optEmailLimit').value = String(state.settings.emailLimit || 10);
  $('#optConc').value = String(state.settings.concurrency);
  $('#optTimeout').value = String(state.settings.timeout / 1000);
}

/* ---------- Detección de la entrada ---------- */
function showDetected() {
  const list = parseInput($('#q').value);
  const d = $('#detected');
  const bad = list.filter(p => p.type === 'invalid' || p.type === 'phone');
  const ok = list.filter(p => p.type === 'username' || p.type === 'email');
  d.classList.toggle('warn', bad.length > 0 && !ok.length);
  if (!list.length) { d.textContent = ''; return; }
  if (list.length === 1) {
    const p = list[0];
    d.textContent = p.type === 'username' ? `▸ usuario: ${p.value}${p.note ? ` (${p.note})` : ''}`
      : p.type === 'email' ? `▸ correo: ${p.value}` : `▸ ${p.reason}`;
    return;
  }
  d.textContent = `▸ lote: ${ok.length} identificadores${bad.length ? ` · ${bad.length} descartados` : ''}`;
}

/* ---------- Ciclo de búsqueda ---------- */
const hooks = {
  onStart(query, sources) {
    const sec = renderQuerySection(query);
    sources.forEach(s => placeCard(sec, pendingCard(s, query.id), 'pending'));
    updateGroupCounts(sec);
    setProgress(0, sources.length, query.id);
  },
  onResult(query, res) {
    const sec = document.getElementById('sec-' + query.id);
    document.getElementById(`card-${query.id}-${res.source}`)?.remove();
    const card = resultEl(res);
    if (sec) { placeCard(sec, card, res.status); updateGroupCounts(sec); }
    const total = query.results.length + (sec ? sec.querySelectorAll('.grp-pending .rc').length : 0);
    setProgress(query.results.length, Math.max(total, query.results.length), query.id);
    applyTextFilter(card);
    queueCounts();
    scheduleTable();
  },
  onEnd(query) {
    renderAllResults();
    saveHistory(query);
    markStale('Hay resultados nuevos: vuelve a generar el informe.');
    refreshActivePanel();
  }
};
function markStale(msg) { if (state.report) { state.report.stale = true; $('#rState').textContent = msg; } }

function setBusy(on) {
  state.running = on;
  $('#go').disabled = on;
  $('#scope').disabled = on;
  $('#quickZip').disabled = on;
  $('#csvView').disabled = on;
  $('#stop').disabled = !on;
  $('#reset').disabled = on;
  $('#pivAll').disabled = on;
  $('#tabAll').disabled = on;
  $('#manTabAll').disabled = on;
  document.body.classList.toggle('busy', on);
}

/* Ejecuta una lista de consultas en serie (+ pivoteo automático opcional) */
async function runBatch(list, origin, mode = $('#scope').value) {
  if (state.running || !list.length) return;
  if (mode !== 'all') {
    if (list.some(p => p.type !== 'username')) return toast('Para correos selecciona «Fuentes activas».');
    if (!SOURCES_USER.some(s => sourceEnabled(s) && inScope(s, mode))) return toast('Activa las fuentes necesarias en «Fuentes».');
    if (mode === 'instagram' && list.some(p => !sourceById('instagram').valid.test(p.value))) return toast('Instagram admite hasta 30 caracteres, con letras latinas, números, punto y guion bajo.');
  }
  state.controller = new AbortController();
  state.expediente = $('#exp').value.trim();
  store.set({ rhLastExp: state.expediente });
  setBusy(true);
  switchTab('res');
  clearFilters();
  const focused = mode !== 'all';
  const scopedHooks = focused ? { ...hooks, scope: s => inScope(s, mode) } : hooks;
  $('#empty').hidden = true;
  try {
    const chained = [];
    for (const p of list) {
      if (state.controller.signal.aborted) break;
      const q = await runQuery(p, origin, scopedHooks);
      if (focused) continue;
      if (p.type === 'email' && state.settings.chain && q) confirmedAliases(q).forEach(a => { if (!chained.some(c => c.value.toLowerCase() === a.value.toLowerCase())) chained.push({ ...a, from: q.value }); });
    }
    for (const a of chained.slice(0, state.settings.chainMax || 3)) {
      if (state.controller.signal.aborted) break;
      if (wasSearched('username', a.value)) continue;
      await runQuery({ type: 'username', value: a.value, note: `Alias confirmado por ${a.via} para ${a.from}` }, 'Alias confirmado del correo', hooks);
    }
    if (!focused && state.settings.derived && !state.controller.signal.aborted) {
      for (const x of pendingPivots().filter(isDerivedOnly).slice(0, 3)) {
        if (state.controller.signal.aborted) break;
        await runQuery({ type: 'username', value: x.value, note: 'Hipótesis derivada del correo; no confirma asociación' }, 'Alias derivado del correo', hooks);
      }
    }
    if (!focused && state.settings.auto && !state.controller.signal.aborted) {
      for (const x of pendingPivots(true).slice(0, MAX_AUTO_PIVOTS)) {
        if (state.controller.signal.aborted) break;
        await runQuery({ type: x.type, value: x.value }, `Pivote automático (vía ${[...x.via].join(', ')})`, hooks);
      }
    }
  } catch (e) {
    if (!state.controller.signal.aborted) toast('La búsqueda no pudo completarse: ' + (e.message || e));
  } finally {
    const stopped = state.controller.signal.aborted;
    setBusy(false);
    setProgress(0, 0, stopped ? 'Detenido' : 'Completado');
    updateCounts();
    refreshActivePanel();
    const nu = allResults().filter(r => r.status === 'unknown').length;
    if (!stopped && nu) toast(`${nu} comprobación${nu > 1 ? 'es requieren' : ' requiere'} tu intervención: mira «Requieren acción».`);
  }
}

function startFromInput(origin) {
  const list = parseInput($('#q').value);
  const valid = list.filter(p => p.type === 'username' || p.type === 'email');
  const bad = list.filter(p => !valid.includes(p));
  if (bad.length) toast(bad.map(p => `${p.value}: ${p.reason}`).join(' · '));
  if (!valid.length) return;
  if (valid.length > 10 && !confirm(`Se van a buscar ${valid.length} identificadores. ¿Continuar?`)) return;
  const mode = $('#scope').value;
  runBatch(valid, mode === 'all' ? origin || (valid.length > 1 ? 'Búsqueda en lote' : 'Búsqueda inicial') : $('#scope').selectedOptions[0].text, mode);
}

function searchOne(type, value, origin) {
  if (state.running) { toast('Hay una búsqueda en curso.'); return; }
  if (wasSearched(type, value) && !confirm(`«${value}» ya se buscó en esta sesión. ¿Repetir?`)) return;
  switchTab('res');
  runBatch([{ type, value }], origin);
}

function setProgress(done, total, label) {
  $('#bar').style.width = total ? Math.round(done / total * 100) + '%' : '0';
  $('#barTxt').textContent = total ? `${label}: ${done}/${total}` : (label || '');
}

/* ---------- Verificación en pestaña ---------- */
async function verifyOne(r, btn) {
  if (state.running) { toast('Espera a que termine la búsqueda en curso.'); return; }
  if (btn) { btn.disabled = true; btn.textContent = 'Verificando…'; }
  const nr = await verifyInTab(r);
  await cacheAvatar(nr);
  computeConfidence();
  persistSession();
  afterChange();
  toast(`${nr.name}: ${STATUS_LABEL[nr.status]}${nr.status === 'unknown' ? ' · prueba a abrir y capturar' : ''}`);
}
async function verifyAllBlocked() {
  if (state.running) return;
  const n = allResults().filter(isBlocked).length;
  if (!n) { toast('No hay indeterminados por bloqueo que verificar.'); return; }
  state.controller = new AbortController();
  setBusy(true);
  let done = 0;
  setProgress(0, n, 'Pestañas');
  await verifyBlockedInTab(() => { done++; setProgress(done, n, 'Pestañas'); }, state.controller.signal);
  setBusy(false);
  setProgress(0, 0, 'Verificación en pestaña completada');
  afterChange();
}

/* Tras cualquier cambio manual: repintar resultados, contadores y panel activo */
function afterChange() {
  markStale('La sesión ha cambiado: vuelve a generar el informe.');
  renderAllResults();
  updateCounts();
  refreshActivePanel();
}

/* ---------- Render: consultas y tarjetas ---------- */
function renderQuerySection(q) {
  const groups = GROUPS.map(([g, title, hint]) => {
    const body = g === 'none'
      ? el('details', { class: 'nonebox' }, el('summary', {}, el('span', { class: 'gtitle' }, title), ' ', el('span', { class: 'gcount' }, '0'), el('span', { class: 'ghint' }, hint)), el('div', { class: 'nchips' }))
      : [el('h4', { class: 'ghead' }, el('span', { class: 'gtitle' }, title), ' ', el('span', { class: 'gcount' }, '0'),
        g === 'unknown' ? el('button', { class: 'mini ghost tabbtn gtab', title: 'Abrir en pestañas de fondo los bloqueados de esta consulta', onclick: () => verifyQueryBlocked(q.id) }, '⟳ Verificar en pestaña') : null,
        hint ? el('span', { class: 'ghint' }, hint) : null), el('div', { class: 'cards' })];
    return el('div', { class: `grp grp-${g}`, 'data-g': g, 'data-n': '0' }, body);
  });
  const sec = el('section', { class: 'qsec', id: 'sec-' + q.id },
    el('div', { class: 'qhead' },
      el('span', { class: 'qid' }, q.id),
      el('span', { class: 'qtype' }, q.type === 'email' ? 'correo' : 'usuario'),
      el('span', { class: 'qval' }, q.value),
      el('button', { class: 'mini ghost', title: 'Copiar identificador', onclick: () => copy(q.value) }, '⧉'),
      el('span', { class: 'qorigin' }, q.origin + (q.note ? ` · ${q.note}` : '')),
      el('span', { class: 'qstats' }, q.finished ? '' : 'consultando…')),
    !state.settings.siteTab && q.type === 'email' ? el('div', { class: 'sitehint' }, el('span', {}, 'Las consultas opcionales dentro de la plataforma usan la sesión del navegador y envían el correo a servicios externos.'),
      el('button', { class: 'mini', onclick: () => { state.settings.siteTab = true; $('#optSiteTab').checked = true; saveSettings(); renderSources(); $$('.sitehint').forEach(n => n.remove()); toast('Activado: se aplicará en las próximas búsquedas.'); } }, 'Activar')) : null,
    groups);
  $('#results').prepend(sec);
  syncQueryFilter();
  return sec;
}
function placeCard(sec, card, status) {
  const g = groupOf(status);
  const box = sec.querySelector(`.grp-${g} ${g === 'none' ? '.nchips' : '.cards'}`);
  if (box) box.append(card);
}
function updateGroupCounts(sec) {
  sec.querySelectorAll('.grp').forEach(gr => {
    const n = gr.querySelectorAll('.rc').length;
    gr.dataset.n = String(n);
    const c = gr.querySelector('.gcount');
    if (c) c.textContent = n;
  });
}

function updateQueryHead(sec, q) {
  const c = countResults(q.results);
  const secs = q.finished ? ((new Date(q.finished) - new Date(q.started)) / 1000).toFixed(1) + ' s' : '';
  sec.querySelector('.gtab').hidden = !q.results.some(isBlocked);
  const head = sec.querySelector('.qstats');
  head.replaceChildren(
    el('span', { class: 'qs qs-found' }, `${c.found} encontrados`), el('span', { class: 'qs qs-info' }, `${c.info || 0} inteligencia`),
    el('span', { class: 'qs qs-unknown' }, `${c.unknown} ${c.unknown === 1 ? 'requiere' : 'requieren'} acción`), el('span', { class: 'qs' }, `${c.notfound} no encontrados · ${c.na} no aplica`),
    secs ? el('span', { class: 'qs' }, secs) : null);
}

function sortCards(container) {
  [...container.children]
    .sort((a, b) => (STATUS_ORDER[a.dataset.status] ?? 9) - (STATUS_ORDER[b.dataset.status] ?? 9)
      || (CONF_ORDER[a.dataset.conf] ?? 9) - (CONF_ORDER[b.dataset.conf] ?? 9) || a.dataset.name.localeCompare(b.dataset.name, 'es'))
    .forEach(n => container.append(n));
}

function icon(name, cat) {
  const h = hue(cat || name);
  return el('div', { class: 'ico', 'aria-hidden': 'true', style: `background:hsl(${h} 45% 22%);color:hsl(${h} 85% 78%)` }, (name || '?')[0]);
}
function originFlags(r) {
  const o = originOf(r);
  return [
    r.third ? el('span', { class: 'flag f-third', title: 'El identificador se envía a un servicio de terceros' }, 'tercero') : null,
    o !== 'auto' && o !== 'external' ? el('span', { class: 'flag f-' + o }, ORIGIN_LABEL[o]) : null,
    o === 'external' ? el('span', { class: 'flag f-third' }, 'proveedor externo') : null
  ];
}
function cardHead(name, sub, status, r) {
  return el('div', { class: 'chead' },
    icon(name, r && r.cat),
    el('div', { class: 'cname' }, el('b', {}, name), el('span', {}, sub, r ? originFlags(r) : null)),
    el('span', { class: 'st ' + status }, status === 'unknown' ? 'REQUIERE ACCIÓN' : (STATUS_LABEL[status] || status)));
}

function pendingCard(s, qid) {
  return el('article', { class: 'rc card st-pending', id: `card-${qid}-${s.id}`, 'data-status': 'pending', 'data-name': s.name },
    cardHead(s.name, s.cat, 'pending', { cat: s.cat }));
}

function resultEl(r) {
  const card = (r.status === 'notfound' || r.status === 'na') ? noneChip(r) : resultCard(r);
  card.dataset.search = searchText(r);
  card.dataset.query = r.query;
  return card;
}

/* Resultado negativo en formato compacto */
function noneChip(r) {
  const pu = (r.profile && r.profile.url) || r.profileUrl;
  const chip = el('div', { class: `rc nchip st-${r.status}`, id: `card-${r.query}-${r.source}`, 'data-status': r.status, 'data-name': r.name || '', title: r.reason || '' },
    el('span', { class: 'nst' }, r.status === 'na' ? (r.discarded ? 'DESCARTADA' : 'N/A') : 'NO'),
    el('span', { class: 'nname' }, r.name),
    r.manualVerdict ? el('span', { class: 'flag f-manual' }, 'manual') : null,
    pu ? link(pu, '↗', { title: 'Abrir para comprobar a mano', class: 'nlink' }) : null,
    r.status === 'notfound' ? el('button', { class: 'mini ghost', title: 'Registrar una valoración distinta', onclick: () => openVerdict(r) }, '✎') : null);
  chip.dataset.search = [r.name, r.cat, r.reason].filter(Boolean).join(' ').toLowerCase();
  return chip;
}

function actionRow(r, compact = false) {
  const s = sourceById(r.source);
  const pu = (r.profile && r.profile.url) || r.profileUrl;
  return el('div', { class: 'actions' + (compact ? ' compact' : '') },
    pu ? link(pu, '↗ Abrir', { class: 'btnlink', title: 'Abre el perfil en una pestaña nueva para revisarlo' }) : null,
    isBlocked(r) ? el('button', { class: 'mini tabbtn', title: 'Automático: abre el perfil en una pestaña de fondo, lo lee y la cierra', onclick: e => verifyOne(r, e.currentTarget) }, '⟳ Verificar en pestaña') : null,
    pu && s && s.profileUrl ? el('button', { class: 'mini', title: 'Captura la pestaña donde tengas abierto este perfil y propone el resultado', onclick: () => pickTab(r) }, '📷 Capturar') : null,
    el('button', { class: 'mini', title: 'Deja constancia de tu valoración con una nota', onclick: () => openVerdict(r) }, '✎ Registrar'));
}

function todoHint(r) {
  if (r.limited) return 'Límite temporal. No se harán reintentos automáticos para esta consulta.';
  const s = sourceById(r.source) || {};
  if (s.tabOnly) return 'Esta plataforma solo se lee con navegador: usa «Verificar en pestaña».';
  if (s.noTab) return 'Revisa el servicio a mano o repite más tarde; después registra tu valoración.';
  if (/sesión|login|iniciar/i.test(r.reason || '')) return 'Exige sesión: abre el perfil con la cuenta de investigación y captúralo.';
  if (isBlocked(r)) return 'Prueba primero «Verificar en pestaña»; si persiste, abre el perfil y captúralo.';
  return 'Abre el perfil, compruébalo y captúralo o registra tu valoración.';
}

function resultCard(r) {
  const p = r.profile || {};
  const card = el('article', { class: `rc card st-${r.status}`, id: `card-${r.query}-${r.source}`, 'data-status': r.status, 'data-name': r.name || '' });

  if (r.confidence && r.status === 'found') { card.dataset.conf = r.confidence; card.classList.add('conf-' + r.confidence); }
  card.append(cardHead(r.name, `${r.cat || ''} · fiabilidad ${r.reliability || '—'}`, r.status, r));
  if (r.status === 'found' && r.confidence) {
    card.append(el('div', { class: 'conf conf-' + r.confidence, title: (r.why || []).join('\n') }, el('b', {}, CONF_LABEL[r.confidence]), ' · ', (r.why || []).join(' · ')));
  }
  if (r.manualVerdict) {
    const v = r.manualVerdict;
    card.append(el('div', { class: 'mverdict' }, el('b', {}, `✎ ${r.captureId ? 'Captura valorada' : 'Valoración manual'}: ${VERDICT_LABEL[v.verdict] || v.verdict}`),
      ` · ${U.utc(v.ts)}`, v.note ? el('div', { class: 'mnote' }, v.note) : null,
      r.autoResult ? el('div', { class: 'muted small' }, `Automático previo: ${STATUS_LABEL[r.autoResult.status] || r.autoResult.status}${r.autoResult.reason ? ' · ' + r.autoResult.reason : ''}`) : null,
      r.autoResult ? el('button', { class: 'mini ghost', onclick: () => { undoVerdict(r); afterChange(); toast('Valoración retirada'); } }, 'Deshacer') : null));
  }

  if (r.status === 'found' || r.status === 'info') {
    const main = el('div', { class: 'cmain' },
      p.displayName ? el('div', { class: 'dname' }, p.displayName) : null,
      p.username ? el('div', { class: 'uname' }, '@' + String(p.username).replace(/^@/, '')) : null,
      p.bio ? el('div', { class: 'bio', title: p.bio }, p.bio) : null);
    const nid = (p.extra || {})['ID numérico'] || (p.extra || {})['ID de miembro'] || (p.extra || {})['ID de atleta'];
    if (nid && r.status === 'found') main.append(el('div', { class: 'idchip', title: 'Identificador permanente de la cuenta: anótalo en el informe' }, 'ID ', el('b', {}, String(nid)), el('button', { class: 'mini ghost', title: 'Copiar ID', onclick: () => copy(String(nid), 'ID copiado') }, '⧉')));
    card.append(el('div', { class: 'cbody' }, state.settings.avatars && !r.provenance ? avatarImg(p.avatar, 'avatar', r.avatarLocal) : null, main));

    const stats = [[p.followers, 'seguidores'], [p.following, 'seguidos'], [p.posts, p.postsLabel || 'publicaciones']]
      .filter(([v]) => !U.isEmpty(v)).map(([v, l]) => el('span', {}, el('b', {}, U.num(v)), ' ' + l));
    if (stats.length) card.append(el('div', { class: 'stats' }, stats));

    const kv = kvList([
      ['Ubicación', p.location], ['Web', p.website ? link(p.website) : null], ['Alta', U.date(p.created)],
      ['Última actividad', U.date(p.lastActive)], ['Verificación', p.verified], ['Privada', p.private === true ? 'Sí' : null],
      ['Correos', (p.emails || []).join(', ')], ['Portada', p.banner ? link(p.banner, 'ver imagen') : null]
    ]);
    if (kv) card.append(kv);

    const extra = Object.entries(p.extra || {}).filter(([, v]) => !U.isEmpty(v) && v !== false);
    if (r.responseSha256) extra.push(['SHA-256 respuesta', r.responseSha256]);
    if (extra.length) {
      card.append(el('details', { class: 'more' }, el('summary', {}, `+${extra.length} campos`),
        kvList(extra.map(([k, v]) => [k, v === true ? 'Sí' : (/^https?:\/\//.test(String(v)) ? link(v) : String(v))]))));
    }
    if (r.evidenceType) card.append(el('details', { class: 'more why' }, el('summary', {}, `Fundamento: ${r.evidenceType}`), el('p', { class: 'small' }, r.basis || '')));
    if (r.coverage) card.append(el('p', { class: 'muted small' }, `Cobertura: ${r.coverage.checked} candidatos · ${r.coverage.reason}`));
    if (r.proofs?.length) card.append(el('details', { class: 'more' }, el('summary', {}, 'Respuestas que sustentan el hallazgo'), r.proofs.map(x => el('div', { class: 'proof' }, link(x.url), el('code', {}, x.sha256 || ''), el('span', {}, x.detail || '')))));
    if (CONTROL_LABEL[r.control]) card.append(el('div', { class: 'ctrl ' + r.control }, (r.control === 'ok' ? '✓ ' : '◌ ') + CONTROL_LABEL[r.control]));
  } else if (r.status === 'unknown') {
    card.append(el('div', { class: 'todo' }, el('b', {}, '⚠ Requiere comprobación manual'), el('div', { class: 'treason' }, r.reason || 'Respuesta no concluyente'), el('div', { class: 'thint' }, todoHint(r))));
    card.append(actionRow(r));
  } else if (r.reason) {
    card.append(el('div', { class: 'reason' }, r.reason));
  }

  const pu = p.url || r.profileUrl;
  card.append(el('div', { class: 'cfoot' },
    r.status !== 'unknown' && pu ? link(pu, r.status === 'found' ? 'Abrir perfil' : 'Abrir') : null,
    r.status !== 'unknown' && pu ? el('button', { class: 'mini ghost', title: 'Copiar URL', onclick: () => copy(pu) }, '⧉') : null,
    r.status === 'found' && !r.manualVerdict ? el('button', { class: 'mini ghost', title: 'Corregir el resultado con tu valoración', onclick: () => openVerdict(r) }, '✎') : null,
    r.pivots && r.pivots.length ? el('span', { class: 'muted' }, `${r.pivots.length} identificadores`) : null,
    el('span', { class: 'ms' }, r.ms != null ? r.ms + ' ms' : '')));
  return card;
}

/* Reconstruye la vista desde el estado */
function renderAllResults() {
  $('#results').replaceChildren();
  state.session.queries.forEach(q => {
    const sec = renderQuerySection(q);
    q.results.forEach(r => placeCard(sec, resultEl(r), r.status));
    sec.querySelectorAll('.cards, .nchips').forEach(sortCards);
    updateGroupCounts(sec);
    updateQueryHead(sec, q);
  });
  $('#empty').hidden = state.session.queries.length > 0;
  applyTextFilter();
  syncNoneBoxes();
  scheduleTable();
}

/* ---------- Filtros y vistas ---------- */
function inScope(s, mode) {
  return mode === 'all' || (mode === 'social' ? s.cat === 'Redes sociales' : s.id === mode);
}
function syncQueryFilter(force = false) {
  const select = $('#queryFilter'), prev = force ? '' : select.value;
  if (!force && select.options.length === state.session.queries.length + 1) return;
  select.replaceChildren(new Option('Todas las consultas', ''), ...state.session.queries.map(q => new Option(q.id + ' · ' + q.value, q.id)));
  select.value = state.session.queries.some(q => q.id === prev) ? prev : '';
}
function clearFilters() {
  $('#queryFilter').value = $('#ftext').value = '';
  setFilter('rel');
  applyTextFilter();
}
function searchText(r) {
  const p = r.profile || {};
  return U.normText([r.name, r.cat, p.displayName, p.username, p.bio, p.location, r.reason,
    r.manualVerdict?.note, p.url, r.profileUrl, ...(p.emails || []), ...Object.values(p.extra || {})].filter(Boolean).join(' '));
}
function visibleRows(sort = true) {
  const filter = FILTER_FN[$('#results').dataset.filter] || FILTER_FN.rel;
  const q = $('#queryFilter').value, text = U.normText($('#ftext').value.trim());
  const matches = allResults().filter(r => filter(r) && (!q || r.query === q) && (!text || searchText(r).includes(text)));
  return !sort ? matches : matches.sort((a,b) => a.query.localeCompare(b.query, 'es', {numeric:true}) ||
      (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) ||
      (CONF_ORDER[a.confidence] ?? 9) - (CONF_ORDER[b.confidence] ?? 9) || a.name.localeCompare(b.name, 'es'));
}
function refreshVisible() {
  const n = visibleRows(false).length;
  $('#visibleCount').textContent = n + ' de ' + allResults().length + ' resultados';
}
function applyTextFilter(only) {
  const t = U.normText($('#ftext').value.trim()), q = $('#queryFilter').value;
  (only ? [only] : $$('#results .rc')).forEach(c => c.classList.toggle('hide-text', !!t && !(c.dataset.search || U.normText(c.dataset.name)).includes(t)));
  if (!only) {
    $$('#results .qsec').forEach(sec => { sec.hidden = !!q && sec.id !== 'sec-' + q; });
    refreshVisible();
    scheduleTable();
  }
}
function setFilter(f) {
  $$('#filter button').forEach(x => x.classList.toggle('active', x.dataset.f === f));
  $('#results').dataset.filter = f;
  refreshVisible();
  syncNoneBoxes();
  scheduleTable();
}
function syncNoneBoxes() {
  const f = $('#results').dataset.filter;
  $$('#results .nonebox').forEach(d => { d.open = ['notfound', 'na', 'all'].includes(f); });
}
function setView(v, save = true) {
  $$('#view button').forEach(b => b.classList.toggle('active', b.dataset.v === v));
  $('#results').hidden = v === 'table';
  $('#resultsTable').hidden = v !== 'table';
  if (save) store.set({ rhView: v });
  if (v === 'table') renderTable();
}

/* Vista tabla: una fila por comprobación, con el mismo filtro que las tarjetas */
const FILTER_FN = {
  rel: r => ['found', 'info', 'unknown'].includes(r.status), linked: r => r.status === 'found' && ['alta', 'media'].includes(r.confidence),
  alias: r => r.status === 'found' && r.confidence === 'baja', found: r => r.status === 'found', info: r => r.status === 'info',
  unknown: r => r.status === 'unknown', notfound: r => r.status === 'notfound', na: r => r.status === 'na', all: () => true
};
let tableTimer = null;
function scheduleTable() { if ($('#resultsTable').hidden) return; clearTimeout(tableTimer); tableTimer = setTimeout(renderTable, 150); }
function renderTable() {
  const box = $('#resultsTable');
  const qById = Object.fromEntries(state.session.queries.map(q => [q.id, q]));
  const rows = visibleRows();
  if (!rows.length) { box.replaceChildren(el('p', { class: 'muted' }, state.session.queries.length ? 'Ningún resultado con este filtro.' : 'Sin resultados todavía.')); return; }
  box.replaceChildren(el('div', { class: 'tablewrap' }, el('table', { class: 'grid rtable' },
    el('thead', {}, el('tr', {}, ['Consulta', 'Plataforma', 'Estado', 'Vínculo', 'Cuenta', 'Datos clave', 'Origen', ''].map(h => el('th', {}, h)))),
    el('tbody', {}, rows.map(r => {
      const p = r.profile || {};
      const pu = p.url || r.profileUrl;
      const facts = [U.date(p.created) && `alta ${U.date(p.created)}`, p.location, !U.isEmpty(p.followers) && `${U.num(p.followers)} seguidores`, r.status === 'info' ? p.bio : null, r.status === 'unknown' || r.status === 'notfound' || r.status === 'na' ? r.reason : null].filter(Boolean).join(' · ');
      return el('tr', { class: 'tr-' + r.status },
        el('td', { class: 'mono' }, r.query, el('div', { class: 'muted small' }, (qById[r.query] || {}).value || '')),
        el('td', {}, el('b', {}, r.name), el('div', { class: 'muted small' }, r.cat || '')),
        el('td', {}, el('span', { class: 'st ' + r.status }, r.status === 'unknown' ? 'REQUIERE ACCIÓN' : STATUS_LABEL[r.status])),
        el('td', {}, r.status === 'found' && r.confidence ? el('span', { class: 'cbadge conf-' + r.confidence, title: (r.why || []).join('\n') }, CONF_LABEL[r.confidence]) : ''),
        el('td', {}, p.displayName || '', p.username ? el('div', { class: 'uname' }, '@' + String(p.username).replace(/^@/, '')) : null),
        el('td', { class: 'small' }, facts),
        el('td', {}, originFlags(r), originOf(r) === 'auto' ? el('span', { class: 'muted small' }, 'automático') : null),
        el('td', { class: 'nowrap' }, pu ? link(pu, '↗') : null, r.status === 'unknown' ? actionRow(r, true) : null));
    })))));
}

/* ---------- Contadores y paneles (se renderiza solo el visible) ---------- */
let countFrame;
function queueCounts() {
  if (!countFrame) countFrame = requestAnimationFrame(() => { countFrame = null; updateCounts(); });
}
function updateCounts() {
  const res = allResults();
  const n = st => res.filter(r => r.status === st).length;
  const linked = res.filter(r => r.status === 'found' && r.confidence && r.confidence !== 'baja').length;
  $('#foundTotal').textContent = $('#cFound').textContent = n('found');
  refreshVisible();
  $('#cPiv').textContent = pendingPivots(true).length;
  const nb = res.filter(isBlocked).length;
  $('#tabAll').textContent = `⟳ Verificar bloqueados en pestaña${nb ? ` (${nb})` : ''}`;
  $('#tabAll').hidden = !nb;
  $('#manTabAll').textContent = `⟳ Verificar todos los bloqueados en pestaña${nb ? ` (${nb})` : ''}`;
  $('#manTabAll').disabled = !nb || state.running;
  $('#cLinked').textContent = linked;
  $('#cAlias').textContent = res.filter(r => r.status === 'found' && r.confidence === 'baja').length;
  $('#cInfo').textContent = n('info');
  $('#cUnk').textContent = n('unknown');
  $('#cNF').textContent = n('notfound');
  $('#cNA').textContent = n('na');
  $('#cRel').textContent = n('found') + n('info') + n('unknown');
  $('#cAll').textContent = res.length;
  $('#cTrz').textContent = state.session.trace.length;
  $('#cFot').textContent = photoItems().length;
  const newCaps = state.session.captures.filter(c => c.status === 'nueva').length;
  $('#cMan').textContent = n('unknown') + newCaps;
  $('#cMan').classList.toggle('zero', !(n('unknown') + newCaps));
  $('#cPend').textContent = n('unknown');
  $('#cCap').textContent = state.session.captures.length;
}
const PANELS = { piv: renderPivots, cor: renderCorrelation, fot: renderPhotos, man: renderManualTab, trz: renderTrace, his: renderHistory };
function refreshActivePanel() {
  const active = ($('#tabs button.active') || {}).dataset;
  if (active && PANELS[active.tab]) PANELS[active.tab]();
}
function switchTab(id) {
  $$('#tabs button').forEach(b => { const on = b.dataset.tab === id; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
  $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + id));
  if (PANELS[id]) PANELS[id]();
  if (id === 'inf' && !$('#rExp').value) $('#rExp').value = $('#exp').value;
}

function renderPivots() {
  const box = $('#pivots');
  box.replaceChildren();
  const all = [...state.session.pivots.values()].filter(x => !isDirectOnly(x));
  const derived = all.filter(x => isDerivedOnly(x) && !x.searched);
  const pivots = all.filter(x => !derived.includes(x));
  if (derived.length) box.append(el('div', { class: 'pgroup' },
    el('h3', {}, `Alias derivados del correo (${derived.length}) — no se buscan solos`),
    el('p', { class: 'muted' }, 'Son suposiciones a partir de la parte local del correo: las cuentas que aparezcan serán «solo alias» salvo que algo las vincule.'),
    el('div', { class: 'chips' }, derived.map(x => el('button', { class: 'chip', onclick: () => searchOne('username', x.value, 'Alias derivado del correo') }, x.value)),
      el('button', { class: 'ghost', onclick: () => { switchTab('res'); runBatch(derived.map(x => ({ type: 'username', value: x.value })), 'Alias derivado del correo'); } }, 'Buscar todos'))));
  const groups = [['username', 'Nombres de usuario'], ['email', 'Correos electrónicos'], ['url', 'Enlaces']];
  for (const [type, title] of groups) {
    const items = pivots.filter(x => x.type === type).sort((a, b) => b.via.size - a.via.size || a.value.localeCompare(b.value));
    if (!items.length) continue;
    box.append(el('div', { class: 'pgroup' }, el('h3', {}, `${title} (${items.length})`), items.map(x => el('div', { class: 'prow' },
      el('span', { class: 'pv' }, type === 'url' ? link(x.value) : x.value),
      el('span', { class: 'pvia' }, 'vía ' + [...x.via].join(', ') + (x.notes.size ? ` · ${[...x.notes].join(', ')}` : '')),
      type === 'url' ? (x.read ? el('span', { class: 'done' }, '✓ leída') : el('button', { title: 'Abre la página en una pestaña de fondo, lee sus datos (nombre, foto, descripción) y la añade a la consulta', onclick: async e => {
        const b = e.currentTarget; b.disabled = true; b.textContent = 'Leyendo…';
        try { const r = await readUrlPage(x.value, [...x.queries][0]); x.read = true; afterChange(); toast(`${r.name}: añadida a Resultados → Inteligencia`); }
        catch (err) { toast(err.message || String(err)); b.disabled = false; b.textContent = 'Leer página'; }
      } }, 'Leer página')) : (x.searched ? el('span', { class: 'done' }, '✓ buscado') : el('button', { onclick: () => searchOne(x.type, x.value, 'Pivote manual') }, 'Buscar')),
      el('button', { class: 'ghost', onclick: () => copy(x.value) }, 'Copiar')))));
  }
  const lastUser = [...state.session.queries].reverse().find(q => q.type === 'username');
  if (lastUser) {
    const vars = U.usernameVariants(lastUser.value).filter(v => !wasSearched('username', v));
    if (vars.length) box.append(el('div', { class: 'pgroup' },
      el('h3', {}, `Variantes sugeridas de «${lastUser.value}» (no se buscan solas)`),
      el('div', { class: 'chips' }, vars.map(v => el('button', { class: 'chip', title: 'Buscar esta variante', onclick: () => searchOne('username', v, `Variante de «${lastUser.value}»`) }, v)))));
  }
  if (!box.children.length) box.append(el('p', { class: 'muted' }, 'Todavía no se han descubierto identificadores.'));
}

function listPanel(title, items, hint) {
  return el('div', { class: 'panel' }, el('h2', {}, title),
    items.length ? el('ul', {}, items.slice(0, 15).map(i => el('li', {}, el('span', { class: 'cnt' }, '×' + i.src.size), i.v, el('span', { class: 'muted' }, ' — ' + [...i.src].join(', ')))))
      : el('p', { class: 'muted' }, hint || 'Sin datos.'));
}

function renderCorrelation() {
  const box = $('#correl');
  box.replaceChildren();
  const c = correlationData();
  if (!c.found.length) { box.append(el('p', { class: 'muted' }, 'Sin perfiles encontrados todavía.')); return; }
  if (c.avatars.length) {
    box.append(el('div', { class: 'panel hl' }, el('h2', {}, `Avatares coincidentes (${c.avatars.length} grupos)`),
      el('p', { class: 'muted' }, 'Imagen similar en perfiles distintos: indicio que puede deberse a avatares genéricos o copiados.'),
      c.avatars.map((g, i) => el('div', { class: 'agroup' }, el('b', {}, `Grupo ${i + 1}`),
        el('div', { class: 'gallery' }, g.map(r => el('figure', {}, state.settings.avatars ? avatarImg(r.profile.avatar, null, r.avatarLocal) : null, el('figcaption', {}, `${r.name} · ${r.query}`))))))));
  }
  box.append(el('div', { class: 'cgrid' },
    listPanel('Nombres mostrados', c.names),
    listPanel('Nombres de usuario confirmados', c.usernames),
    listPanel('Ubicaciones declaradas', c.locations),
    listPanel('Dominios enlazados', c.sites, 'Ningún perfil enlaza webs externas.'),
    el('div', { class: 'panel' }, el('h2', {}, 'Cronología de altas'),
      c.created.length ? [el('ul', {}, c.created.slice(0, 15).map(x => el('li', {}, el('span', { class: 'cnt' }, x.d), `${x.r.name} (${x.r.query})`))),
        el('p', { class: 'muted' }, `La cuenta más antigua (${c.created[0].r.name}, ${c.created[0].d}) suele ser la de origen del alias.`)]
        : el('p', { class: 'muted' }, 'Sin fechas de alta.')),
    el('div', { class: 'panel' }, el('h2', {}, 'Actividad más reciente'),
      c.active.length ? el('ul', {}, c.active.slice(0, 10).map(x => el('li', {}, el('span', { class: 'cnt' }, x.d), `${x.r.name} (${x.r.query})`))) : el('p', { class: 'muted' }, 'Sin fechas de actividad.'))));
  if (state.settings.avatars) {
    const avs = c.found.filter(r => U.safeUrl(r.profile.avatar));
    if (avs.length) box.append(el('div', { class: 'panel' }, el('h2', {}, 'Todos los avatares'),
      el('div', { class: 'gallery' }, avs.map(r => el('figure', {}, avatarImg(r.profile.avatar, null, r.avatarLocal), el('figcaption', {}, `${r.name} · ${r.query}`))))));
  }
}

/* ---------- Comprobación manual ---------- */
function renderManualTab() { renderPending(); renderCaptures(); renderManual(); }

function renderPending() {
  const box = $('#manPending');
  const pend = allResults().filter(r => r.status === 'unknown');
  if (!pend.length) { box.replaceChildren(el('p', { class: 'muted' }, state.session.queries.length ? '✓ No hay comprobaciones pendientes.' : 'Sin pendientes.')); return; }
  const qById = Object.fromEntries(state.session.queries.map(q => [q.id, q]));
  const byQ = new Map();
  pend.forEach(r => { if (!byQ.has(r.query)) byQ.set(r.query, []); byQ.get(r.query).push(r); });
  box.replaceChildren(...[...byQ.entries()].map(([qid, list]) => el('div', { class: 'pendq' },
    el('h3', {}, `${qid} · ${(qById[qid] || {}).value || ''}`, el('span', { class: 'muted' }, ` — ${list.length} pendiente${list.length > 1 ? 's' : ''}`)),
    list.sort((a, b) => Number(isBlocked(b)) - Number(isBlocked(a)) || a.name.localeCompare(b.name, 'es')).map(r => el('div', { class: 'pendrow' },
      icon(r.name, r.cat),
      el('div', { class: 'pinfo' }, el('b', {}, r.name), originFlags(r), el('div', { class: 'muted small' }, r.reason || ''), el('div', { class: 'thint small' }, todoHint(r))),
      actionRow(r, true))))));
}

async function verifyQueryBlocked(qid) {
  if (state.running) return toast('Espera a que termine la búsqueda en curso.');
  const list = allResults().filter(r => r.query === qid && isBlocked(r));
  if (!list.length) return toast('No hay bloqueados verificables en pestaña en esta consulta.');
  state.controller = new AbortController();
  setBusy(true);
  let i = 0;
  for (const r of list) { if (state.controller.signal.aborted) break; setProgress(++i, list.length, 'Pestañas ' + qid); await verifyInTab(r); }
  computeConfidence(); persistSession();
  setBusy(false); setProgress(0, 0, 'Verificación en pestaña completada');
  afterChange();
}

/* Diálogo de valoración manual (con propuesta de lectura si viene de una captura) */
let verdictCtx = null;
function openVerdict(r, opts = {}) {
  verdictCtx = { r, ...opts };
  const d = $('#verdictDlg');
  const q = state.session.queries.find(x => x.id === r.query);
  $('#vdTitle').textContent = opts.capture ? `Aplicar captura a ${r.name}` : `Registrar resultado · ${r.name}`;
  $('#vdSub').textContent = `${r.query} · ${q ? q.value : ''} · resultado actual: ${STATUS_LABEL[r.status]}${r.reason ? ' — ' + r.reason : ''}`;
  const prop = opts.proposal;
  const pp = prop && prop.profile;
  $('#vdProposal').replaceChildren(prop ? el('div', { class: 'proposal st-' + prop.status },
    el('b', {}, `Lectura automática de la captura: ${STATUS_LABEL[prop.status]}`),
    pp ? el('div', { class: 'cbody' }, avatarImg(pp.avatar, 'avatar'), el('div', {}, pp.displayName ? el('div', { class: 'dname' }, pp.displayName) : null, pp.username ? el('div', { class: 'uname' }, '@' + pp.username) : null, pp.bio ? el('div', { class: 'bio' }, pp.bio) : null)) : el('div', { class: 'muted small' }, prop.reason || ''),
    el('div', { class: 'muted small' }, `Captura ${opts.capture.id} · SHA-256 HTML ${String(opts.capture.sha256Html || '—').slice(0, 24)}…`)) : '');
  const pre = prop ? prop.status : (r.manualVerdict ? r.manualVerdict.verdict : (r.status === 'found' ? 'found' : ''));
  $$('#verdictForm input[name=vd]').forEach(x => { x.checked = x.value === pre; });
  $('#vdUrl').value = (opts.capture && opts.capture.url) || (r.manualVerdict && r.manualVerdict.url) || (r.profile && r.profile.url) || r.profileUrl || '';
  $('#vdNote').value = (r.manualVerdict && r.manualVerdict.note) || '';
  d.returnValue = '';
  d.showModal();
}
function bindVerdictDialog() {
  const d = $('#verdictDlg');
  d.addEventListener('close', () => {
    if (d.returnValue !== 'save' || !verdictCtx) { verdictCtx = null; return; }
    const v = ($('#verdictForm input[name=vd]:checked') || {}).value;
    if (!v) { toast('Elige una valoración.'); verdictCtx = null; return; }
    const { r, capture, proposal } = verdictCtx;
    verdictCtx = null;
    try {
      const current = allResults().find(x => x.query === r.query && x.source === r.source) || r;
      const nr = applyVerdict(current, { verdict: v, note: $('#vdNote').value.trim(), url: $('#vdUrl').value.trim(), capture,
        profile: v === 'found' && proposal && proposal.status === 'found' ? proposal.profile : null });
      afterChange();
      if (nr.status === 'found') cacheAvatar(nr).then(() => { persistSession(); afterChange(); });
      toast(`${r.name}: ${VERDICT_LABEL[v]} · incluido en la sesión y en las exportaciones`);
    } catch (e) { toast(e.message || String(e)); }
  });
}

/* Selector de pestañas abiertas para capturar (desde un resultado o libre) */
async function pickTab(r = null) {
  const res = await bgMsg({ type: 'listTabs' });
  const d = $('#tabDlg');
  const list = $('#tdList');
  if (!res.ok) { toast('No se pudieron listar las pestañas: ' + res.error); return; }
  const target = r ? normProfileUrl((r.profile && r.profile.url) || r.profileUrl) : null;
  const tabs = res.tabs.map(t => ({ ...t, match: !!target && normProfileUrl(t.url) === target }))
    .sort((a, b) => Number(b.match) - Number(a.match));
  $('#tdHint').textContent = r ? `Perfil esperado: ${(r.profile && r.profile.url) || r.profileUrl}. ${tabs.some(t => t.match) ? 'La pestaña que coincide aparece la primera.' : 'No hay ninguna pestaña con ese perfil: ábrelo con «↗ Abrir», revísalo y vuelve aquí.'}`
    : 'Elige la pestaña. Se mostrará un instante para capturar su imagen y volverás aquí.';
  list.replaceChildren(...(tabs.length ? tabs.map(t => el('div', { class: 'tdrow' + (t.match ? ' match' : '') },
    el('div', { class: 'tdinfo' }, el('b', {}, t.title || '(sin título)'), t.match ? el('span', { class: 'flag f-capture' }, 'coincide con el perfil') : null, el('div', { class: 'mono small' }, t.url)),
    el('button', { class: t.match ? 'primary' : '', onclick: async e => { e.preventDefault(); e.currentTarget.disabled = true; e.currentTarget.textContent = 'Capturando…'; await doCapture(t.id, r); d.close(); } }, '📷 Capturar')))
    : [el('p', { class: 'muted' }, 'No hay pestañas web abiertas.')]),
  r ? el('div', { class: 'btnrow' }, link((r.profile && r.profile.url) || r.profileUrl, '↗ Abrir el perfil en una pestaña nueva', { class: 'btnlink' })) : '');
  d.showModal();
}
async function doCapture(tabId, r) {
  const res = await bgMsg({ type: 'captureTab', tabId });
  if (!res.ok) { toast('No se pudo capturar: ' + res.error); return; }
  const cap = await loadCapture(res.id);
  if (cap) { registerCapture(cap); flushSession(); markStale('Hay capturas nuevas: vuelve a generar el informe.'); updateCounts(); refreshActivePanel(); }
  if (res.errors && res.errors.length) toast(res.errors.join(' · '));
  if (!cap) return;
  if (r) {
    const current = allResults().find(x => x.query === r.query && x.source === r.source) || r;
    const m = { r: current, q: state.session.queries.find(q => q.id === r.query), s: sourceById(r.source) };
    const urlOk = normProfileUrl(cap.url) === normProfileUrl((r.profile && r.profile.url) || r.profileUrl);
    const proposal = urlOk ? readCapture(cap, m) : { status: 'unknown', reason: 'La pestaña capturada no corresponde a la URL del perfil: valora tú el resultado.' };
    openVerdict(current, { capture: cap, proposal });
  } else {
    switchTab('man');
    toast(`Captura ${cap.id} recibida.`);
  }
}

/* ---------- Capturas: bandeja, almacenamiento y emparejamiento ---------- */
async function loadCapture(id) { return (await store.get('rhCap:' + id))['rhCap:' + id] || null; }
/* Bloqueo compartido con el service worker: ninguna captura que llegue durante la importación se pierde */
async function importInbox() {
  return withLock('rhInbox', async () => {
    const { rhInbox = [] } = await store.get('rhInbox');
    if (!rhInbox.length) return 0;
    let n = 0;
    for (const id of rhInbox) {
      const cap = await loadCapture(id);
      if (cap && !state.session.captures.some(c => c.id === id)) { registerCapture(cap); n++; }
    }
    if (n) await flushSession();
    await store.set({ rhInbox: [] });
    bgMsg({ type: 'updateBadge' });
    if (n) { markStale('Hay capturas nuevas: vuelve a generar el informe.'); updateCounts(); refreshActivePanel(); }
    return n;
  });
}

const CAP_STATUS = { nueva: 'Nueva · sin revisar', aplicada: 'Aplicada a un resultado', evidencia: 'Añadida como evidencia', descartada: 'Descartada' };
async function renderCaptures() {
  const box = $('#captures');
  const caps = state.session.captures.slice().reverse();
  if (!caps.length) { box.replaceChildren(el('p', { class: 'muted' }, 'Sin capturas. Usa el botón o el menú contextual de cualquier web («RASTRO HUELLA: añadir esta página…»).')); return; }
  box.replaceChildren(...caps.map(c => el('div', { class: 'capcard st-' + (c.status || 'nueva'), 'data-id': c.id },
    el('div', { class: 'capimg' }, el('div', { class: 'ph' }, c.sha256Img ? 'Cargando imagen…' : 'Sin imagen')),
    el('div', { class: 'capbody' },
      el('div', { class: 'caphead' }, el('b', {}, c.title || '(sin título)'), el('span', { class: 'flag f-capture' }, CAP_STATUS[c.status] || c.status), el('span', { class: 'muted small' }, ` ${c.id} · ${U.utc(c.ts)} · ${c.via || ''}`)),
      el('div', { class: 'mono small url' }, link(c.url, c.url)),
      c.selection ? el('blockquote', { class: 'small' }, c.selection.slice(0, 600)) : null,
      el('div', { class: 'small hashes' }, el('span', {}, 'SHA-256 HTML: ', el('code', {}, c.sha256Html || '—')), c.sha256Img ? el('span', {}, ' · imagen: ', el('code', {}, c.sha256Img)) : null,
        c.truncated ? el('span', { class: 'warnc' }, ' · HTML truncado') : null),
      (c.errors || []).length ? el('div', { class: 'warnc small' }, c.errors.join(' · ')) : null,
      (c.linked || []).length ? el('div', { class: 'small' }, 'Asociada a: ', c.linked.map(l => `${l.query} / ${(sourceById(l.source) || {}).name || l.source} (${VERDICT_LABEL[l.verdict] || l.verdict})`).join(', ')) : null,
      el('div', { class: 'capmatch' }, el('span', { class: 'muted small' }, 'Buscando coincidencias…')),
      el('div', { class: 'actions compact' },
        el('button', { class: 'mini', onclick: () => openFinding({ capture: c }) }, '+ Añadir como evidencia'),
        el('button', { class: 'mini ghost', onclick: () => downloadCapture(c, 'img') , disabled: !c.sha256Img }, '⬇ Imagen'),
        el('button', { class: 'mini ghost', onclick: () => downloadCapture(c, 'html') }, '⬇ HTML'),
        c.status === 'nueva' ? el('button', { class: 'mini ghost', onclick: () => { c.status = 'descartada'; persistSession(); renderCaptures(); updateCounts(); } }, 'Descartar') : null,
        el('button', { class: 'mini ghost danger', onclick: () => deleteCapture(c) }, 'Eliminar'))))));
  for (const c of caps) {
    const node = box.querySelector(`[data-id="${CSS.escape(c.id)}"]`);
    if (!node) continue;
    const full = await loadCapture(c.id);
    const imgBox = node.querySelector('.capimg');
    if (full && full.img) {
      const img = el('img', { src: full.img, alt: 'Captura ' + c.id, class: 'shot', title: 'Abrir a tamaño completo' });
      img.addEventListener('click', () => { const w = window.open(); if (w) { w.document.title = c.id; w.document.body.style.margin = '0'; w.document.body.append(Object.assign(w.document.createElement('img'), { src: full.img, style: 'max-width:100%' })); } });
      imgBox.replaceChildren(img);
    } else imgBox.replaceChildren(el('div', { class: 'ph' }, full ? 'Sin imagen' : 'Datos de la captura no disponibles en este navegador'));
    const mbox = node.querySelector('.capmatch');
    if (!full) { mbox.replaceChildren(); continue; }
    const matches = matchCapture(full).slice(0, 4);
    if (!matches.length) { mbox.replaceChildren(el('span', { class: 'muted small' }, 'No coincide con ningún perfil de la sesión: puedes añadirla como evidencia a una consulta.')); continue; }
    mbox.replaceChildren(...matches.map(m => {
      const prop = readCapture(full, m);
      const applied = m.r.captureId === c.id;
      return el('div', { class: 'mrow' },
        el('span', {}, 'Coincide con ', el('b', {}, m.r.name), ` · ${m.q.id} (${m.q.value}) · ahora ${STATUS_LABEL[m.r.status]}`),
        el('span', { class: 'st ' + prop.status }, 'lectura: ' + STATUS_LABEL[prop.status]),
        prop.profile && prop.profile.displayName ? el('span', { class: 'small' }, ` «${prop.profile.displayName}»`) : null,
        applied ? el('span', { class: 'done' }, '✓ aplicada') : el('button', { class: 'mini primary', onclick: () => openVerdict(m.r, { capture: full, proposal: prop }) }, 'Revisar y aplicar'));
    }));
  }
}
async function downloadCapture(c, kind) {
  const full = await loadCapture(c.id);
  if (!full) return toast('Datos de la captura no disponibles');
  if (kind === 'img' && full.img) download(`${c.id}_${slug(U.hostOf(c.url))}.jpg`, dataUrlBytes(full.img), 'image/jpeg');
  if (kind === 'html') download(`${c.id}_${slug(U.hostOf(c.url))}.html`, full.html || '', 'text/html;charset=utf-8');
}
async function deleteCapture(c) {
  if ((c.linked || []).length && !confirm('Esta captura respalda resultados de la sesión. Se conservarán sus hashes, pero se borrarán la imagen y el HTML. ¿Eliminar?')) return;
  if (!(c.linked || []).length && !confirm('¿Eliminar la captura (imagen y HTML)?')) return;
  await store.remove('rhCap:' + c.id);
  if (!(c.linked || []).length) state.session.captures = state.session.captures.filter(x => x.id !== c.id);
  else c.status = 'descartada';
  state.session.trace.push({ ts: new Date().toISOString(), query: '—', source: 'captura', tag: 'captura', method: 'CAPTURA', url: c.url, status: 'eliminada', ms: null, bytes: null, sha256: c.sha256Html, finalUrl: null, error: null, attempt: 1 });
  persistSession(); renderCaptures(); updateCounts();
}
const dataUrlBytes = d => Uint8Array.from(atob(String(d).split(',')[1] || ''), ch => ch.charCodeAt(0));

/* Diálogo de hallazgo manual (desde búsquedas manuales o capturas sin perfil asociado) */
let findCtx = null;
function openFinding(ctx = {}) {
  if (!state.session.queries.length) { toast('Lanza antes una consulta: el hallazgo se asocia a ella.'); return; }
  findCtx = ctx;
  const sel = $('#fdQuery');
  sel.replaceChildren(...state.session.queries.map(q => el('option', { value: q.id }, `${q.id} · ${q.value}`)));
  sel.value = ctx.qid || state.session.queries[state.session.queries.length - 1].id;
  $('#fdSub').textContent = ctx.capture ? `Captura ${ctx.capture.id} · ${ctx.capture.url}` : ctx.name ? `Búsqueda manual: ${ctx.name}` : '';
  $('#fdTitle').value = ctx.capture ? (U.urlToHandle(ctx.capture.url) || {}).platform || U.hostOf(ctx.capture.url) || '' : '';
  $('#fdUrl').value = ctx.capture ? ctx.capture.url : '';
  $('#fdNote').value = ctx.capture && ctx.capture.selection ? ctx.capture.selection : '';
  $('#findDlg').returnValue = '';
  $('#findDlg').showModal();
}
function bindFindingDialog() {
  const d = $('#findDlg');
  d.addEventListener('close', async () => {
    const ctx = findCtx; findCtx = null;
    if (d.returnValue !== 'save' || !ctx) return;
    try {
      const full = ctx.capture ? await loadCapture(ctx.capture.id) || ctx.capture : null;
      addManualFinding($('#fdQuery').value, { title: $('#fdTitle').value.trim(), platform: $('#fdTitle').value.trim(), url: $('#fdUrl').value.trim(), note: $('#fdNote').value.trim(),
        via: ctx.capture ? 'Captura de página aportada' : ctx.name ? `Búsqueda manual «${ctx.name}»` : 'Hallazgo manual', capture: full });
      if (ctx.name) setManualCheck(ctx.qid, ctx.name, ctx.url, 'con_hallazgo');
      afterChange();
      toast('Hallazgo añadido a la sesión (Resultados → Inteligencia).');
    } catch (e) { toast(e.message || String(e)); }
  });
}

/* Búsquedas manuales: enlaces con estado (pendiente / abierto / sin resultados / con hallazgo) */
function renderManual() {
  const box = $('#manual');
  box.replaceChildren();
  const seen = new Set();
  [...state.session.queries].reverse().forEach(q => {
    const k = q.type + ':' + q.value;
    if (seen.has(k)) return;
    seen.add(k);
    const items = (MANUAL_PIVOTS[q.type] || []).map(([name, fn, note]) => ({ name, url: fn(q.value), note }));
    const done = items.filter(i => { const c = manualCheck(q.id, i.name); return c && c.status !== 'pendiente' && c.status !== 'abierto'; }).length;
    box.append(el('div', { class: 'mq' }, el('h3', {}, `${q.id} · ${q.value}`, el('span', { class: 'muted' }, ` — ${done}/${items.length} revisadas`)),
      el('div', { class: 'mgrid' }, items.map(i => {
        const c = manualCheck(q.id, i.name);
        const st = c ? c.status : 'pendiente';
        return el('div', { class: 'mcard ms-' + st },
          el('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer', onclick: () => { setManualCheck(q.id, i.name, i.url, 'abierto'); setTimeout(renderManual, 50); } },
            i.name, i.note ? el('span', { class: 'flag' }, i.note) : null, el('small', {}, i.url)),
          el('div', { class: 'mfoot' }, el('span', { class: 'mstate' }, MANUAL_STATUS[st]),
            el('button', { class: 'mini ghost', title: 'Marcar como revisada sin resultados', onclick: () => { setManualCheck(q.id, i.name, i.url, 'sin_resultado'); renderManual(); } }, '✓ Sin resultados'),
            el('button', { class: 'mini', title: 'Añadir lo encontrado a la sesión', onclick: () => openFinding({ qid: q.id, name: i.name, url: i.url }) }, '+ Hallazgo')));
      }))));
  });
  if (!box.children.length) box.append(el('p', { class: 'muted' }, 'Lanza una búsqueda para generar los enlaces.'));
}

function renderTrace() {
  const tb = $('#trace tbody');
  const rows = state.session.trace.slice(-1000).reverse();
  tb.replaceChildren(...rows.map(t => el('tr', { class: t.tag ? 'tag-' + t.tag : null },
    el('td', { class: 'mono' }, t.ts.replace('T', ' ').slice(0, 19)), el('td', { class: 'mono' }, t.query), el('td', {}, t.source),
    el('td', {}, t.tag || 'consulta', t.attempt > 1 ? ' (reintento)' : ''), el('td', { class: 'mono' }, t.method),
    el('td', { class: 'mono url' }, t.url, t.finalUrl ? el('div', { class: 'muted' }, '⇒ ' + t.finalUrl) : null),
    el('td', { class: 'mono' }, t.status ?? '—'), el('td', { class: 'mono' }, t.ms ?? ''), el('td', { class: 'mono' }, t.bytes ?? ''),
    el('td', { class: 'mono hash', title: t.sha256 || '' }, t.sha256 ? t.sha256.slice(0, 16) + '…' : ''), el('td', {}, t.error || ''))));
  $('#traceNote').textContent = state.session.trace.length > 1000 ? `Mostrando las últimas 1.000 de ${state.session.trace.length} peticiones (el informe las incluye todas).` : '';
}

/* ---------- Fotos ---------- */
const photoDone = new Map();      // url → {sha256, bytes, type, ts, status}
const REVERSE = [
  ['Lens', u => `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(u)}`],
  ['Yandex', u => `https://yandex.com/images/search?rpt=imageview&url=${encodeURIComponent(u)}`],
  ['Bing', u => `https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:${encodeURIComponent(u)}`],
  ['TinEye', u => `https://tineye.com/search?url=${encodeURIComponent(u)}`]
];
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg' };
const slug = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'x';

async function fetchPhoto(item, signal) {
  const req = createRequester({ trace: state.session.trace, timeout: Math.max(state.settings.timeout, 15000), signal: signal || new AbortController().signal, cooldowns: hostCooldowns });
  let resp = null, used = item.hi;
  try { resp = await req(item.result.source, item.result.query, 'foto').req(item.hi, { as: 'blob', noRetry: true }); } catch { resp = null; }
  if ((!resp || resp.status !== 200 || !/^image\//.test(resp.type)) && item.hi !== item.url) {
    used = item.url;
    resp = await req(item.result.source, item.result.query, 'foto').req(item.url, { as: 'blob', noRetry: true });
  }
  if (!resp || resp.status !== 200 || !/^image\//.test(resp.type)) throw new Error(`HTTP ${resp ? resp.status : '—'}${resp && resp.type ? ' · ' + resp.type : ''}`);
  const type = resp.type.split(';')[0].trim();
  const info = { sha256: resp.sha256, bytes: resp.bytes, type, ts: resp.ts, url: used };
  photoDone.set(item.url, info);
  if (item.kind === 'perfil' && !item.result.avatarSha256 && used === item.url) item.result.avatarSha256 = resp.sha256;
  return info;
}
function photoName(item, info) {
  const q = item.query ? `${item.query.id}_${slug(item.query.value)}` : slug(item.result.query);
  return `${q}_${slug(item.result.source)}_${item.kind}_${info.sha256.slice(0, 12)}.${EXT[info.type] || 'img'}`;
}
async function downloadPhoto(item, btn) {
  btn.disabled = true; btn.textContent = 'Descargando…';
  try {
    const info = await fetchPhoto(item);
    download(photoName(item, info), info.bytes, info.type);
    persistSession(); updateCounts();
    toast('Foto descargada · SHA-256 ' + info.sha256.slice(0, 16) + '…');
  } catch (e) { toast('No se pudo descargar la foto: ' + (e.message || e)); }
  finally { renderPhotos(); }
}

/* Descarga las fotos de la sesión y devuelve ficheros + manifiesto (compartido por el ZIP de fotos y el paquete completo) */
async function collectPhotos(onProgress) {
  const items = photoItems().filter(i => !i.external);
  const files = [], rows = [['fichero', 'consulta', 'identificador', 'fuente', 'tipo', 'nombre_mostrado', 'url_perfil', 'url_imagen', 'bytes', 'mime', 'sha256', 'descarga_utc', 'tambien_en']];
  const failed = [];
  let n = 0;
  for (const item of items) {
    onProgress && onProgress(++n, items.length);
    try {
      const info = await fetchPhoto(item);
      const name = photoName(item, info);
      files.push({ name: 'fotos/' + name, bytes: info.bytes, date: new Date(info.ts) });
      const p = item.result.profile || {};
      rows.push([name, item.result.query, item.query ? item.query.value : '', item.result.name, item.kind, p.displayName || '', p.url || item.result.profileUrl || '', info.url, info.bytes.length, info.type, info.sha256, info.ts, item.alsoIn.join(' | ')]);
    } catch (e) { failed.push(`${item.result.name} (${item.kind}): ${e.message || e}`); }
  }
  return { items, files, rows, failed, manifest: rows.map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n' };
}
async function downloadAllPhotos() {
  if (!photoItems().filter(i => !i.external).length) { toast('No hay fotos de fuentes consultadas por RASTRO.'); return; }
  if (state.running) { toast('Espera a que termine la búsqueda en curso.'); return; }
  const btn = $('#fotZip'); btn.disabled = true;
  const { files, failed, manifest } = await collectPhotos((n, t) => { $('#fotStatus').textContent = `Descargando ${n}/${t}…`; });
  if (!files.length) { $('#fotStatus').textContent = 'No se pudo descargar ninguna foto. ' + failed.join(' · '); btn.disabled = false; return; }
  const generated = new Date().toISOString();
  const manifestHash = await U.sha256(manifest);
  const readme = [`RASTRO · HUELLA ${U.VERSION} — fotos de perfil`, `Sesión: ${state.session.id}`, `Expediente: ${$('#exp').value.trim() || '—'}`,
    `Generado (UTC): ${generated}`, `Ficheros: ${files.length}`, `SHA-256 de manifiesto.csv: ${manifestHash}`,
    failed.length ? `No descargadas: ${failed.join(' | ')}` : 'Todas las fotos solicitadas se descargaron.',
    '', 'Cada fichero lleva en el nombre los 12 primeros caracteres de su SHA-256; el hash completo figura en manifiesto.csv.',
    'Una foto de perfil es un indicio: puede ser genérica, copiada o de otra persona.'].join('\r\n') + '\r\n';
  const zip = zipStore([{ name: 'manifiesto.csv', bytes: '﻿' + manifest }, { name: 'LEEME.txt', bytes: readme }, ...files]);
  const zipHash = await U.sha256(zip);
  const exp = slug($('#exp').value.trim() || 'sin-expediente');
  download(`RASTRO-HUELLA_${exp}_fotos_${generated.replace(/[-:]/g, '').slice(0, 15)}Z.zip`, zip, 'application/zip');
  $('#fotStatus').textContent = `ZIP generado: ${files.length} fotos${failed.length ? `, ${failed.length} fallidas` : ''}. SHA-256 del ZIP: ${zipHash}`;
  btn.disabled = false;
  persistSession(); updateCounts(); renderPhotos();
}
function renderPhotos() {
  const box = $('#photos');
  const items = photoItems();
  if (!items.length) { box.replaceChildren(el('p', { class: 'muted' }, 'Sin fotos todavía. Aparecen al encontrar perfiles con foto o portada.')); return; }
  box.replaceChildren(el('div', { class: 'pgrid' }, items.map(item => {
    const r = item.result, p = r.profile || {}, done = photoDone.get(item.url);
    const sha = (done && done.sha256) || item.sha256;
    let visual;
    if (!state.settings.avatars) visual = el('div', { class: 'ph' }, 'Carga de imágenes desactivada («Cargar avatares»)');
    else if (item.external) {
      visual = el('div', { class: 'ph' }, el('button', { class: 'mini', onclick: e => { const img = avatarImg(item.url, 'pimg'); if (img) e.currentTarget.parentElement.replaceWith(img); } }, 'Mostrar (foto de proveedor externo)'));
    } else visual = (item.kind === 'perfil' && r.avatarLocal ? avatarImg(item.url, 'pimg', r.avatarLocal) : avatarImg(item.hi, 'pimg')) || el('div', { class: 'ph' }, 'Sin vista previa');
    if (visual && visual.tagName === 'IMG' && item.hi !== item.url) visual.addEventListener('error', () => { const alt = avatarImg(item.url, 'pimg'); if (alt) box.querySelector(`[data-k="${CSS.escape(item.key)}"] .ph-slot`)?.append(alt); }, { once: true });
    return el('figure', { class: 'pcard ' + item.kind, 'data-k': item.key, style: 'margin:0' },
      el('div', { class: 'ph-slot' }, visual),
      el('b', {}, `${r.name}`, el('span', { class: 'flag' }, item.kind), r.viaTab ? el('span', { class: 'flag' }, 'pestaña') : null, item.external ? el('span', { class: 'flag' }, 'externa') : null),
      p.displayName ? el('div', {}, p.displayName) : null,
      el('div', { class: 'pmeta' }, `${r.query}${item.query ? ' · ' + item.query.value : ''}${item.alsoIn.length ? ' · también en ' + item.alsoIn.join(', ') : ''}`),
      sha ? el('code', { title: 'SHA-256 de la imagen descargada' }, sha) : null,
      el('div', { class: 'plinks' },
        link(item.hi, 'Abrir original'),
        item.external ? null : el('button', { class: 'mini', onclick: e => downloadPhoto(item, e.currentTarget) }, done ? 'Descargar de nuevo' : 'Descargar'),
        el('button', { class: 'mini ghost', title: 'Copiar URL de la imagen', onclick: () => copy(item.hi) }, '⧉')),
      el('div', { class: 'plinks' }, el('span', { class: 'muted' }, 'Búsqueda inversa:'), REVERSE.map(([n, f]) => link(f(item.hi), n))));
  })));
}

/* ---------- Fuentes ---------- */
const HEALTH_LABEL = { found: '✓ Responde', info: '✓ Responde', notfound: '· No encontrado', unknown: '⚠ Requiere acción', na: 'No aplica' };
let health = null;
function renderSources() {
  const tb = $('#sources tbody');
  const rows = [...SOURCES_USER.map(s => ['Usuario', s]), ...SOURCES_EMAIL.map(s => ['Correo', s])];
  tb.replaceChildren(...rows.map(([type, s]) => {
    const cb = el('input', { type: 'checkbox', 'aria-label': 'Activar ' + s.name });
    cb.checked = !state.settings.disabled.includes(s.id);
    cb.addEventListener('change', () => {
      state.settings.disabled = state.settings.disabled.filter(x => x !== s.id);
      if (!cb.checked) state.settings.disabled.push(s.id);
      saveSettings();
      cb.closest('tr').classList.toggle('src-off', !sourceEnabled(s));
      updateSourceCount();
    });
    const hrow = (health && health.rows || []).find(x => x.id === s.id);
    return el('tr', { class: sourceEnabled(s) ? null : 'src-off' }, el('td', {}, cb), el('td', {}, el('b', {}, s.name), s.third ? el('span', { class: 'flag' }, 'tercero') : null, s.leaks ? el('span', { class: 'flag f-third' }, 'filtraciones') : null, s.control !== false ? el('span', { class: 'flag' }, 'control') : null, s.google ? el('span', { class: 'flag' }, 'sesión Google') : null,
      s.siteTab ? el('span', { class: 'flag f-tab' }, 'dentro de la plataforma') : null, s.mentions ? el('span', { class: 'flag f-tab' }, 'buscadores') : null, s.needsKey ? el('span', { class: 'flag f-capture' }, 'clave ' + s.needsKey.toUpperCase()) : null,
      s.tabOnly || s.tabPreferred ? el('span', { class: 'flag' }, 'pestaña') : null),
      el('td', {}, type), el('td', {}, s.cat), el('td', {}, REL_LABEL[s.reliability] || s.reliability),
      el('td', { class: 'health' }, hrow ? el('span', { class: 'hs hs-' + hrow.status, title: hrow.reason || '' }, HEALTH_LABEL[hrow.status] || hrow.status) : el('span', { class: 'muted' }, '—')),
      el('td', {}, s.method), el('td', { class: 'mono url' }, s.endpoint));
  }));
  updateSourceCount();
}
function updateSourceCount() {
  const on = allSources().filter(sourceEnabled).length;
  const mode = $('#scope').value;
  const n = SOURCES_USER.filter(s => sourceEnabled(s) && inScope(s, mode)).length;
  const email = SOURCES_EMAIL.filter(sourceEnabled).length;
  $('#coverage').textContent = mode === 'all' ? `${n} por alias · ${email} por correo` : `${n} por alias · sin pivotes`;
  $('#coverage').classList.toggle('warn', !n);
  $('#srcCount').textContent = `${on} de ${allSources().length} fuentes activas`;
}

/* ---------- Historial ---------- */
async function saveHistory(q) {
  const h = (await store.get('rhHistory')).rhHistory || [];
  const c = countResults(q.results);
  h.unshift({ ts: q.started, type: q.type, value: q.value, exp: q.expediente, found: c.found, total: q.results.length });
  await store.set({ rhHistory: h.slice(0, 500) });
}
async function renderHistory() {
  renderSessions();
  const tb = $('#history tbody');
  const h = (await store.get('rhHistory')).rhHistory || [];
  if (!h.length) { tb.replaceChildren(el('tr', {}, el('td', { colspan: 6, class: 'muted' }, 'Sin consultas guardadas.'))); return; }
  tb.replaceChildren(...h.map(x => el('tr', {},
    el('td', { class: 'mono' }, x.ts.replace('T', ' ').slice(0, 19)), el('td', {}, x.type === 'email' ? 'correo' : 'usuario'),
    el('td', { class: 'mono' }, x.value), el('td', {}, x.exp || '—'), el('td', { class: 'mono' }, `${x.found}/${x.total}`),
    el('td', {}, el('button', { class: 'ghost', onclick: () => { if (x.exp) $('#exp').value = x.exp; searchOne(x.type, x.value, 'Repetida desde historial'); } }, 'Repetir')))));
}

/* ---------- Informe ---------- */
async function captureImages() {
  const out = {};
  if (!$('#rShots').checked) return out;
  for (const c of state.session.captures) {
    if (c.status === 'descartada') continue;
    const full = await loadCapture(c.id);
    if (full && full.img) out[c.id] = full.img;
  }
  return out;
}
async function avatarImages() {
  const out = {};
  for (const r of allResults()) if (r.status === 'found' && r.avatarLocal && !out[r.avatarLocal]) { const d = await loadImage(r.avatarLocal); if (d) out[r.avatarLocal] = d; }
  return out;
}
async function generateReport() {
  if (!state.session.queries.length && !state.session.captures.length) { toast('No hay consultas en la sesión.'); return null; }
  const generated = new Date().toISOString();
  const fields = { exp: $('#rExp').value.trim() || $('#exp').value.trim(), agent: $('#rAgent').value.trim(), notes: $('#rNotes').value.trim() };
  store.set({ rhLastAgent: fields.agent });
  const annex = $('#rAnnex').checked;
  const traceCsv = buildCsvTrace();
  fields.traceHash = await U.sha256(traceCsv);
  const body = buildTxt(generated, fields, annex);
  const hash = await U.sha256(body);
  state.report = { generated, fields, hash, annex, traceCsv, txt: body + `SHA-256: ${hash}\n`, captureImgs: await captureImages(), avatarImgs: await avatarImages() };
  state.report.html = buildHtml(state.report);
  $('#rHash').textContent = hash;
  $('#rHashBox').hidden = false;
  $('#rPreview').textContent = state.report.txt;
  $('#rState').textContent = `Generado ${U.utc(generated)}`;
  $('#rEvid').disabled = !allResults().some(r => r.evidence);
  return state.report;
}
function fileBase() {
  const exp = (state.report.fields.exp || 'sin-expediente').replace(/[^\w.-]+/g, '_').slice(0, 40);
  return `RASTRO-HUELLA_${exp}_${state.report.generated.replace(/[-:]/g, '').slice(0, 15)}Z`;
}
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function withReport(fn) {
  return () => {
    if (!state.report) { toast('Genera el informe primero.'); return; }
    if (state.report.stale) toast('Aviso: la sesión ha cambiado desde que se generó el informe.');
    fn();
  };
}
function summaryText() {
  const c = countResults(allResults());
  const res = allResults();
  return [`RASTRO · HUELLA — ${state.report.fields.exp || state.session.id}`,
    `Consultas: ${state.session.queries.map(q => q.value).join(', ')}`,
    `Encontrados: ${c.found} · Inteligencia: ${c.info || 0} · Requieren acción: ${c.unknown}`,
    ...res.filter(r => r.status === 'found').map(r => `- ${r.name}${r.confidence ? ' [' + CONF_LABEL[r.confidence] + ']' : ''}: ${(r.profile && r.profile.url) || r.profileUrl || ''}${r.manualVerdict ? ' (comprobación manual)' : ''}`),
    ...res.filter(r => r.status === 'info' && r.leak).map(r => `- ${r.name}: ${(r.profile && r.profile.displayName) || ''}`),
    `SHA-256 informe: ${state.report.hash}`].join('\n');
}

/* Paquete completo: informe, CSV, evidencias, capturas, fotos opcionales y manifiesto con hashes */
async function exportPackage() {
  if (state.running) return toast('Espera a que termine la búsqueda en curso.');
  const btn = $('#rZip');
  btn.disabled = true;
  const st = $('#rZipState');
  try {
    if (!state.report || state.report.stale) { st.textContent = 'Generando informe…'; if (!await generateReport()) return; }
    const R = state.report;
    const base = fileBase();
    const date = new Date(R.generated);
    const files = [
      { name: `${base}.txt`, bytes: R.txt }, { name: `${base}.html`, bytes: R.html }, { name: `${base}.json`, bytes: buildJson(R) },
      { name: `${base}_resumen.csv`, bytes: buildCsvSummary(allResults()) },
      { name: `${base}_entidades.csv`, bytes: buildCsvEntities() }, { name: `${base}_relaciones.csv`, bytes: buildCsvRelations() },
      { name: `${base}_trazabilidad.csv`, bytes: R.traceCsv }, { name: `${base}_comprobaciones_manuales.csv`, bytes: buildCsvManual() }
    ];
    if (allResults().some(r => r.evidence)) files.push({ name: `${base}_evidencias.json`, bytes: buildEvidence(R) });
    if (state.session.captures.length) {
      files.push({ name: 'capturas/capturas.csv', bytes: buildCsvCaptures() });
      let i = 0;
      for (const c of state.session.captures) {
        st.textContent = `Añadiendo capturas ${++i}/${state.session.captures.length}…`;
        const full = await loadCapture(c.id);
        if (!full) continue;
        if (full.img) files.push({ name: `capturas/${c.id}.jpg`, bytes: dataUrlBytes(full.img), date: new Date(c.ts) });
        if (full.html) files.push({ name: `capturas/${c.id}.html`, bytes: full.html, date: new Date(c.ts) });
        if (full.selection) files.push({ name: `capturas/${c.id}_seleccion.txt`, bytes: full.selection, date: new Date(c.ts) });
      }
    }
    const localAv = allResults().filter(r => r.status === 'found' && r.avatarLocal);
    const seenAv = new Set();
    for (const r of localAv) {
      if (seenAv.has(r.avatarLocal)) continue;
      seenAv.add(r.avatarLocal);
      const d = await loadImage(r.avatarLocal);
      if (!d) continue;
      const ext = EXT[(d.match(/^data:([^;]+)/) || [])[1]] || 'img';
      files.push({ name: `fotos_perfil/${r.query}_${slug(r.source)}_${r.avatarLocal.slice(0, 12)}.${ext}`, bytes: dataUrlBytes(d), date: new Date(r.ts || R.generated) });
    }
    let photoNote = `Fotos de perfil: ${seenAv.size} copias locales guardadas al encontrar los perfiles (fotos_perfil/)` + ($('#rZipPhotos').checked ? '' : '; portadas y fotos adicionales no incluidas (actívalo en «Incluir fotos de perfil»).');
    if ($('#rZipPhotos').checked) {
      const ph = await collectPhotos((n, t) => { st.textContent = `Descargando fotos ${n}/${t}…`; });
      files.push(...ph.files, { name: 'fotos/manifiesto_fotos.csv', bytes: '﻿' + ph.manifest });
      photoNote += ` Descarga adicional: ${ph.files.length} imágenes${ph.failed.length ? `, ${ph.failed.length} fallidas (${ph.failed.join(' | ')})` : ''}.`;
      persistSession();
    }
    st.textContent = 'Calculando hashes…';
    const te = new TextEncoder();
    const rows = [['fichero', 'bytes', 'sha256']];
    for (const f of files) {
      const b = typeof f.bytes === 'string' ? te.encode(f.bytes) : f.bytes;
      f.bytes = b; f.date = f.date || date;
      rows.push([f.name, b.length, await U.sha256(b)]);
    }
    const manifest = '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
    const manifestHash = await U.sha256(manifest);
    const readme = [`RASTRO · HUELLA ${U.VERSION} — paquete de resultados`, `Expediente: ${R.fields.exp || '—'}`, `Agente/TIP: ${R.fields.agent || '—'}`, `Sesión: ${state.session.id}`,
      `Informe generado (UTC): ${R.generated}`, `Paquete generado (UTC): ${new Date().toISOString()}`, `SHA-256 del informe TXT: ${R.hash}`, `SHA-256 de MANIFIESTO.csv: ${manifestHash}`,
      `Ficheros: ${files.length}`, photoNote, '',
      'Contenido:', '- Informe TXT (con su propio hash en la última línea), HTML y JSON.', '- CSV de entidades, relaciones, trazabilidad y comprobaciones manuales (separador «;», UTF-8).',
      '- evidencias.json: respuestas originales de los positivos de esta sesión.', '- capturas/: imagen visible (JPEG) y HTML renderizado de cada captura aportada, con capturas.csv.',
      '- MANIFIESTO.csv: SHA-256 de cada fichero del paquete.', '', 'Una coincidencia de alias es un indicio y no acredita por sí sola la identidad del titular.'].join('\r\n') + '\r\n';
    const zip = zipStore([{ name: 'LEEME.txt', bytes: readme, date }, { name: 'MANIFIESTO.csv', bytes: manifest, date }, ...files]);
    const zipHash = await U.sha256(zip);
    download(`${base}_paquete.zip`, zip, 'application/zip');
    st.textContent = `Paquete descargado: ${files.length + 2} ficheros. SHA-256 del ZIP: ${zipHash}`;
  } catch (e) {
    st.textContent = 'No se pudo generar el paquete: ' + (e.message || e);
  } finally { btn.disabled = false; }
}

/* ---------- Sesión ---------- */
async function resetSession() {
  if (state.running) return;
  if ((state.session.queries.length || state.session.captures.length) && !confirm('¿Borrar los resultados, capturas y fotos de esta sesión y empezar otra? Genera antes el informe o el paquete si lo necesitas. Para conservarla, cancela y abre otra consola desde el icono de la extensión.')) return;
  const old = serializeSession();
  state.session = newSession();
  await claimSession(state.session.id);
  try { forgetImages(await deleteSession(old.id, { current: old })); }
  catch (e) { toast('No se pudieron borrar los datos guardados: ' + (e.message || e)); }
  syncQueryFilter();
  clearFilters();
  state.report = null;
  $('#results').replaceChildren();
  $('#empty').hidden = false;
  $('#rHashBox').hidden = true;
  $('#rExp').value = $('#rNotes').value = $('#q').value = $('#exp').value = '';
  store.remove('rhLastExp');
  showDetected();
  $('#rPreview').textContent = 'Genera el informe para verlo aquí.';
  $('#rState').textContent = '';
  setProgress(0, 0, '');
  updateCounts();
  refreshActivePanel();
  scheduleTable();
}

const sessionSummary = s => {
  const n = (s.queries || []).length, c = (s.captures || []).length;
  const exp = [...new Set((s.queries || []).map(q => q.expediente).filter(Boolean))].join(', ');
  const vals = (s.queries || []).map(q => q.value);
  return `${exp ? exp + ' · ' : ''}${n} consulta${n !== 1 ? 's' : ''}${c ? `, ${c} captura${c !== 1 ? 's' : ''}` : ''}${vals.length ? ' · ' + vals.slice(0, 4).join(', ') + (vals.length > 4 ? '…' : '') : ''} · guardada ${U.utc(s.saved)}`;
};

/* Abre una sesión guardada. La que hubiera en la consola queda guardada aparte. */
async function openSession(id) {
  if (state.running) { toast('Espera a que termine la búsqueda en curso.'); return false; }
  if (id === state.session.id) return false;
  await flushSession();
  const saved = await getSession(id);
  if (!saved) { toast('Esa sesión ya no está guardada.'); return false; }
  if (!await claimSession(id)) { toast('Esa sesión está abierta en otra consola.'); return false; }
  if (state.running) { await claimSession(state.session.id); toast('Espera a que termine la búsqueda en curso.'); return false; }
  const prev = state.session;
  restoreSession(saved);
  if (!prev.queries.length && prev.captures.length) {      // capturas recibidas antes de recuperar: pasan a esta sesión
    prev.captures.forEach(c => { if (!state.session.captures.some(x => x.id === c.id)) state.session.captures.push(c); });
    await flushSession();
    try { await deleteSession(prev.id, { keepData: true }); } catch { /* */ }
  }
  const exp = [...state.session.queries].reverse().map(q => q.expediente).find(Boolean) || '';
  $('#exp').value = $('#rExp').value = exp;
  $('#rHashBox').hidden = true;
  $('#rPreview').textContent = 'Genera el informe para verlo aquí.';
  $('#rState').textContent = '';
  photoDone.clear();
  syncQueryFilter(true);
  computeConfidence(); renderAllResults(); updateCounts(); refreshActivePanel(); flushSession();
  $('#restoreBanner')?.remove();
  const cutShort = state.session.queries.filter(q => q.interrupted).length;
  toast('Sesión recuperada (las respuestas originales para evidencias no se conservan).' + (cutShort ? ` ${cutShort} consulta${cutShort > 1 ? 's' : ''} quedó a medias: revisa «No consultada».` : ''));
  return true;
}
async function removeSession(s) {
  if ((await liveSessions()).has(s.id)) { toast('Esa sesión está abierta en otra consola.'); return false; }
  if (!confirm(`¿Eliminar la sesión ${s.id} con sus capturas y fotos? No se puede deshacer.`)) return false;
  try { forgetImages(await deleteSession(s.id)); toast('Sesión eliminada.'); return true; }
  catch (e) { toast('No se pudo eliminar: ' + (e.message || e)); return false; }
}

async function offerRestore() {
  let list = [];
  try {
    const live = await liveSessions();
    list = (await listSessions()).filter(s => s.id !== state.session.id && !live.has(s.id));
  } catch { return; }
  if (!list.length) return;
  const s = list[0];
  const banner = el('div', { class: 'banner', role: 'alert', id: 'restoreBanner' },
    el('span', {}, `Última sesión guardada (${s.id}): ${sessionSummary(s)}.`),
    el('button', { class: 'primary', onclick: () => openSession(s.id) }, 'Recuperar'),
    el('button', { class: 'ghost', onclick: async () => { if (await removeSession(s)) { banner.remove(); refreshActivePanel(); offerRestore(); } } }, 'Eliminar'),
    list.length > 1 ? el('button', { class: 'ghost', onclick: () => switchTab('his') }, `Ver las ${list.length} guardadas`) : null,
    el('button', { class: 'ghost', title: 'Sigue guardada en Historial', onclick: () => banner.remove() }, 'Ahora no'));
  $('#restoreBanner')?.remove();
  $('.searchbar').prepend(banner);
}

async function renderSessions() {
  const box = $('#sessions');
  let list, live;
  try { live = await liveSessions(); list = await listSessions(); }
  catch (e) { box.replaceChildren(el('p', { class: 'muted' }, 'No se pudieron leer las sesiones: ' + (e.message || e))); return; }
  if (!list.length) { box.replaceChildren(el('p', { class: 'muted' }, 'No hay sesiones guardadas.')); return; }
  box.replaceChildren(...list.map(s => el('div', { class: 'prow' },
    el('span', { class: 'pv mono' }, s.id), el('span', { class: 'pvia' }, sessionSummary(s)),
    s.id === state.session.id ? el('span', { class: 'done' }, '✓ actual')
      : live.has(s.id) ? el('span', { class: 'muted' }, 'abierta en otra consola')
        : [el('button', { onclick: () => openSession(s.id) }, 'Abrir'), el('button', { class: 'ghost danger', onclick: async () => { if (await removeSession(s)) renderSessions(); } }, 'Eliminar')])));
}
async function cleanOrphans() {
  if (state.running) return toast('Espera a que termine la búsqueda en curso.');
  if ([...await liveSessions()].some(id => id !== state.session.id)) return toast('Cierra antes las demás consolas de RASTRO HUELLA.');
  if (!confirm('Se borrarán las capturas y fotos que no pertenecen a ninguna sesión guardada. ¿Continuar?')) return;
  try {
    await flushSession();
    const keys = await sweepOrphans(serializeSession());
    forgetImages(keys);
    toast(keys.length ? `${keys.length} elementos sin sesión borrados.` : 'No había datos sin sesión.');
    renderSessions();
  } catch (e) { toast('No se pudo limpiar: ' + (e.message || e)); }
}

let providerController = null;
async function recordProvider(email, rows, provenance, hash, response = null) {
  const ts = new Date().toISOString();
  let q = state.session.queries.find(q => q.type === 'email' && q.value.toLowerCase() === email.toLowerCase());
  if (!q) { q = { id: 'Q' + (state.session.queries.length + 1), type: 'email', value: email, origin: provenance, started: ts, finished: ts, results: [] }; state.session.queries.push(q); }
  let added = 0;
  rows.forEach((row, index) => {
    const source = 'external-' + hash.slice(0, 16) + '-' + index;
    if (q.results.some(r => r.source === source)) return;
    q.results.push({
      source, name: row.name + ' · externo', cat: 'Proveedor externo', status: 'info', query: q.id, third: true, ts,
      evidenceType: row.negative ? 'Ausencia declarada por proveedor' : 'Hallazgo externo no verificado', basis: provenance + '. ' + row.reason,
      responseSha256: hash, profile: row.negative ? { bio: row.reason } : row.profile,
      proofs: [{ url: response?.url || null, sha256: hash, ts, detail: provenance }],
      provenance: { provider: 'OSINT Industries', mode: response ? 'api' : 'import', input: email, module: row.name },
      reason: row.reason
    }); added++;
  });
  if (state.report) state.report.stale = true;
  persistSession(); renderAllResults(); updateCounts(); $('#empty').hidden = true;
  return added;
}
function bindEnrichment() {
  $('#providerStop').addEventListener('click', () => providerController?.abort());
  $('#providerForm').addEventListener('submit', async event => {
    event.preventDefault(); if (state.running) return toast('Hay una consulta en curso');
    const email = $('#providerEmail').value.trim(), key = $('#providerKey').value;
    if (!U.isEmail(email) || !key.trim()) return toast('Introduce correo y clave válidos');
    const button = event.currentTarget.querySelector('button[type=submit]');
    providerController = new AbortController(); state.controller = providerController;
    setBusy(true); button.disabled = true; $('#providerStop').disabled = false; $('#providerImport').disabled = true;
    $('#providerStatus').textContent = 'Consultando proveedor externo… puede tardar hasta 70 segundos.';
    const trace = [];
    try {
      const ctx = createRequester({ trace, timeout: 70000, signal: providerController.signal })('osint-industries', 'externa');
      const { rows, response } = await requestProvider(email, key, ctx);
      const added = await recordProvider(email, rows, 'Respuesta API de OSINT Industries; no contrastada por RASTRO', response.sha256, response);
      const q = state.session.queries.find(q => q.type === 'email' && q.value.toLowerCase() === email.toLowerCase());
      trace.forEach(t => t.query = q.id);
      $('#providerStatus').textContent = `${rows.length} módulos recibidos; ${added} registros añadidos. Consulta Resultados → Inteligencia o Todos. La ausencia de un módulo no demuestra ausencia de cuenta.`;
    } catch (e) { $('#providerStatus').textContent = providerController.signal.aborted ? 'Espera detenida. El proveedor puede haber procesado o cobrado la consulta.' : String(e.message || e); }
    finally { state.session.trace.push(...trace); persistSession(); $('#providerKey').value = ''; setBusy(false); button.disabled = false; $('#providerStop').disabled = true; $('#providerImport').disabled = false; providerController = null; }
  });
  $('#providerImport').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file) return;
    if (state.running) { event.target.value = ''; return toast('Espera a que termine la consulta'); }
    const email = $('#providerEmail').value.trim();
    if (!U.isEmail(email)) { event.target.value = ''; return toast('Indica primero el correo al que corresponde el JSON'); }
    if (file.size > 5 * 1024 * 1024) { event.target.value = ''; return toast('El archivo supera 5 MB'); }
    setBusy(true);
    try {
      const raw = await file.text(), rows = providerRows(JSON.parse(raw)), hash = await U.sha256(raw);
      const added = await recordProvider(email, rows, 'Importación declarada por el investigador; asociación al correo no verificada', hash);
      $('#providerStatus').textContent = `Importación local: ${rows.length} módulos, ${added} registros nuevos. SHA-256 del archivo: ${hash}`;
    } catch (e) { toast('No se pudo importar: ' + e.message); }
    finally { setBusy(false); event.target.value = ''; }
  });
}

/* ---------- Arranque ---------- */
async function init() {
  $('#ver').textContent = 'v' + U.VERSION;
  try { chrome.runtime.sendMessage({ type: 'ensureRules' }); } catch { /* */ }
  await claimSession(state.session.id);
  let warned = false;
  state.onPersistError = e => { if (!warned) { warned = true; toast('No se pudo guardar la sesión: exporta el paquete antes de cerrar. ' + ((e && e.message) || e)); } };
  await loadSettings();
  renderSources();
  $('#sesClean').addEventListener('click', cleanOrphans);
  bindEnrichment();
  bindVerdictDialog();
  bindFindingDialog();

  $('#mentionForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (state.running) return toast('Espera a que termine la búsqueda.');
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    try {
      const m = validateMention($('#mentionEmail').value.trim(), $('#mentionUrl').value, $('#mentionText').value);
      const ts = new Date().toISOString(), hash = await U.sha256(m.excerpt);
      let q = state.session.queries.find(q => q.type === 'email' && q.value.toLowerCase() === m.email.toLowerCase());
      if (!q) { q = { id: 'Q' + (state.session.queries.length + 1), type: 'email', value: m.email, origin: 'Aportación manual', started: ts, finished: ts, results: [] }; state.session.queries.push(q); }
      if (q.results.some(r => r.manual && r.profile?.url === m.url && r.responseSha256 === hash)) return toast('Esta mención ya está guardada.');
      q.results.push({
        source: 'manual-' + Date.now(), name: 'Mención aportada por el investigador', cat: 'Mención pública', query: q.id, status: 'info', manual: true, ts,
        evidenceType: 'Fragmento aportado manualmente', basis: 'Contiene el correo exacto. URL y texto aportados por el investigador; no se ha descargado ni validado la página.', responseSha256: hash,
        profile: { url: m.url, bio: m.excerpt, emails: [m.email], extra: { 'Procedencia': 'Aportación manual, no captura web', 'SHA-256 del fragmento': hash, 'Registro UTC': ts } },
        evidence: { url: m.url, ts, sha256: hash, body: m.excerpt, chars: m.excerpt.length, truncated: false, manual: true }
      });
      if (state.report) state.report.stale = true;
      persistSession(); renderAllResults(); updateCounts();
      $('#mentionForm').reset(); toast('Mención guardada; incluida en la sesión y en las exportaciones.');
    } catch (e) { toast(e.message || String(e)); }
    finally { button.disabled = false; }
  });
  $('#q').addEventListener('input', showDetected);
  $('#q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); startFromInput(); } });
  $('#exp').addEventListener('keydown', e => { if (e.key === 'Enter') startFromInput(); });
  $('#go').addEventListener('click', () => startFromInput());
  $('#stop').addEventListener('click', () => { if (state.controller) { state.controller.abort(); toast('Búsqueda detenida.'); } });
  $('#reset').addEventListener('click', resetSession);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && state.running && state.controller) state.controller.abort(); });

  const bindOpt = (id, key, map = v => v) => $(id).addEventListener('change', e => {
    state.settings[key] = map(e.target.type === 'checkbox' ? e.target.checked : e.target.value);
    saveSettings();
    updateSourceCount();
    if (key === 'avatars') { refreshActivePanel(); renderAllResults(); }
  });
  bindOpt('#optAvatars', 'avatars');
  bindOpt('#optThird', 'third');
  bindOpt('#optLeaks', 'leaks');
  bindOpt('#optGoogle', 'google');
  $('#fotZip').addEventListener('click', downloadAllPhotos);
  bindOpt('#optDerived', 'derived');
  bindOpt('#optSiteTab', 'siteTab');
  bindOpt('#optIgSession', 'igSession');
  bindOpt('#optMentions', 'mentions');
  bindOpt('#optChain', 'chain');
  ['#optSiteTab', '#optMentions', '#optLeaks', '#optThird', '#optGoogle'].forEach(id => $(id).addEventListener('change', () => { renderSources(); if (id === '#optSiteTab' && state.settings.siteTab) $$('.sitehint').forEach(n => n.remove()); }));

  /* Claves de API: solo en este navegador, fuera de la sesión y de las exportaciones */
  $('#keysForm').addEventListener('submit', async e => {
    e.preventDefault();
    state.keys = { hibp: $('#keyHibp').value.trim() || undefined, hunter: $('#keyHunter').value.trim() || undefined };
    Object.keys(state.keys).forEach(k => state.keys[k] === undefined && delete state.keys[k]);
    await store.set({ rhKeys: state.keys });
    $('#keysState').textContent = `Guardadas: ${Object.keys(state.keys).map(k => k.toUpperCase()).join(', ') || 'ninguna'}`;
    renderSources();
  });
  $('#keysClear').addEventListener('click', async () => {
    state.keys = {}; $('#keyHibp').value = ''; $('#keyHunter').value = '';
    await store.remove('rhKeys'); $('#keysState').textContent = 'Claves borradas'; renderSources();
  });

  /* Autocomprobación de fuentes */
  let diagCtl = null;
  $('#diagRun').addEventListener('click', async () => {
    if (state.running) return toast('Espera a que termine la búsqueda en curso.');
    const email = $('#diagEmail').value.trim(), username = $('#diagUser').value.trim().replace(/^@/, '');
    if (email && !U.isEmail(email)) return toast('Correo de control no válido');
    if (!email && !username) return toast('Indica un correo o un usuario de control');
    diagCtl = new AbortController();
    $('#diagRun').disabled = true; $('#diagStop').disabled = false;
    let n = 0;
    const total = (username ? SOURCES_USER : []).concat(email ? SOURCES_EMAIL : []).filter(sourceEnabled).length;
    $('#diagState').textContent = `Comprobando 0/${total}…`;
    try {
      health = await runDiagnostic({ email, username }, () => { $('#diagState').textContent = `Comprobando ${++n}/${total}…`; }, diagCtl.signal);
      const c = st => health.rows.filter(r => r.status === st).length;
      $('#diagState').textContent = `${U.utc(health.ts)}: ${c('found') + c('info')} responden, ${c('notfound')} no encontrados, ${c('unknown')} requieren acción, ${c('na')} no aplican. Ordena por la columna Estado para ver las bloqueadas.`;
    } catch (e) { $('#diagState').textContent = 'Autocomprobación interrumpida: ' + (e.message || e); }
    finally { $('#diagRun').disabled = false; $('#diagStop').disabled = true; diagCtl = null; renderSources(); }
  });
  $('#diagStop').addEventListener('click', () => diagCtl && diagCtl.abort());
  bindOpt('#optAuto', 'auto');
  bindOpt('#optTab', 'tab');
  $('#tabAll').addEventListener('click', verifyAllBlocked);
  $('#manTabAll').addEventListener('click', verifyAllBlocked);
  $('#capPick').addEventListener('click', () => pickTab(null));
  bindOpt('#optEmailLimit', 'emailLimit', Number);
  bindOpt('#optConc', 'concurrency', Number);
  bindOpt('#optTimeout', 'timeout', v => Number(v) * 1000);

  $$('#tabs button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $$('#filter button').forEach(b => b.addEventListener('click', () => setFilter(b.dataset.f)));
  $$('#view button').forEach(b => b.addEventListener('click', () => setView(b.dataset.v)));
  $('#ftext').addEventListener('input', () => applyTextFilter());
  $('#queryFilter').onchange = () => applyTextFilter();
  $('#clearFilters').onclick = clearFilters;
  $('#scope').onchange = updateSourceCount;
  $('#exp').oninput = () => { $('#rExp').value = $('#exp').value; markStale('Referencia modificada.'); };
  $('#showReport').onclick = () => switchTab('inf');
  $('#quickZip').onclick = () => {
    if (!state.session.queries.length) return toast('Realiza una consulta primero.');
    switchTab('inf');
    markStale('Actualizando el paquete…');
    exportPackage();
  };
  $('#csvView').onclick = () => {
    const rows = visibleRows();
    if (!rows.length) return toast('Sin filas para exportar.');
    download('HUELLA_vista_' + Date.now() + '.csv', buildCsvSummary(rows), 'text/csv;charset=utf-8');
  };
  $('#settingsToggle').onclick = e => {
    const box = $('#advanced');
    box.hidden = !box.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
    e.currentTarget.textContent = box.hidden ? 'Opciones avanzadas ▾' : 'Cerrar opciones ▴';
  };

  $('#pivAll').addEventListener('click', () => {
    const pending = pendingPivots();
    if (!pending.length) { toast('No hay identificadores pendientes.'); return; }
    if (pending.length > 5 && !confirm(`Se lanzarán ${pending.length} búsquedas. ¿Continuar?`)) return;
    switchTab('res');
    runBatch(pending.map(x => ({ type: x.type, value: x.value })), 'Pivote en bloque');
  });

  $('#srcAll').addEventListener('click', () => { state.settings.disabled = []; saveSettings(); renderSources(); });
  $('#srcNone').addEventListener('click', () => { state.settings.disabled = allSources().map(s => s.id); saveSettings(); renderSources(); });
  $('#srcReliable').addEventListener('click', () => { state.settings.disabled = allSources().filter(s => s.reliability === 'baja').map(s => s.id); saveSettings(); renderSources(); });
  $('#hisClear').addEventListener('click', async () => {
    if (!confirm('¿Borrar todo el historial de consultas de este navegador?')) return;
    await store.remove('rhHistory');
    renderHistory();
  });

  $('#rGen').addEventListener('click', generateReport);
  ['#rExp', '#rAgent', '#rNotes'].forEach(id => $(id).addEventListener('input', () => markStale('Datos modificados: vuelve a generar el informe.')));
  $('#rTxt').addEventListener('click', withReport(() => download(fileBase() + '.txt', state.report.txt, 'text/plain;charset=utf-8')));
  $('#rHtml').addEventListener('click', withReport(() => download(fileBase() + '.html', state.report.html, 'text/html;charset=utf-8')));
  $('#rJson').addEventListener('click', withReport(() => download(fileBase() + '.json', buildJson(state.report), 'application/json')));
  $('#rCsvE').addEventListener('click', withReport(() => download(fileBase() + '_entidades.csv', buildCsvEntities(), 'text/csv;charset=utf-8')));
  $('#rCsvR').addEventListener('click', withReport(() => download(fileBase() + '_relaciones.csv', buildCsvRelations(), 'text/csv;charset=utf-8')));
  $('#rCsvM').addEventListener('click', withReport(() => download(fileBase() + '_comprobaciones_manuales.csv', buildCsvManual(), 'text/csv;charset=utf-8')));
  $('#rTrace').addEventListener('click', withReport(() => download(fileBase() + '_trazabilidad.csv', state.report.traceCsv, 'text/csv;charset=utf-8')));
  ['#rAnnex', '#rShots'].forEach(id => $(id).addEventListener('change', () => markStale('Opciones cambiadas: vuelve a generar el informe.')));
  $('#rEvid').addEventListener('click', withReport(() => download(fileBase() + '_evidencias.json', buildEvidence(state.report), 'application/json')));
  $('#rCopy').addEventListener('click', withReport(() => copy(summaryText(), 'Resumen copiado')));
  $('#rZip').addEventListener('click', exportPackage);
  $('#rPrint').addEventListener('click', withReport(() => {
    const fr = $('#printFrame');
    fr.onload = () => { fr.onload = null; try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { toast('No se pudo imprimir: descarga el HTML.'); } };
    fr.srcdoc = state.report.html;
  }));

  /* Capturas enviadas desde el menú contextual mientras la consola está abierta */
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.rhInbox && (changes.rhInbox.newValue || []).length) importInbox().then(n => { if (n) toast(`${n} captura${n > 1 ? 's' : ''} nueva${n > 1 ? 's' : ''} en «Comprobación manual».`); });
    });
  } catch { /* fuera de la extensión */ }

  const q = new URLSearchParams(location.search).get('q');
  if (q) {
    $('#q').value = q;
    showDetected();
    history.replaceState(null, '', location.pathname);
    startFromInput('Menú contextual');
  }
  await offerRestore();
  await importInbox();
  updateCounts();
}

document.addEventListener('DOMContentLoaded', init);
window.addEventListener('beforeunload', e => { if (state.running) { e.preventDefault(); e.returnValue = ''; } flushSession(); });
window.addEventListener('pagehide', () => flushSession());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSession(); });
