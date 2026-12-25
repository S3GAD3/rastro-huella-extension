/* RASTRO · HUELLA — motor de búsqueda (estado, ejecución, pivotes, correlación, persistencia) */
import * as U from './util.js';
import { createRequester } from './http.js';
import { storeImage } from './images.js';
import { saveSession } from './sessions.js';
import { SOURCES_USER, SOURCES_EMAIL, UNK, tabParse } from './sources.js';

export const MAX_AUTO_PIVOTS = 5;
const AVATAR_MATCH_BITS = 6;              // distancia Hamming máxima entre dHash de 64 bits
const EVIDENCE_MAX_CHARS = 400_000;       // tope por respuesta guardada como evidencia
export const hostCooldowns = new Map();   // pausas por 429, comunes a todas las consultas de esta consola

export const state = {
  settings: { avatars: true, third: false, leaks: false, google: false, auto: false, tab: false, siteTab: false, igSession: true, mentions: false, chain: true, chainMax: 3, concurrency: 3, emailLimit: 10, derived: false, timeout: 12000, disabled: [] },
  keys: {},                       // claves de API del investigador: nunca se exportan ni entran en la sesión
  session: newSession(),
  running: false,
  controller: null,
  report: null,
  expediente: ''
};

export function newSession() {
  return {
    id: 'S-' + Date.now().toString(36).toUpperCase(),
    started: new Date().toISOString(),
    queries: [], trace: [],
    pivots: new Map(),          // tipo:valor → {type, value, via:Set, notes:Set, queries:Set, searched}
    controls: new Map(),        // fuente[:dominio] → Promise<{verdict, alias}> (control, uno por sesión)
    unreliable: new Map(),      // fuente → alias de control que la delató (se descarta el resto de la sesión)
    manualChecks: new Map(),    // consulta|enlace manual → {query, name, url, status, opened, ts, note}
    captures: []                // metadatos de capturas de pestaña (la imagen y el HTML se guardan aparte)
  };
}

export const allSources = () => [...SOURCES_USER, ...SOURCES_EMAIL];
export const allResults = () => state.session.queries.flatMap(q => q.results);
export function activeSources(type) {
  const list = type === 'email' ? SOURCES_EMAIL : SOURCES_USER;
  return list.filter(s => sourceEnabled(s));
}
/* Una fuente se ejecuta si no está desactivada y se cumplen sus requisitos (opción o clave) */
export function sourceEnabled(s) {
  const st = state.settings;
  return !st.disabled.includes(s.id) && (!s.third || st.third) && (!s.leaks || st.leaks) && (!s.google || st.google)
    && (!s.siteTab || st.siteTab) && (!s.mentions || st.mentions) && (!s.needsKey || !!(state.keys || {})[s.needsKey]);
}
export function countResults(results) {
  const c = { found: 0, unknown: 0, notfound: 0, na: 0, info: 0 };
  results.forEach(r => { c[r.status] = (c[r.status] || 0) + 1; });
  return c;
}

