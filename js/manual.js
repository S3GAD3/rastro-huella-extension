/* RASTRO · HUELLA 0.9.0 — comprobaciones manuales y capturas de pestaña
   - Veredicto manual sobre un resultado (existe / no existe / no concluyente) con nota y URL.
   - Capturas enviadas desde el navegador (menú contextual o selector de pestañas): imagen visible,
     HTML y hashes. Se emparejan solas con el resultado pendiente cuya URL de perfil coincide y se
     interpretan con el mismo lector que la verificación en pestaña.
   - Lista de búsquedas manuales realizadas (diligencia documentada en el informe).
   Todo lo que añade el investigador queda marcado como tal en la sesión y en las exportaciones. */
import * as U from './util.js';
import { state, addPivot, sourceById, computeConfidence, persistSession } from './engine.js';
import { tabParse } from './sources.js';

export const VERDICT_LABEL = { found: 'Existe', notfound: 'No existe', unknown: 'No concluyente', info: 'Evidencia aportada' };
export const MANUAL_STATUS = { pendiente: 'Pendiente', abierto: 'Abierto', sin_resultado: 'Revisado · sin resultados', con_hallazgo: 'Revisado · con hallazgo' };
export const ORIGIN_LABEL = { auto: 'automático', tab: 'pestaña', manual: 'manual', capture: 'captura', external: 'externo' };

/* Origen del dato de un resultado: automático, pestaña, manual, captura o proveedor externo */
export function originOf(r) {
  if (r.captureId) return 'capture';
  if (r.manualVerdict || r.manual) return 'manual';
  if (r.provenance) return 'external';
  if (r.viaTab) return 'tab';
  return 'auto';
}

/* ---------- Normalización de URL de perfil para emparejar capturas ---------- */
export function normProfileUrl(u) {
  try {
    const x = new URL(String(u));
    const keepQuery = /member\.php|profile\.php|memberlist|user$|search\/users/i.test(x.pathname);
    const q = keepQuery ? [...x.searchParams.entries()].filter(([k]) => /^(id|username|u|un|keyword|mode)$/i.test(k)).sort().map(([k, v]) => `${k}=${v}`).join('&') : '';
    return (x.hostname.replace(/^(www|m|mobile|web|es|old)\./i, '') + decodeURIComponent(x.pathname).replace(/\/+$/, '') + (q ? '?' + q : '')).toLowerCase();
  } catch { return null; }
}
const platformWord = s => U.normText(s).replace(/[^a-z0-9.\s]/g, ' ').trim().split(/\s+/)[0] || '';

/* Resultados de la sesión que corresponden a la URL capturada (más fiable primero) */
export function matchCapture(cap) {
  const target = normProfileUrl(cap.url);
  if (!target) return [];
  const h = U.urlToHandle(cap.url);
  const out = [];
  for (const q of state.session.queries) {
    for (const r of q.results) {
      const s = sourceById(r.source);
      if (!s || !s.profileUrl || !['unknown', 'notfound', 'found', 'na'].includes(r.status)) continue;
      let score = 0;
      try { if (normProfileUrl(s.profileUrl(q.value)) === target) score = 3; } catch { /* */ }
      if (!score && r.profile && r.profile.url && normProfileUrl(r.profile.url) === target) score = 3;
      if (!score && h && h.handle.toLowerCase() === String(q.value).toLowerCase() && platformWord(h.platform) === platformWord(r.name)) score = 2;
      if (score) out.push({ r, q, s, score: score + (r.status === 'unknown' ? 0.5 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/* Lectura de la página capturada con el intérprete de la fuente (mismo que la verificación en pestaña) */
export function readCapture(cap, m) {
  if (!cap || !m) return null;
  try { return tabParse(m.s, { url: cap.url, title: cap.title || '', html: cap.html || '', challenge: false }, m.q.value); }
  catch (e) { return { status: 'unknown', reason: 'No se pudo interpretar la captura: ' + (e.message || e) }; }
}

function traceManual(r, kind, url, sha, detail) {
  state.session.trace.push({ ts: new Date().toISOString(), query: r.query, source: r.source, tag: kind, method: kind === 'captura' ? 'CAPTURA' : 'MANUAL',
    url: url || r.profileUrl || '', status: detail, ms: null, bytes: null, sha256: sha || null, finalUrl: null, error: null, attempt: 1 });
}

/**
 * Aplica la valoración del investigador a un resultado existente.
 * verdict: 'found' | 'notfound' | 'unknown'; profile: perfil leído de una captura (opcional)
 */
export function applyVerdict(r, { verdict, note = '', url = '', profile = null, capture = null } = {}) {
  if (!['found', 'notfound', 'unknown'].includes(verdict)) throw new Error('Veredicto no válido');
  const q = state.session.queries.find(x => x.id === r.query);
  if (!q) throw new Error('Consulta no encontrada');
  const ts = new Date().toISOString();
  const nr = { ...r };
  nr.autoResult = r.autoResult || { status: r.status, reason: r.reason || null, ts: r.ts || null, snapshot: { ...r } };
  nr.manualVerdict = { verdict, note: String(note || '').slice(0, 4000), url: U.safeUrl(url) || null, ts, captureId: capture ? capture.id : null };
  nr.status = verdict;
  nr.ts = ts;
  const capTxt = capture ? `Captura ${capture.id} (${U.utc(capture.ts)}), SHA-256 HTML ${String(capture.sha256Html || '—').slice(0, 16)}…${capture.sha256Img ? `, imagen ${capture.sha256Img.slice(0, 16)}…` : ''}` : '';
  if (verdict === 'found') {
    const base = profile ? { ...profile } : { bio: nr.manualVerdict.note || 'Existencia comprobada manualmente por el investigador' };
    base.url = base.url || nr.manualVerdict.url || (capture && capture.url) || r.profileUrl || null;
    nr.profile = base;
    nr.evidenceType = capture ? 'Captura de pestaña valorada por el investigador' : 'Comprobación manual del investigador';
    nr.basis = capture ? `${capTxt}. Datos leídos de la página capturada; la valoración es del investigador.` : 'Valoración del investigador al revisar la plataforma; no hay respuesta automática que la respalde.';
    delete nr.reason;
    nr.pivots = U.derivePivots(nr.profile, r.name);
    nr.pivots.forEach(x => addPivot(x, r.query));
  } else {
    delete nr.profile;
    nr.pivots = [];
    nr.reason = verdict === 'notfound' ? `No existe según comprobación ${capture ? 'con captura' : 'manual'}${nr.manualVerdict.note ? ': ' + nr.manualVerdict.note : ''}`
      : `Revisado a mano sin conclusión${nr.manualVerdict.note ? ': ' + nr.manualVerdict.note : ''}`;
    nr.evidenceType = capture ? 'Captura de pestaña valorada por el investigador' : 'Comprobación manual del investigador';
    nr.basis = capture ? capTxt : 'Valoración del investigador.';
  }
  delete nr.control;
  if (capture) {
    nr.captureId = capture.id;
    nr.responseSha256 = capture.sha256Html || null;
    nr.evidence = { url: capture.url, status: 'captura', ts: capture.ts, sha256: capture.sha256Html, chars: (capture.html || '').length, truncated: !!capture.truncated, body: String(capture.html || '').slice(0, 400000), manual: true };
    const c = state.session.captures.find(x => x.id === capture.id);
    if (c) { c.status = 'aplicada'; c.linked = [...(c.linked || []).filter(l => !(l.query === r.query && l.source === r.source)), { query: r.query, source: r.source, verdict }]; }
  }
  traceManual(nr, capture ? 'captura' : 'manual', nr.manualVerdict.url || (capture && capture.url), capture && capture.sha256Html, VERDICT_LABEL[verdict]);
  const i = q.results.indexOf(r);
  if (i >= 0) q.results[i] = nr; else q.results.push(nr);
  computeConfidence();
  persistSession();
  return nr;
}

/* Deshace la valoración manual y recupera el resultado automático original */
export function undoVerdict(r) {
  if (!r.manualVerdict) return r;
  const q = state.session.queries.find(x => x.id === r.query);
  const a = r.autoResult || {};
  let nr;
  if (a.snapshot) nr = { ...a.snapshot };                // ficha, identificadores, control y evidencia originales
  else {                                                 // valoración hecha antes de la 0.11.1: no se guardó la ficha
    nr = { ...r, status: a.status || 'unknown', reason: a.reason || 'Resultado automático restaurado', ts: a.ts || r.ts };
    ['manualVerdict', 'autoResult', 'profile', 'evidenceType', 'basis', 'captureId', 'evidence', 'responseSha256'].forEach(k => delete nr[k]);
    nr.pivots = [];
  }
  if (r.captureId) { const c = state.session.captures.find(x => x.id === r.captureId); if (c) c.linked = (c.linked || []).filter(l => !(l.query === r.query && l.source === r.source)); }
  traceManual(nr, 'manual', '', null, 'valoración retirada');
  const i = q ? q.results.indexOf(r) : -1;
  if (i >= 0) q.results[i] = nr;
  computeConfidence();
  persistSession();
  return nr;
}

/* Hallazgo manual libre (p. ej. desde una búsqueda manual o una captura sin perfil asociado) */
export function addManualFinding(qid, { title = '', url = '', note = '', via = 'Hallazgo manual', capture = null, platform = '' } = {}) {
  const q = state.session.queries.find(x => x.id === qid);
  if (!q) throw new Error('Selecciona una consulta');
  const safe = U.safeUrl(url || (capture && capture.url));
  if (!safe) throw new Error('Indica una URL HTTP o HTTPS válida');
  const ts = new Date().toISOString();
  const id = (capture ? 'capture-' + capture.id : 'manual-') + '-' + Date.now().toString(36);
  const r = {
    source: id, name: platform || (capture ? 'Captura aportada' : 'Hallazgo manual'), cat: capture ? 'Captura manual' : 'Hallazgo manual', status: 'info',
    query: q.id, ts, manual: true, reliability: 'manual',
    evidenceType: capture ? 'Captura aportada por el investigador' : 'Hallazgo aportado por el investigador',
    basis: `${via}. ${capture ? `Captura ${capture.id}, SHA-256 HTML ${String(capture.sha256Html || '—').slice(0, 16)}…` : 'URL y nota aportadas; la página no se ha descargado.'}`,
    profile: { url: safe, displayName: title || (capture && capture.title) || null, bio: note || (capture && capture.selection) || null, extra: { 'Procedencia': via, 'Registro UTC': ts } },
    manualVerdict: { verdict: 'info', note, url: safe, ts, captureId: capture ? capture.id : null }
  };
  if (capture) {
    r.captureId = capture.id;
    r.responseSha256 = capture.sha256Html || null;
    r.evidence = { url: capture.url, status: 'captura', ts: capture.ts, sha256: capture.sha256Html, chars: (capture.html || '').length, truncated: !!capture.truncated, body: String(capture.html || '').slice(0, 400000), manual: true };
    const c = state.session.captures.find(x => x.id === capture.id);
    if (c) { c.status = 'evidencia'; c.linked = [...(c.linked || []), { query: q.id, source: id, verdict: 'info' }]; }
  }
  traceManual(r, capture ? 'captura' : 'manual', safe, capture && capture.sha256Html, 'hallazgo aportado');
  q.results.push(r);
  persistSession();
  return r;
}

/* ---------- Lista de búsquedas manuales ---------- */
export const manualKey = (qid, name) => qid + '|' + name;
export function manualCheck(qid, name) { return state.session.manualChecks.get(manualKey(qid, name)) || null; }
export function setManualCheck(qid, name, url, status, note) {
  const k = manualKey(qid, name);
  const prev = state.session.manualChecks.get(k) || { query: qid, name, url, status: 'pendiente', opened: null, ts: null, note: '' };
  const now = new Date().toISOString();
  const next = { ...prev, url: url || prev.url, ts: now };
  if (status === 'abierto') { next.opened = next.opened || now; if (prev.status === 'pendiente') next.status = 'abierto'; }
  else if (status) next.status = status;
  if (note !== undefined) next.note = String(note || '').slice(0, 4000);
  state.session.manualChecks.set(k, next);
  persistSession();
  return next;
}

/* ---------- Capturas ---------- */
export const captureMeta = c => ({
  id: c.id, ts: c.ts, url: c.url, title: c.title, via: c.via, sha256Html: c.sha256Html, sha256Img: c.sha256Img || null,
  htmlChars: (c.html || '').length || c.htmlChars || 0, imgBytes: c.imgBytes || 0, imgType: c.imgType || null, truncated: !!c.truncated,
  selection: c.selection ? String(c.selection).slice(0, 2000) : null, sha256Selection: c.sha256Selection || null, linkUrl: c.linkUrl || null,
  errors: c.errors || [], status: c.status || 'nueva', linked: c.linked || [], note: c.note || ''
});
export function registerCapture(c) {
  const S = state.session;
  if (S.captures.some(x => x.id === c.id)) return S.captures.find(x => x.id === c.id);
  const m = captureMeta(c);
  S.captures.push(m);
  S.trace.push({ ts: c.ts, query: '—', source: 'captura', tag: 'captura', method: 'CAPTURA', url: c.url, status: 'recibida', ms: null,
    bytes: (c.html || '').length || null, sha256: c.sha256Html || null, finalUrl: null, error: (c.errors || []).join(' · ') || null, attempt: 1 });
  persistSession();
  return m;
}