/* ---------- Entrada ---------- */
export function parseQuery(raw) {
  let v = String(raw || '').trim();
  if (!v) return null;
  if (/^(?:www\.|m\.)?instagram\.com\//i.test(v)) v = 'https://' + v;
  if (/^https?:\/\//i.test(v)) {
    const h = U.urlToHandle(v);
    return h && /^[\p{L}\p{N}._-]{1,64}$/u.test(h.handle) ? { type: 'username', value: h.handle, note: `extraído de URL de ${h.platform}` }
      : { type: 'invalid', value: v, reason: 'URL sin identificador de perfil reconocible' };
  }
  if (/^mailto:/i.test(v)) v = v.slice(7).split('?')[0];
  if (U.isEmail(v)) return { type: 'email', value: v };
  if (/^\+?[\d\s().-]{7,}$/.test(v) && v.replace(/\D/g, '').length >= 7) return { type: 'phone', value: v, reason: 'Para números de teléfono usa RASTRO · PHONE' };
  v = v.replace(/^@/, '');
  if (v.length < 1) return { type: 'invalid', value: v, reason: 'Identificador demasiado corto' };
  if (v.length > 64) return { type: 'invalid', value: v, reason: 'Identificador demasiado largo' };
  if (!/^[\p{L}\p{N}._-]+$/u.test(v)) return { type: 'invalid', value: v, reason: 'Caracteres no válidos para un nombre de usuario' };
  return { type: 'username', value: v };
}

/* Admite varios identificadores separados por saltos de línea, comas, punto y coma o espacios */
export function parseInput(raw) {
  const tokens = String(raw || '').split(/[\s,;]+/).map(t => t.trim()).filter(Boolean);
  const seen = new Set();
  return tokens.map(parseQuery).filter(p => {
    if (!p) return false;
    const k = p.type + ':' + String(p.value).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ---------- Pivotes ---------- */
export const pivotKey = (type, value) => type + ':' + String(value).toLowerCase();

export function addPivot(p, qid) {
  const k = pivotKey(p.type, p.value);
  let e = state.session.pivots.get(k);
  if (!e) {
    e = { type: p.type, value: p.value, via: new Set(), notes: new Set(), queries: new Set(), searched: false };
    state.session.pivots.set(k, e);
  }
  if (p.via) e.via.add(p.via);
  if (p.note) e.notes.add(p.note);
  if (qid) e.queries.add(qid);
}
function markSearched(type, value) {
  const k = pivotKey(type, value);
  const e = state.session.pivots.get(k);
  if (e) e.searched = true;
  else state.session.pivots.set(k, { type, value, via: new Set(['consulta directa']), notes: new Set(), queries: new Set(), searched: true });
}
export const isDirectOnly = x => x.via.size === 1 && x.via.has('consulta directa');
export const isDerivedOnly = x => [...x.via].every(v => v === 'Derivado del correo');
export const pendingPivots = (strongOnly = false) => [...state.session.pivots.values()]
  .filter(x => !x.searched && (x.type === 'username' || x.type === 'email') && (!strongOnly || !isDerivedOnly(x)));
export const wasSearched = (type, value) => !!(state.session.pivots.get(pivotKey(type, value)) || {}).searched;

/* ---------- Ejecución ---------- */
async function pool(items, n, fn, signal) {
  let i = 0;
  const worker = async () => { while (i < items.length && !signal.aborted) await fn(items[i++]); };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

export function errorReason(e, signal) {
  if (signal.aborted) return 'Búsqueda detenida';
  if (e && e.name === 'TimeoutError') return 'Tiempo de espera agotado';
  const msg = String((e && e.message) || '').trim().slice(0, 300);
  if (!msg || /failed to fetch|fetch failed|networkerror|load failed|err_/i.test(msg)) return 'Error de red, CORS o bloqueo anti-bot';
  if (e instanceof TypeError || e instanceof SyntaxError || e instanceof ReferenceError) return `Respuesta con formato inesperado: la plataforma puede haber cambiado (${msg})`;
  return /^HTTP \d/.test(msg) ? msg : 'Consulta fallida: ' + msg;
}

/* Respuesta que sustenta el resultado: la que cita la fuente como prueba; si no, la última no complementaria.
   Un error HTTP no se usa como evidencia si otra respuesta sí fue válida. */
function pickEvidence(ctx, res) {
  const log = ctx.responses || [];
  const cited = ((res.proofs || [])[0] || {}).sha256;
  const ok = r => r && r.status >= 200 && r.status < 300;
  const byProof = cited && log.find(x => x.r.sha256 === cited);
  if (byProof) return byProof.r;
  if (ok(ctx.last)) return ctx.last;
  return (log.filter(x => ok(x.r)).pop() || {}).r || ctx.last;
}
function buildEvidenceRecord(main, ctx, res) {
  const record = (r, body) => {
    const t = r.text || '';
    return { url: r.url, status: r.status, ts: r.ts, sha256: r.sha256, chars: t.length, ...(body ? { truncated: t.length > EVIDENCE_MAX_CHARS, body: t.slice(0, EVIDENCE_MAX_CHARS) } : {}) };
  };
  const cited = new Set((res.proofs || []).map(p => p.sha256));
  // Del resto solo se guarda el cuerpo si aportó datos a la ficha; las demás pueden ser de terceros
  const others = (ctx.responses || []).filter(x => x.r !== main).map(x => record(x.r, x.aux || cited.has(x.r.sha256)));
  return { ...record(main, true), ...(others.length ? { others } : {}) };
}

/* Contraste anti-falsos positivos: la misma fuente consultada con un identificador aleatorio inexistente */
function controlCheck(s, value, qid, makeCtx, signal) {
  const S = state.session;
  const isMail = U.isEmail(value);
  const key = isMail ? `${s.id}:${value.split('@')[1]}` : s.id;
  if (!S.controls.has(key)) {
    const run = async () => {
      const alias = isMail ? U.controlEmail(value) : U.controlAlias(s.valid);
      if (!alias) return { verdict: 'skip' };
      try {
        const r = await s.check(alias, makeCtx(s.id, qid, 'control'));
        return { alias, verdict: r.status === 'found' ? 'soft404' : (r.status === 'notfound' ? 'ok' : 'inconclusive') };
      } catch (e) {
        return { alias, verdict: 'inconclusive', failed: !/^HTTP 429/.test((e && e.message) || '') };
      }
    };
    // Un fallo puntual se reintenta una vez; lo no concluyente no se conserva: la consulta siguiente repite el control
    const job = run().then(async c => {
      if (!c.failed || signal.aborted) return c;
      await new Promise(r => setTimeout(r, 800));
      return signal.aborted ? c : run();
    });
    S.controls.set(key, job);
    job.then(c => { if ((signal.aborted || c.verdict === 'inconclusive') && S.controls.get(key) === job) S.controls.delete(key); });
  }
  return S.controls.get(key);
}

async function checkSource(s, value, qid, makeCtx, signal) {
  const t0 = performance.now();
  let res, ctx = null;
  if (s.valid && !s.valid.test(value)) {
    res = { status: 'na', reason: 'Formato no admitido por la plataforma' };
  } else if (state.session.unreliable.has(s.id)) {
    res = { status: 'na', discarded: true, reason: 'Fuente descartada en esta sesión: no distingue perfiles inexistentes' };
  } else {
    ctx = makeCtx(s.id, qid);
    try { res = (await s.check(value, ctx)) || UNK('Sin respuesta'); }
    catch (e) { res = UNK(errorReason(e, signal)); }
    if (res.status === 'found' && !U.isEmail(value) && res.profile?.username && String(res.profile.username).toLowerCase().replace(/^@/, '') !== value.toLowerCase()) res = UNK('La respuesta contiene un alias diferente al consultado');
    if (res.status === 'found' && s.control !== false && !signal.aborted) {
      const c = await controlCheck(s, value, qid, makeCtx, signal);
      if (c.verdict === 'soft404' && s.noDiscard) {
        res = UNK(`El control de contraste (${c.alias}) también dio resultado: revisar manualmente`);
      } else if (c.verdict === 'soft404') {
        state.session.unreliable.set(s.id, c.alias);
        res = { status: 'na', discarded: true, reason: `Descartada: la fuente también «encuentra» el identificador de control inexistente (${c.alias})` };
      }
      if (c.verdict !== 'ok' && c.verdict !== 'soft404') res = UNK('Control de contraste no concluyente; revisar manualmente');
      res.control = c.verdict;
      res.controlAlias = c.alias;
    }
  }
  if (res.coverage) {
    const c = res.coverage;
    res.reason = [res.reason, `Cobertura: ${c.checked}/${c.limit} candidatos; ${c.reason}`].filter(Boolean).join(' · ');
  }
  if (res.profile && res.evidenceType) res.profile.extra = {...res.profile.extra, 'Tipo de evidencia': res.evidenceType, 'Fundamento': res.basis};
  Object.assign(res, {
    source: s.id, name: s.name, cat: s.cat, reliability: s.reliability, third: !!(s.third || s.leaks),
    ms: Math.round(performance.now() - t0), ts: new Date().toISOString(), query: qid,
    profileUrl: s.profileUrl ? s.profileUrl(value) : null
  });
  if (ctx && (ctx.last || (ctx.responses || []).length) && (res.status === 'found' || res.status === 'info')) {
    const main = pickEvidence(ctx, res);
    res.responseSha256 = main.sha256;
    res.evidence = buildEvidenceRecord(main, ctx, res);
  }
  if (!['found','info'].includes(res.status)) { delete res.profile; delete res.pivots; }
  if (res.profile) {
    res.profile.url = res.profile.url || res.profileUrl;
    res.pivots = res.status === 'found' ? U.derivePivots(res.profile, s.name) : [];
  }
  return res;
}

/**
 * Ejecuta una consulta sobre todas las fuentes activas.
 * hooks: onStart(query, sources), onResult(query, res), onEnd(query)
 */
const igPause = { until: 0 };
export async function runQuery(p, origin, hooks = {}) {
  const S = state.session;
  const signal = state.controller.signal;
  const requester = createRequester({ trace: S.trace, timeout: state.settings.timeout, signal, cooldowns: hostCooldowns });
  const makeCtx = (...args) => Object.assign(requester(...args), { igPause, settings: {...state.settings}, keys: {...state.keys} });
  const sources = activeSources(p.type).filter(s => !hooks.scope || hooks.scope(s));
  const query = {
    id: 'Q' + (S.queries.length + 1), type: p.type, value: p.value, origin, note: p.note || '',
    expediente: state.expediente || '', started: new Date().toISOString(), finished: null, results: [],
    planned: sources.map(s => s.id)      // solo mientras está en curso: permite saber qué faltó si se interrumpe
  };
  S.queries.push(query);
  markSearched(p.type, p.value);
  if (p.type === 'email') {
    U.usernameCandidates(p.value).forEach(c => addPivot({ type: 'username', value: c, via: 'Derivado del correo', note: 'parte local del correo' }, query.id));
  }
  flushSession();
  hooks.onStart && hooks.onStart(query, sources);

  const done = new Set();
  await pool(sources, state.settings.concurrency, async s => {
    const res = await checkSource(s, p.value, query.id, makeCtx, signal);
    (res.pivots || []).filter(x => pivotKey(x.type, x.value) !== pivotKey(p.type, p.value)).forEach(x => addPivot(x, query.id));
    query.results.push(res);
    done.add(s.id);
    persistSession();
    hooks.onResult && hooks.onResult(query, res);
  }, signal);

  sources.filter(s => !done.has(s.id)).forEach(s => {
    const res = Object.assign(UNK('No consultada (búsqueda detenida)'), { source: s.id, name: s.name, cat: s.cat, reliability: s.reliability, query: query.id, profileUrl: s.profileUrl ? s.profileUrl(p.value) : null });
    query.results.push(res);
    hooks.onResult && hooks.onResult(query, res);
  });

  // La página renderizada permite verificar perfiles sin metadatos iniciales.
  const ig = query.results.find(r => r.source === 'instagram' && isBlocked(r));
  if (ig && state.settings.igSession && !signal.aborted) {
    const updated = await verifyInTab(ig);
    hooks.onResult?.(query, updated);
  }
  if (state.settings.tab && !signal.aborted) {
    for (const r of query.results.filter(isBlocked).slice(0, MAX_AUTO_TAB)) {
      if (signal.aborted) break;
      const nr = await verifyInTab(r);
      hooks.onResult && hooks.onResult(query, nr);
    }
  }
  if (state.settings.avatars && !signal.aborted) await hashAvatars(query, makeCtx, signal);
  query.finished = new Date().toISOString();
  delete query.planned;
  computeConfidence();
  hooks.onEnd && hooks.onEnd(query);
  persistSession();
  return query;
}

/* ---------- Avatares: hash perceptual (dHash 64 bits) para detectar imágenes reutilizadas ---------- */
async function dHash(bytes, type) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: type || 'image/jpeg' }));
  const c = new OffscreenCanvas(9, 8);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, 9, 8);
  bmp.close();
  const d = g.getImageData(0, 0, 9, 8).data;
  const lum = i => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (y * 9 + x) * 4; bits += lum(i) > lum(i + 4) ? '1' : '0'; }
  if (!bits.includes('1') || !bits.includes('0')) return null;          // imagen plana: no discrimina
  return bits.match(/.{4}/g).map(b => parseInt(b, 2).toString(16)).join('');
}

async function hashAvatars(query, makeCtx, signal) {
  const targets = query.results.filter(r => r.status === 'found' && r.profile && U.safeUrl(r.profile.avatar));
  await pool(targets, 4, async r => {
    try {
      const resp = await makeCtx(r.source, query.id, 'avatar').req(U.safeUrl(r.profile.avatar), { as: 'blob', noRetry: true });
      if (resp.status !== 200 || !/^image\//.test(resp.type)) return;
      r.avatarSha256 = resp.sha256;
      if (await storeImage(resp.sha256, resp.bytes, resp.type)) r.avatarLocal = resp.sha256;
      r.avatarHash = await dHash(resp.bytes, resp.type);
    } catch { /* avatar no disponible */ }
  }, signal);
}

/* ---------- Correlación ---------- */
function tally(values) {
  const m = new Map();
  values.forEach(([v, src]) => {
    if (U.isEmpty(v)) return;
    const k = String(v).trim().toLowerCase();
    if (!m.has(k)) m.set(k, { v: String(v).trim(), src: new Set() });
    m.get(k).src.add(src);
  });
  return [...m.values()].sort((a, b) => b.src.size - a.src.size);
}

function avatarGroups(found) {
  const items = found.filter(r => r.avatarHash);
  const parent = items.map((_, i) => i);
  const root = i => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const same = items[i].avatarSha256 === items[j].avatarSha256 || U.hamming(items[i].avatarHash, items[j].avatarHash) <= AVATAR_MATCH_BITS;
    if (same && (items[i].source !== items[j].source || items[i].query !== items[j].query)) parent[root(i)] = root(j);
  }
  const groups = new Map();
  items.forEach((r, i) => { const k = root(i); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  return [...groups.values()].filter(g => g.length > 1).sort((a, b) => b.length - a.length);
}

export function correlationData() {
  const found = allResults().filter(r => r.status === 'found' && r.profile);
  const src = r => `${r.name} (${r.query})`;
  const dated = key => found.map(r => ({ d: U.date(r.profile[key]), r })).filter(x => U.isDay(x.d));
  return {
    found,
    names: tally(found.map(r => [r.profile.displayName, src(r)])),
    usernames: tally(found.map(r => [r.profile.username, src(r)])),
    locations: tally(found.map(r => [r.profile.location, src(r)])),
    sites: tally(found.flatMap(r => [r.profile.website, ...(r.profile.links || [])].filter(Boolean).map(u => [U.hostOf(u), src(r)]))),
    created: dated('created').sort((a, b) => a.d.localeCompare(b.d)),
    active: dated('lastActive').sort((a, b) => b.d.localeCompare(a.d)),
    avatars: avatarGroups(found)
  };
}

/* ---------- Persistencia de la sesión (sin cuerpos de respuesta) ---------- */
function stripEvidence({ evidence, ...r }) {
  if (r.autoResult && r.autoResult.snapshot) r.autoResult = { ...r.autoResult, snapshot: stripEvidence(r.autoResult.snapshot) };
  return r;
}
export function serializeSession() {
  const S = state.session;
  return {
    v: 2, id: S.id, started: S.started, saved: new Date().toISOString(),
    queries: S.queries.map(q => ({ ...q, results: q.results.map(stripEvidence) })),
    trace: S.trace,
    unreliable: [...S.unreliable.entries()],
    manualChecks: [...S.manualChecks.values()],
    captures: S.captures.map(({ html, img, ...c }) => c),
    pivots: [...S.pivots.values()].map(x => ({ ...x, via: [...x.via], notes: [...x.notes], queries: [...x.queries] }))
  };
}
export function restoreSession(o) {
  const S = newSession();
  Object.assign(S, { id: o.id, started: o.started, queries: o.queries || [], trace: o.trace || [], restored: o.saved });
  // Los descartes no se restauran: una fuente descartada en una sesión anterior vuelve a consultarse
  (o.manualChecks || []).forEach(m => S.manualChecks.set(m.query + '|' + m.name, m));
  S.captures = (o.captures || []).slice();
  (o.pivots || []).forEach(x => S.pivots.set(pivotKey(x.type, x.value), { ...x, via: new Set(x.via), notes: new Set(x.notes), queries: new Set(x.queries) }));
  // Consulta cortada por un cierre: lo que no llegó a consultarse se declara, no se omite
  S.queries.filter(q => !q.finished).forEach(q => {
    const have = new Set(q.results.map(r => r.source));
    (q.planned || []).filter(id => !have.has(id)).forEach(id => {
      const s = sourceById(id);
      if (s) q.results.push(Object.assign(UNK('No consultada (consulta interrumpida)'), { source: s.id, name: s.name, cat: s.cat, reliability: s.reliability, query: q.id, profileUrl: s.profileUrl ? s.profileUrl(q.value) : null }));
    });
    delete q.planned;
    q.finished = o.saved || new Date().toISOString();
    q.interrupted = true;
    q.note = [q.note, 'consulta interrumpida'].filter(Boolean).join(' · ');
  });
  state.session = S;
  state.report = null;
}
let persistTimer = null, persistCost = 0;
/* Guardado periódico: no se reinicia con cada resultado, así que también avanza durante la búsqueda */
export function persistSession() {
  if (!persistTimer) persistTimer = setTimeout(flushSession, Math.min(10000, Math.max(800, persistCost * 20)));
}
export function flushSession() {
  clearTimeout(persistTimer);
  persistTimer = null;
  const S = state.session;
  if (!S.queries.length && !S.captures.length && !S.saved) return Promise.resolve();
  S.saved = true;
  const t0 = performance.now();
  const data = serializeSession();
  const job = saveSession(data);
  persistCost = performance.now() - t0;
  return job.catch(e => { state.onPersistError && state.onPersistError(e); });
}

/* ---------- Confianza del vínculo de cada cuenta ----------
   alta : asociada directamente al correo, enlace cruzado con otra cuenta localizada o mismo avatar
   media: nombre coincidente con una cuenta de confianza alta o con el correo; misma ubicación
   baja : solo coincide el alias (puede ser otra persona) */
const normUrl = u => { const s = U.safeUrl(u); return s ? s.toLowerCase().replace(/^https?:\/\/(www\.|m\.)?/, '').replace(/\/+$/, '') : null; };

export function computeConfidence() {
  const S = state.session;
  const qById = Object.fromEntries(S.queries.map(q => [q.id, q]));
  const found = allResults().filter(r => r.status === 'found');
  const urlOf = r => normUrl((r.profile && !r.profile.existenceOnly && r.profile.url) || r.profileUrl);
  found.forEach(r => { r.confidence = 'baja'; r.why = []; });
  const raise = (r, level, why) => {
    if (!r.why.includes(why)) r.why.push(why);
    if (level === 'alta' || (level === 'media' && r.confidence === 'baja')) r.confidence = level;
  };

  const emailQueries = new Set(S.queries.filter(q => q.type === 'email').map(q => q.value.toLowerCase()));
  found.forEach(r => {
    const p = r.profile || {};
    if (r.source === 'e-google') raise(r, 'media', 'Google resuelve el correo a esta cuenta; no acredita identidad civil');   // el correo del perfil es el consultado, no uno publicado
    else if ((p.emails || []).some(e => emailQueries.has(String(e).toLowerCase())) && !['e-pgp', 'e-github-commits'].includes(r.source))
      raise(r, 'alta', 'Correo exacto publicado en el perfil; verificar titularidad');
    else if (qById[r.query]?.type === 'email')
      raise(r, 'media', 'Huella relacionada con el correo; no acredita su titularidad');
  });
  // Indexar enlaces y nombres una vez por ficha, incluso en lotes grandes.
  const byUrl = new Map(), byName = new Map(), links = new Map();
  function index(map, key, r) {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  }
  for (const r of found) {
    index(byUrl, urlOf(r), r);
    const name = U.normText(r.profile?.displayName || '').trim();
    if (name.length >= 7 && name.split(/\s+/).length >= 2) index(byName, name, r);
    links.set(r, new Set([r.profile?.website, ...(r.profile?.links || []),
      ...(r.pivots || []).filter(p => p.type === 'url').map(p => p.value)].map(normUrl).filter(Boolean)));
  }
  for (const [a, urls] of links) for (const url of urls) for (const b of byUrl.get(url) || []) {
    if (a.source === b.source) continue;
    const reciprocal = links.get(b).has(urlOf(a));
    raise(a, reciprocal ? 'alta' : 'media', reciprocal ? `Enlaces recíprocos con ${b.name}` : `Enlace público hacia ${b.name}`);
    raise(b, reciprocal ? 'alta' : 'media', `Enlace público desde ${a.name}`);
  }
  for (const group of byName.values()) for (const r of group) {
    const names = new Set(group.filter(b => b.source !== r.source).map(b => b.name));
    if (names.size) raise(r, 'media', `Nombre completo coincidente con ${[...names].join(', ')}; puede ser homónimo`);
  }
  avatarGroups(found).forEach(g => g.forEach(r => raise(r, 'media', 'Avatar similar en otra huella; puede ser genérico o copiado')));
  found.forEach(r => { if (!r.why.length) r.why.push('Solo coincide el alias: puede pertenecer a otra persona'); });
  found.forEach(r => { if(qById[r.query]?.origin === 'Alias derivado del correo') { r.confidence='baja'; r.why=['Alias derivado del correo: hipótesis, no acredita que el perfil use ese correo']; } });
}

/* ---------- Verificación en pestaña (fuentes que bloquean peticiones directas) ---------- */
export const MAX_AUTO_TAB = 8;
const BLOCKED_RE = /HTTP (401|403|429|5\d\d|6\d\d)|anti-bot|Cloudflare|pestaña|marcador|protegida|bloqueo|Tiempo de espera|Error de red|Consulta fallida|formato inesperado/i;
const sourceIndex = new Map(allSources().map(s => [s.id, s]));
export const sourceById = id => sourceIndex.get(id);
export function isBlocked(r) {
  const s = sourceById(r.source);
  return r.status === 'unknown' && !r.limited && !(r.source === 'instagram' && state.settings.igSession === false) && !!s && !s.noTab && !!(r.profileUrl || s.profileUrl) && (BLOCKED_RE.test(r.reason || '') || !!s.tabPreferred) && !r.tabChecked && !r.manualVerdict;
}

function probe(url, s = {}) {
  return new Promise(resolve => {
    try { chrome.runtime.sendMessage({ type: 'tabProbe', url, wait: s.tabWait, waitTitle: s.tabWaitTitle }, res => resolve(res || { ok: false, error: (chrome.runtime.lastError || {}).message || 'sin respuesta' })); }
    catch (e) { resolve({ ok: false, error: String(e.message || e) }); }
  });
}

async function tabCheck(s, value, qid, tag) {
  const url = s.profileUrl(value);
  const entry = { ts: new Date().toISOString(), query: qid, source: s.id, tag, method: 'PESTAÑA', url, status: null, ms: null, bytes: null, sha256: null, finalUrl: null, error: null, attempt: 1 };
  state.session.trace.push(entry);
  const page = await probe(url, s);
  entry.ms = page.ms ?? null;
  if (!page.ok) { entry.error = page.error; return { res: UNK('No se pudo abrir en pestaña: ' + page.error), page }; }
  entry.bytes = new TextEncoder().encode(page.html || '').byteLength;
  entry.sha256 = await U.sha256(page.html || '');
  entry.status = page.challenge ? 'reto' : 'cargada';
  if (page.url !== url) entry.finalUrl = page.url;
  return { res: tabParse(s, page, value), page, entry };
}

/* Verifica un resultado indeterminado abriendo el perfil en una pestaña de fondo.
   Los positivos se contrastan también en pestaña con un alias inexistente (una vez por fuente y sesión). */
export async function verifyInTab(r) {
  const S = state.session;
  const s = sourceById(r.source);
  const q = S.queries.find(x => x.id === r.query);
  if (!s || !q || !s.profileUrl) return r;
  const t0 = performance.now();
  const { res, entry } = await tabCheck(s, q.value, q.id, 'pestaña');
  if (res.status === 'found' && s.control !== false) {
    const key = 'tab:' + s.id;
    if (!S.controls.has(key)) {
      S.controls.set(key, (async () => {
        const alias = U.isEmail(q.value) ? U.controlEmail(q.value) : U.controlAlias(s.valid);
        if (!alias) return { verdict: 'skip' };
        const c = await tabCheck(s, alias, q.id, 'control-pestaña');
        return { alias, verdict: c.res.status === 'found' ? 'soft404' : (c.res.status === 'notfound' ? 'ok' : 'inconclusive') };
      })());
    }
    const c = await S.controls.get(key);
    if (c.verdict === 'inconclusive') S.controls.delete(key);
    if (c.verdict === 'soft404' && s.noDiscard) { Object.assign(res, { status: 'unknown', reason: `En pestaña, el alias de control (${c.alias}) también dio resultado: revisar manualmente` }); delete res.profile; }
    else if (c.verdict === 'soft404') { Object.assign(res, { status: 'na', discarded: true, reason: `Descartada: en pestaña también «encuentra» el alias de control (${c.alias})` }); delete res.profile; }
    else { if (c.verdict !== 'ok') { Object.assign(res, UNK('Control en pestaña no concluyente')); delete res.profile; } res.control = c.verdict; res.controlAlias = c.alias; }
  }
  const nr = Object.assign(res, {
    source: s.id, name: s.name, cat: s.cat, reliability: s.reliability, third: !!s.third, query: q.id,
    ms: Math.round(performance.now() - t0), ts: new Date().toISOString(), profileUrl: s.profileUrl(q.value), tabChecked: true,
    viaTab: true
  });
  if (nr.status === 'unknown') nr.reason = [r.reason, nr.reason, 'Comprobación en pestaña sin confirmar'].filter(Boolean).join(' · ');
  if (nr.profile) {
    nr.profile.url = nr.profile.url || nr.profileUrl;
    nr.pivots = U.derivePivots(nr.profile, s.name);
    nr.pivots.forEach(x => addPivot(x, q.id));
    if (entry) nr.responseSha256 = entry.sha256;
  }
  const i = q.results.indexOf(r);
  if (i >= 0) q.results[i] = nr; else q.results.push(nr);
  return nr;
}

export async function verifyBlockedInTab(onResult, signal) {
  const list = allResults().filter(isBlocked);
  for (const r of list) {
    if (signal && signal.aborted) break;
    const nr = await verifyInTab(r);
    onResult && onResult(nr);
  }
  computeConfidence();
  persistSession();
  return list.length;
}

/* ---------- Fotos: avatares y portadas de todos los hallazgos, sin duplicados ---------- */
export function photoItems() {
  const out = [], seen = new Map();
  const qById = Object.fromEntries(state.session.queries.map(q => [q.id, q]));
  for (const r of allResults()) {
    if (!['found', 'info'].includes(r.status) || !r.profile) continue;
    for (const [kind, raw] of [['perfil', r.profile.avatar], ['portada', r.profile.banner]]) {
      const url = U.safeUrl(raw);
      if (!url) continue;
      const k = url.toLowerCase();
      if (seen.has(k)) { seen.get(k).alsoIn.push(`${r.name} (${r.query})`); continue; }
      const item = {
        key: k, kind, url, hi: U.hiResImage(url), result: r, query: qById[r.query] || null,
        external: !!r.provenance, sha256: kind === 'perfil' ? r.avatarSha256 || null : null, alsoIn: []
      };
      seen.set(k, item);
      out.push(item);
    }
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'perfil' ? -1 : 1) || String(a.result.query).localeCompare(String(b.result.query)));
}


/* ---------- 0.10: alias confirmados de una consulta por correo (no los derivados de la parte local) ---------- */
export function confirmedAliases(query) {
  const found = query.results.filter(r => r.status === 'found');
  const out = [];
  for (const r of found) for (const p of r.pivots || []) {
    if (p.type !== 'username' || out.some(x => x.value.toLowerCase() === p.value.toLowerCase())) continue;
    const pv = state.session.pivots.get(pivotKey('username', p.value));
    if (pv && pv.searched) continue;
    out.push({ value: p.value, via: r.name });
  }
  return out;
}

/* Copia local de la foto de un resultado añadido fuera de la búsqueda normal (pestaña, captura, valoración) */
export async function cacheAvatar(r) {
  const url = r && r.profile && U.safeUrl(r.profile.avatar);
  if (!url || r.avatarLocal || !state.settings.avatars) return r;
  try {
    const req = createRequester({ trace: state.session.trace, timeout: Math.max(state.settings.timeout, 15000), signal: new AbortController().signal, cooldowns: hostCooldowns });
    const resp = await req(r.source, r.query, 'avatar').req(url, { as: 'blob', noRetry: true });
    if (resp.status === 200 && /^image\//.test(resp.type)) {
      r.avatarSha256 = resp.sha256;
      if (await storeImage(resp.sha256, resp.bytes, resp.type)) r.avatarLocal = resp.sha256;
      r.avatarHash = r.avatarHash || await dHash(resp.bytes, resp.type);
    }
  } catch { /* sin foto */ }
  return r;
}

/* ---------- 0.10: lector de URL descubiertas (Wallapop, Wikiloc, iVoox y cualquier enlace) ----------
   Abre la página en una pestaña de fondo, lee sus metadatos y la añade como dato de interés de la consulta. */
const URL_PLATFORMS = [[/wallapop\.com$/, 'Wallapop'], [/wikiloc\.com$/, 'Wikiloc'], [/ivoox\.com$/, 'iVoox'], [/vinted\.es$/, 'Vinted'], [/milanuncios\.com$/, 'Milanuncios'], [/filmaffinity\.com$/, 'FilmAffinity']];
export async function readUrlPage(url, qid) {
  const safe = U.safeUrl(url);
  const q = state.session.queries.find(x => x.id === qid) || state.session.queries[0];
  if (!safe || !q) throw new Error('URL o consulta no válidas');
  const host = U.hostOf(safe);
  const platform = (URL_PLATFORMS.find(([re]) => re.test(host)) || [])[1] || host;
  const entry = { ts: new Date().toISOString(), query: q.id, source: 'lector-url', tag: 'lector', method: 'PESTAÑA', url: safe, status: null, ms: null, bytes: null, sha256: null, finalUrl: null, error: null, attempt: 1 };
  state.session.trace.push(entry);
  const page = await probe(safe, { tabWait: 4000 });
  entry.ms = page.ms ?? null;
  if (!page.ok) { entry.error = page.error; throw new Error('No se pudo abrir la página: ' + page.error); }
  const h = page.html || '';
  entry.bytes = h.length; entry.sha256 = await U.sha256(h); entry.status = page.challenge ? 'reto' : 'cargada';
  if (page.url !== safe) entry.finalUrl = page.url;
  let ld = {};
  for (const m of h.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1]); const o = U.deepFind(j, x => x['@type'] && /Person|ProfilePage|Organization/.test(String(x['@type']))); if (o) { ld = o.mainEntity || o; break; } } catch { /* */ }
  }
  const ts = new Date().toISOString();
  const r = {
    source: 'url-' + entry.sha256.slice(0, 12), name: `${platform} (página leída)`, cat: 'Lector de URL', status: 'info', query: q.id, ts, reliability: 'media',
    evidenceType: 'Página leída desde un enlace descubierto', viaTab: true, responseSha256: entry.sha256,
    basis: `Página abierta en pestaña y leída por sus metadatos (${U.utc(ts)}). SHA-256 del HTML ${entry.sha256.slice(0, 16)}…`,
    reason: page.challenge ? 'La página mostró una verificación anti-bot' : undefined,
    profile: {
      url: page.url || safe, displayName: ld.name || U.meta(h, 'og:title') || page.title || null, bio: ld.description || U.meta(h, 'og:description') || null,
      avatar: U.safeUrl((typeof ld.image === 'string' ? ld.image : (ld.image || {}).url) || U.meta(h, 'og:image')),
      location: ((ld.address || {}).addressLocality) || null,
      extra: { 'Plataforma': platform, 'Título de la página': page.title, 'Tipo Open Graph': U.meta(h, 'og:type'), 'Alta (JSON-LD)': ld.foundingDate || ld.dateCreated || null }
    },
    evidence: { url: page.url || safe, status: 'pestaña', ts, sha256: entry.sha256, chars: h.length, truncated: h.length > EVIDENCE_MAX_CHARS, body: h.slice(0, EVIDENCE_MAX_CHARS) }
  };
  q.results.push(r);
  await cacheAvatar(r);
  persistSession();
  return r;
}

/* ---------- 0.10: autocomprobación de fuentes ----------
   Ejecuta las fuentes activas contra un correo y un usuario de control (cuentas de trabajo que el investigador
   sabe registradas) sin tocar la sesión. Sirve para detectar fuentes rotas o bloqueadas antes de usarlas. */
export async function runDiagnostic({ email, username }, onRow, signal) {
  const trace = [];
  const requester = createRequester({ trace, timeout: state.settings.timeout, signal, cooldowns: hostCooldowns });
  const makeCtx = (...args) => Object.assign(requester(...args), { settings: { ...state.settings }, keys: { ...state.keys } });
  const jobs = [];
  if (username) activeSources('username').forEach(s => jobs.push([s, username]));
  if (email) activeSources('email').forEach(s => jobs.push([s, email]));
  const rows = [];
  await pool(jobs, state.settings.concurrency, async ([s, value]) => {
    const t0 = performance.now();
    let res;
    if (s.valid && !s.valid.test(value)) res = { status: 'na', reason: 'Formato no admitido por la plataforma' };
    else {
      try { res = (await s.check(value, makeCtx(s.id, 'DIAG'))) || UNK('Sin respuesta'); }
      catch (e) { res = UNK(errorReason(e, signal)); }
    }
    const row = { id: s.id, name: s.name, type: U.isEmail(value) ? 'email' : 'username', status: res.status, reason: res.reason || '', ms: Math.round(performance.now() - t0) };
    rows.push(row);
    onRow && onRow(row);
  }, signal);
  const out = { ts: new Date().toISOString(), email: email || null, username: username || null, rows };
  try { await chrome.storage.local.set({ rhHealth: out }); } catch { /* */ }
  return out;
}
