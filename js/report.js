/* RASTRO · HUELLA — informe de resultados y exportaciones
   El informe se centra en las cuentas localizadas y su vínculo con el objetivo.
   El detalle técnico (trazabilidad, campos completos, respuestas) va en anexos con su propio hash. */
import * as U from './util.js';
import { state, allResults, countResults, correlationData, isDirectOnly, serializeSession, computeConfidence } from './engine.js';
import { originOf, ORIGIN_LABEL, VERDICT_LABEL, MANUAL_STATUS } from './manual.js';

export const STATUS_LABEL = { found: 'ENCONTRADO', notfound: 'NO ENCONTRADO', unknown: 'INDETERMINADO', na: 'NO APLICA', info: 'INFO', pending: 'CONSULTANDO…' };
export const CONTROL_LABEL = { ok: 'verificado con identificador de control', inconclusive: 'control no concluyente', skip: null };
const CONF_ORDER = { alta: 0, media: 1, baja: 2 };
const qLabel = q => `${q.type === 'email' ? 'correo' : 'usuario'} ${q.value}`;

/* Campos completos de un perfil (anexo técnico y CSV) */
export function profileFields(p, r = {}) {
  const posts = p.postsLabel ? p.postsLabel[0].toUpperCase() + p.postsLabel.slice(1) : 'Publicaciones';
  return [
    ['Tipo de evidencia', r.evidenceType], ['Fundamento', r.basis], ['Cobertura', r.coverage ? JSON.stringify(r.coverage) : null], ['Respuestas de soporte', r.proofs ? JSON.stringify(r.proofs) : null],
    ['URL', p.url], ['Nombre mostrado', p.displayName], ['Usuario', p.username], ['Biografía', p.bio],
    ['Seguidores', p.followers], ['Seguidos', p.following], [posts, p.posts],
    ['Ubicación', p.location], ['Web', p.website], ['Alta', U.date(p.created)], ['Última actividad', U.date(p.lastActive)],
    ['Verificación', p.verified], ['Privada', p.private === true ? 'Sí' : null], ['Correos', (p.emails || []).join(', ')],
    ['Avatar', p.avatar], ['SHA-256 avatar', r.avatarSha256], ['Portada', p.banner], ['Control', CONTROL_LABEL[r.control]], ['SHA-256 respuesta', r.responseSha256],
    ['Origen del dato', ORIGIN_LABEL[originOf(r)]], ['Valoración manual', r.manualVerdict ? `${VERDICT_LABEL[r.manualVerdict.verdict]} · ${U.utc(r.manualVerdict.ts)}${r.manualVerdict.note ? ' · ' + r.manualVerdict.note : ''}` : null],
    ['Resultado automático previo', r.autoResult ? `${STATUS_LABEL[r.autoResult.status] || r.autoResult.status}${r.autoResult.reason ? ' · ' + r.autoResult.reason : ''}` : null], ['Captura', r.captureId],
    ...Object.entries(p.extra || {}).map(([k, v]) => [k, v === true ? 'Sí' : v])
  ].filter(([, v]) => !U.isEmpty(v) && v !== false);
}

/* Datos clave en una línea */
function keyFacts(p) {
  return [
    U.date(p.created) && `alta ${U.date(p.created)}`,
    p.location && `ubicación: ${p.location}`,
    !U.isEmpty(p.followers) && `${U.num(p.followers)} seguidores`,
    U.date(p.lastActive) && `última actividad ${U.date(p.lastActive)}`,
    p.website && `web: ${p.website}`
  ].filter(Boolean).join(' · ');
}
const accountTitle = (r) => {
  const p = r.profile || {};
  const parts = [p.displayName, p.username && '@' + String(p.username).replace(/^@/, '')].filter(Boolean);
  return parts.length ? parts.join(' ') : (p.existenceOnly ? 'cuenta registrada (sin perfil público)' : '');
};

const shortReason = r => (r || 'Sin respuesta').replace(/^Respuesta no concluyente /, '').replace(/ de la plataforma/, '');
function groupByReason(list) {
  const m = new Map();
  list.forEach(r => { const k = shortReason(r.reason); if (!m.has(k)) m.set(k, []); m.get(k).push(r.name); });
  return [...m.entries()].map(([reason, names]) => ({ reason, names }));
}

/* Modelo de datos común para TXT y HTML */
export function reportModel() {
  computeConfidence();
  const S = state.session;
  const results = allResults();
  const found = results.filter(r => r.status === 'found')
    .sort((a, b) => CONF_ORDER[a.confidence] - CONF_ORDER[b.confidence] || a.name.localeCompare(b.name, 'es'));
  const qById = Object.fromEntries(S.queries.map(q => [q.id, q]));
  const strongPivots = [...S.pivots.values()].filter(x => !isDirectOnly(x) && ![...x.via].every(v => v === 'Derivado del correo') && !x.searched);
  const pending = results.filter(r => r.status === 'unknown');
  const pendingBySource = new Map();
  pending.forEach(r => { if (!pendingBySource.has(r.name)) pendingBySource.set(r.name, r); });
  return {
    S, qById,
    linked: found.filter(r => r.confidence !== 'baja'),
    aliasOnly: found.filter(r => r.confidence === 'baja'),
    info: results.filter(r => r.status === 'info'),
    pivots: {
      emails: strongPivots.filter(x => x.type === 'email').map(x => x.value),
      users: strongPivots.filter(x => x.type === 'username').map(x => x.value),
      urls: strongPivots.filter(x => x.type === 'url').map(x => x.value)
    },
    pending: [...pendingBySource.values()],
    pendingGroups: groupByReason([...pendingBySource.values()]),
    discarded: [...S.unreliable.keys()].map(id => (results.find(r => r.source === id) || {}).name || id),
    totals: countResults(results),
    avatars: correlationData().avatars,
    manual: results.filter(r => r.manualVerdict),
    leaks: results.filter(r => r.status === 'info' && r.leak),
    captures: (S.captures || []).slice(),
    checks: [...(S.manualChecks || new Map()).values()].filter(c => c.status !== 'pendiente'),
    matrix: S.queries.map(q => ({ q, by: ['found', 'info', 'unknown', 'notfound', 'na'].map(st => [st, q.results.filter(r => r.status === st).map(r => r.name).sort((a, b) => a.localeCompare(b, 'es'))]) }))
  };
}

/* ---------- TXT canónico (el hash se calcula sobre este texto) ---------- */
export function buildTxt(generated, f, annex) {
  const m = reportModel();
  const L = [];
  const line = (s = '') => L.push(s);
  const hr = c => line(c.repeat(72));
  hr('=');
  line('RASTRO · HUELLA — INFORME DE RESULTADOS');
  hr('=');
  line(`Expediente: ${f.exp || '—'}    Agente/TIP: ${f.agent || '—'}`);
  line(`Fecha: ${U.utc(generated)}    Herramienta: RASTRO · HUELLA v${U.VERSION} · sesión ${m.S.id}`);
  if (f.notes) line(`Observaciones: ${f.notes.replace(/\s*\n\s*/g, ' / ')}`);
  line();
  line('IDENTIFICADORES CONSULTADOS');
  m.S.queries.forEach(q => line(`  ${q.id}  ${qLabel(q)}  (${q.origin})`));
  line();
  line('RESUMEN');
  line(`  Cuentas con vínculo al objetivo: ${m.linked.length} (alta ${m.linked.filter(r => r.confidence === 'alta').length} · media ${m.linked.filter(r => r.confidence === 'media').length})`);
  line(`  Coincidencias solo de alias:     ${m.aliasOnly.length}`);
  line(`  Pendientes de comprobar a mano:  ${m.pending.length}`);
  line();

  hr('-'); line('A. CUENTAS CON VÍNCULO AL OBJETIVO'); hr('-');
  if (!m.linked.length) line('  Ninguna.');
  m.linked.forEach(r => {
    const p = r.profile || {};
    line(`  [${r.confidence.toUpperCase()}] ${r.name}${accountTitle(r) ? ' — ' + accountTitle(r) : ''}`);
    if (p.url && !p.existenceOnly) line(`         ${p.url}`);
    const kf = keyFacts(p);
    if (kf) line(`         ${kf}`);
    if (r.evidenceType) line(`         Evidencia: ${r.evidenceType}. ${r.basis || ''}`);
    line(`         Vínculo: ${r.why.join('; ')}`);
    line(`         Origen: ${m.qById[r.query] ? qLabel(m.qById[r.query]) : r.query}`);
  });
  line();

  hr('-'); line('B. COINCIDENCIAS SOLO DE ALIAS (pueden ser otras personas)'); hr('-');
  if (!m.aliasOnly.length) line('  Ninguna.');
  m.aliasOnly.forEach(r => line(`  ${r.name}${accountTitle(r) ? ' — ' + accountTitle(r) : ''} — ${(r.profile && r.profile.url) || r.profileUrl || ''}`));
  line();

  if (m.pivots.emails.length || m.pivots.users.length || m.pivots.urls.length || m.info.length) {
    hr('-'); line('C. DATOS DE INTERÉS PARA CONTINUAR'); hr('-');
    if (m.pivots.emails.length) line(`  Correos: ${m.pivots.emails.join(', ')}`);
    if (m.pivots.users.length) line(`  Usuarios: ${m.pivots.users.join(', ')}`);
    if (m.pivots.urls.length) line(`  Enlaces: ${m.pivots.urls.join(', ')}`);
    m.info.forEach(r => { line(`  ${r.name}${r.evidenceType ? ' [' + r.evidenceType + ']' : ''}: ${(r.profile && (r.profile.displayName && r.leak ? r.profile.displayName + ' · ' : '') + (r.profile.bio || '')) || ''}`); if(r.profile?.url) line(`    Fuente: ${r.profile.url}`); (r.mentions || []).slice(0, 25).forEach(x => line(`    - ${x.url} — «${String(x.snippet || '').replace(/\s+/g, ' ').slice(0, 200)}»`)); if(r.basis) line(`    Alcance: ${r.basis}`); });
    line();
  }

  if (m.pending.length) {
    hr('-'); line('D. PENDIENTE DE COMPROBACIÓN MANUAL'); hr('-');
    m.pendingGroups.forEach(g => line(`  ${g.reason}: ${g.names.join(', ')}`));
    line('  Enlaces para comprobar:');
    m.pending.forEach(r => { const u = (r.profile && r.profile.url) || r.profileUrl; if (u) line(`    - ${r.name}: ${u}`); });
    line();
  }

  if (m.manual.length || m.checks.length) {
    hr('-'); line('E. COMPROBACIONES DEL INVESTIGADOR'); hr('-');
    m.manual.forEach(r => {
      const v = r.manualVerdict;
      line(`  [${(VERDICT_LABEL[v.verdict] || v.verdict).toUpperCase()}] ${r.name} · ${m.qById[r.query] ? qLabel(m.qById[r.query]) : r.query} · ${U.utc(v.ts)}`);
      const u = v.url || (r.profile && r.profile.url) || r.profileUrl;
      if (u) line(`         ${u}`);
      if (v.note) line(`         Nota: ${v.note.replace(/\s*\n\s*/g, ' / ')}`);
      if (r.captureId) line(`         Captura ${r.captureId} · SHA-256 HTML ${r.responseSha256 || '—'}`);
      if (r.autoResult) line(`         Resultado automático previo: ${STATUS_LABEL[r.autoResult.status] || r.autoResult.status}${r.autoResult.reason ? ' (' + r.autoResult.reason + ')' : ''}`);
    });
    if (m.checks.length) {
      line('  Búsquedas manuales realizadas:');
      m.checks.forEach(c => line(`    - ${c.query} · ${c.name}: ${MANUAL_STATUS[c.status] || c.status}${c.opened ? ' · abierta ' + U.utc(c.opened) : ''}${c.note ? ' · ' + c.note : ''}`));
    }
    line();
  }

  if (m.captures.length) {
    hr('-'); line('F. CAPTURAS DE PÁGINA APORTADAS'); hr('-');
    m.captures.forEach(c => {
      line(`  ${c.id} · ${U.utc(c.ts)} · ${c.via || ''} · ${c.status || 'nueva'}`);
      line(`         ${c.url}`);
      if (c.title) line(`         Título: ${c.title}`);
      line(`         SHA-256 HTML: ${c.sha256Html || '—'}${c.truncated ? ' (HTML truncado)' : ''}`);
      if (c.sha256Img) line(`         SHA-256 imagen: ${c.sha256Img}`);
      if (c.selection) line(`         Selección: ${String(c.selection).replace(/\s*\n\s*/g, ' / ').slice(0, 500)}`);
      if ((c.linked || []).length) line(`         Asociada a: ${c.linked.map(l => `${l.query}/${l.source} (${VERDICT_LABEL[l.verdict] || l.verdict})`).join(', ')}`);
    });
    line();
  }

  hr('-'); line('G. PLATAFORMAS CONSULTADAS'); hr('-');
  m.matrix.forEach(({ q, by }) => {
    line(`  ${q.id} ${qLabel(q)}`);
    by.filter(([, names]) => names.length).forEach(([st, names]) => line(`    ${STATUS_LABEL[st]} (${names.length}): ${names.join(', ')}`));
  });
  line();

  if (annex) {
    hr('='); line('ANEXO TÉCNICO'); hr('=');
    allResults().filter(r => r.status === 'found' || r.status === 'info').forEach(r => {
      line(`[${r.query}] ${r.name} · fiabilidad ${r.reliability || '—'} · consultado ${U.utc(r.ts)}`);
      profileFields(r.profile || {}, r).forEach(([k, v]) => line(`     ${k}: ${String(v).replace(/\s*\n\s*/g, ' / ')}`));
    });
    line();
    line(`Trazabilidad (${m.S.trace.length} peticiones): UTC | consulta | fuente | tipo | HTTP | ms | SHA-256 | URL`);
    m.S.trace.forEach(t => line([t.ts, t.query, t.source, t.tag || 'consulta', t.status ?? '---', t.ms ?? '', t.sha256 || '', t.url + (t.error ? ' ERROR: ' + t.error : '')].join(' | ')));
    line();
  }

  hr('-');
  line(`Fuentes consultadas: ${m.totals.found + m.totals.notfound + m.totals.unknown + m.totals.na + m.totals.info} comprobaciones en ${m.S.queries.length} consultas.`);
  if (m.discarded.length) line(`Fuentes descartadas por no distinguir perfiles inexistentes: ${m.discarded.join(', ')}.`);
  if (f.traceHash) line(`Anexo de trazabilidad (CSV, ${m.S.trace.length} peticiones) SHA-256: ${f.traceHash}`);
  line('Nota: una coincidencia de alias es un indicio y no acredita por sí sola la identidad del titular.');
  line('La línea siguiente contiene el SHA-256 (UTF-8) de todo el texto anterior.');
  return L.join('\n') + '\n';
}

/* ---------- HTML imprimible (compacto) ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const urlCell = u => u ? `<span class="u">${esc(u)}</span>` : '';

export function buildHtml(snap) {
  const m = reportModel();
  const f = snap.fields;
  const nHigh = m.linked.filter(r => r.confidence === 'alta').length;
  const ref = r => `<small>[${esc(r.query)}] ${esc(m.qById[r.query]?.value || '')}</small><br>`;
  const linkedRows = m.linked.map(r => {
    const p = r.profile || {};
    const av = (snap.avatarImgs || {})[r.avatarLocal];
    const nid = (p.extra || {})['ID numérico'];
    return `<tr><td><b class="c-${r.confidence}">${r.confidence.toUpperCase()}</b></td><td>${av ? `<img class="av" alt="" src="${esc(av)}">` : ''}<b>${esc(r.name)}</b><br>${ref(r)}${esc(accountTitle(r))}${nid ? `<br>ID ${esc(nid)}` : ''}<br>${p.existenceOnly ? '' : urlCell(p.url)}</td><td>${esc(keyFacts(p)) || '—'}</td><td>${esc(r.evidenceType || '')}<br>${esc(r.basis || '')}<br>${esc(r.why.join('; '))}</td></tr>`;
  }).join('');
  const aliasRows = m.aliasOnly.map(r => `<tr><td>${ref(r)}${(snap.avatarImgs || {})[r.avatarLocal] ? `<img class="av" alt="" src="${esc(snap.avatarImgs[r.avatarLocal])}">` : ''}${esc(r.name)}</td><td>${esc(accountTitle(r))}${(r.profile?.extra || {})['ID numérico'] ? ` · ID ${esc(r.profile.extra['ID numérico'])}` : ''}</td><td>${urlCell((r.profile && r.profile.url) || r.profileUrl)}</td></tr>`).join('');
  const interest = [
    m.pivots.emails.length && `<li><b>Correos:</b> ${esc(m.pivots.emails.join(', '))}</li>`,
    m.pivots.users.length && `<li><b>Usuarios:</b> ${esc(m.pivots.users.join(', '))}</li>`,
    m.pivots.urls.length && `<li><b>Enlaces:</b> ${esc(m.pivots.urls.join(', '))}</li>`,
    ...m.info.map(r => `<li>${ref(r)}<b>${esc(r.name)}:</b> ${esc((r.profile && r.profile.bio) || '')}<br>${urlCell(r.profile?.url)}${(r.mentions || []).length ? `<ul>${r.mentions.slice(0, 25).map(x => `<li>${urlCell(x.url)}<br><span class="small">${esc(x.title || '')} — «${esc(String(x.snippet || '').slice(0, 280))}»</span></li>`).join('')}</ul>` : ''}<br>${esc(r.basis || '')}</li>`)
  ].filter(Boolean).join('');
  const imgs = snap.captureImgs || {};
  const manualRows = m.manual.map(r => { const v = r.manualVerdict; const u = v.url || (r.profile && r.profile.url) || r.profileUrl; return `<tr><td><b>${esc(VERDICT_LABEL[v.verdict] || v.verdict)}</b></td><td><b>${esc(r.name)}</b><br>${esc(m.qById[r.query] ? qLabel(m.qById[r.query]) : r.query)}<br>${urlCell(u)}</td><td>${esc(v.note || '')}${r.autoResult ? `<br><span class="small">Automático previo: ${esc(STATUS_LABEL[r.autoResult.status] || r.autoResult.status)}${r.autoResult.reason ? ' · ' + esc(r.autoResult.reason) : ''}</span>` : ''}</td><td>${esc(U.utc(v.ts))}${r.captureId ? `<br>Captura ${esc(r.captureId)}` : ''}</td></tr>`; }).join('');
  const checkRows = m.checks.map(c => `<tr><td>${esc(c.query)}</td><td>${esc(c.name)}<br>${urlCell(c.url)}</td><td>${esc(MANUAL_STATUS[c.status] || c.status)}</td><td>${esc(c.opened ? U.utc(c.opened) : '')}</td><td>${esc(c.note || '')}</td></tr>`).join('');
  const capBlocks = m.captures.map(c => `<div class="cap"><h3>${esc(c.id)} · ${esc(c.title || '')}</h3><p class="small">${urlCell(c.url)}<br>${esc(U.utc(c.ts))} · ${esc(c.via || '')} · estado: ${esc(c.status || 'nueva')}${(c.linked || []).length ? ' · asociada a ' + esc(c.linked.map(l => `${l.query}/${l.source}`).join(', ')) : ''}<br>SHA-256 HTML: <span class="hash">${esc(c.sha256Html || '—')}</span>${c.sha256Img ? `<br>SHA-256 imagen: <span class="hash">${esc(c.sha256Img)}</span>` : ''}</p>${c.selection ? `<blockquote>${esc(c.selection)}</blockquote>` : ''}${imgs[c.id] ? `<img class="shot" alt="Captura ${esc(c.id)}" src="${esc(imgs[c.id])}">` : ''}</div>`).join('');
  const matrixRows = m.matrix.map(({ q, by }) => `<tr><td><b>${esc(q.id)}</b><br>${esc(qLabel(q))}</td><td>${by.filter(([, n]) => n.length).map(([st, n]) => `<b class="st-${st}">${esc(STATUS_LABEL[st])} (${n.length}):</b> ${esc(n.join(', '))}`).join('<br>')}</td></tr>`).join('');
  const pendingRows = m.pending.map(r => `<tr><td>${ref(r)}${esc(r.name)}</td><td>${esc(shortReason(r.reason))}</td><td>${urlCell((r.profile && r.profile.url) || r.profileUrl)}</td></tr>`).join('');
  const annex = snap.annex ? `<h2>Anexo técnico</h2>${allResults().filter(r => r.status === 'found' || r.status === 'info').map(r =>
    `<h3>[${esc(r.query)}] ${esc(r.name)}</h3><table class="kv">${profileFields(r.profile || {}, r).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`).join('')}` : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>RASTRO · HUELLA — ${esc(f.exp || m.S.id)}</title>
<style>body{font:13px/1.48 Arial,Helvetica,sans-serif;color:#111;margin:24px auto;padding:0 16px;max-width:1100px}h1,h2{color:#10365b}tr:nth-child(even){background:#f4f8fc}tr{break-inside:avoid}small{color:#385b78}
h1{font-size:17px;margin:0 0 4px;letter-spacing:.04em}h2{font-size:12.5px;text-transform:uppercase;letter-spacing:.06em;border-bottom:1.5px solid #111;margin:18px 0 6px;padding-bottom:2px}
h3{font-size:12px;margin:10px 0 2px}.meta{color:#333;margin:0 0 10px}.meta b{color:#111}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top;word-break:break-word}th{background:#efefef;font-size:11px}
.u{font-family:Consolas,monospace;font-size:10.5px;color:#225}.kv th{width:160px}
.sum{display:flex;gap:10px;margin:8px 0}.sum div{border:1px solid #bbb;padding:6px 10px;flex:1}.sum b{display:block;font-size:18px}
.c-alta{color:#0a6b28}.c-media{color:#9a6700}.small{color:#555;font-size:10.5px}.foot{margin-top:16px;border-top:1px solid #999;padding-top:6px;font-size:10.5px;color:#333}
.hash{font-family:Consolas,monospace;word-break:break-all}ul{margin:4px 0;padding-left:18px}
.st-found{color:#0a6b28}.st-info{color:#4b3fb0}.st-unknown{color:#9a6700}.st-notfound,.st-na{color:#555}
.av{width:42px;height:42px;object-fit:cover;border-radius:4px;float:left;margin:0 6px 2px 0;border:1px solid #bbb}.cap{border:1px solid #ccc;padding:6px 8px;margin:8px 0;page-break-inside:avoid}.shot{max-width:100%;border:1px solid #999;margin-top:4px}blockquote{margin:4px 0;padding:4px 8px;border-left:3px solid #999;background:#f6f6f6;white-space:pre-wrap}
.sum div.warn{border-color:#c9a227}@media print{body{margin:10mm}}</style></head><body>
<h1>RASTRO · HUELLA — Informe de resultados</h1>
<p class="meta"><b>Expediente:</b> ${esc(f.exp || '—')} &nbsp; <b>Agente/TIP:</b> ${esc(f.agent || '—')} &nbsp; <b>Fecha:</b> ${esc(U.utc(snap.generated))}<br>
<b>Consultas:</b> ${m.S.queries.map(q => `${esc(q.id)} ${esc(qLabel(q))}`).join(' · ')}${f.notes ? `<br><b>Observaciones:</b> ${esc(f.notes)}` : ''}</p>
<div class="sum"><div><b>${m.linked.length}</b>cuentas con vínculo (${nHigh} alta)</div><div><b>${m.aliasOnly.length}</b>coincidencias solo de alias</div><div><b>${m.info.length}</b>datos de inteligencia${m.leaks.length ? ` (${m.leaks.length} de filtraciones)` : ''}</div><div class="${m.pending.length ? 'warn' : ''}"><b>${m.pending.length}</b>pendientes de comprobar</div><div><b>${m.manual.length + m.captures.length}</b>aportaciones del investigador</div></div>
<p>El vínculo indica coincidencias entre fuentes. La atribución de identidad requiere comprobación independiente. Un bloqueo deja la consulta pendiente.</p>
<h2>A. Cuentas con vínculo al objetivo</h2>
${linkedRows ? `<table><tr><th style="width:60px">Confianza</th><th style="width:34%">Cuenta</th><th>Datos</th><th style="width:28%">Vínculo</th></tr>${linkedRows}</table>` : '<p>Ninguna.</p>'}
<h2>B. Coincidencias solo de alias</h2><p class="small">Existe una cuenta con ese alias, pero nada la vincula aún con el objetivo: puede pertenecer a otra persona.</p>
${aliasRows ? `<table><tr><th style="width:22%">Plataforma</th><th style="width:30%">Cuenta</th><th>URL</th></tr>${aliasRows}</table>` : '<p>Ninguna.</p>'}
${interest ? `<h2>C. Datos de interés para continuar</h2><ul>${interest}</ul>` : ''}
${m.pending.length ? `<h2>D. Pendiente de comprobación manual</h2><table><tr><th style="width:22%">Plataforma</th><th style="width:38%">Motivo</th><th>Enlace para comprobar</th></tr>${pendingRows}</table>` : ''}
${manualRows || checkRows ? `<h2>E. Comprobaciones del investigador</h2>${manualRows ? `<table><tr><th style="width:90px">Valoración</th><th style="width:34%">Cuenta</th><th>Nota</th><th style="width:150px">Hora (UTC)</th></tr>${manualRows}</table>` : ''}${checkRows ? `<h3>Búsquedas manuales realizadas</h3><table><tr><th style="width:40px">Consulta</th><th>Búsqueda</th><th style="width:130px">Estado</th><th style="width:140px">Abierta (UTC)</th><th>Nota</th></tr>${checkRows}</table>` : ''}` : ''}
${capBlocks ? `<h2>F. Capturas de página aportadas</h2><p class="small">Imagen del área visible y HTML capturados por el investigador desde su navegador. El hash del HTML corresponde al documento renderizado en ese momento.</p>${capBlocks}` : ''}
<h2>G. Plataformas consultadas</h2><table><tr><th style="width:24%">Consulta</th><th>Resultado por plataforma</th></tr>${matrixRows}</table>
${annex}
<div class="foot">${m.discarded.length ? `Fuentes descartadas por no distinguir perfiles inexistentes: ${esc(m.discarded.join(', '))}.<br>` : ''}
${f.traceHash ? `Anexo de trazabilidad (CSV, ${m.S.trace.length} peticiones) SHA-256: <span class="hash">${esc(f.traceHash)}</span><br>` : ''}
Una coincidencia de alias es un indicio y no acredita por sí sola la identidad del titular.<br>
SHA-256 del informe TXT de esta generación: <span class="hash">${esc(snap.hash)}</span></div></body></html>`;
}

/* ---------- JSON estructurado ---------- */
export function buildJson(snap) {
  return JSON.stringify({
    herramienta: `RASTRO · HUELLA v${U.VERSION}`, generado: snap.generated, sha256_informe_txt: snap.hash,
    sha256_trazabilidad_csv: snap.fields.traceHash, informe: snap.fields, ajustes: state.settings, sesion: serializeSession()
  }, null, 2);
}

/* ---------- Evidencias: respuestas originales de los positivos ---------- */
export function buildEvidence(snap) {
  // Si el investigador corrigió el resultado, se conserva también la respuesta automática original
  const rows = allResults().flatMap(r => {
    const auto = (r.autoResult || {}).snapshot;
    return auto && auto.evidence && auto.evidence !== r.evidence ? [r, { ...auto, previo: true }] : [r];
  });
  const items = rows.filter(r => r.evidence && r.status !== 'na').map(r => ({
    consulta: r.query, fuente: r.name, estado: r.status, resultado_automatico_previo: !!r.previo, confianza: r.confidence, url: r.evidence.url, http: r.evidence.status,
    hora_utc: r.evidence.ts, sha256: r.evidence.sha256, caracteres: r.evidence.chars, truncado: r.evidence.truncated, cuerpo: r.evidence.body, aportacion_manual: !!r.evidence.manual,
    otras_respuestas: (r.evidence.others || []).map(o => ({ url: o.url, http: o.status, hora_utc: o.ts, sha256: o.sha256, caracteres: o.chars, truncado: o.truncated, cuerpo: o.body }))
  }));
  return JSON.stringify({
    herramienta: `RASTRO · HUELLA v${U.VERSION}`, generado: snap.generated, expediente: snap.fields.exp, sesion: state.session.id,
    nota: 'El SHA-256 se calcula sobre el cuerpo completo recibido (texto UTF-8). Si «truncado» es true, el cuerpo guardado es parcial.',
    respuestas: items
  }, null, 2);
}

/* ---------- CSV (separador «;», Excel en español, i2/Maltego/Gephi) ---------- */
export const csvCell = value => {
  let s = String(value ?? '').replace(/[\r\n]+/g, ' ');
  if (/^\s*[=+@-]/.test(s) || /^\d{15,}$/.test(s)) s = "'" + s;
  return /[;"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csv = rows => '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n';

export function buildCsvSummary(rows) {
  const queries = new Map(state.session.queries.map(q => [q.id, q]));
  return csv([['Consulta','Identificador','Expediente','Fuente','Estado','Vínculo','Nombre','Usuario','ID','URL','Fundamento o motivo','Método','Fecha UTC','SHA-256 respuesta'],
    ...rows.map(r => {
      const q = queries.get(r.query), p = r.profile || {};
      return [r.query, q?.value, q?.expediente, r.name, STATUS_LABEL[r.status],
        r.confidence === 'baja' ? 'Solo alias' : r.confidence, p.displayName, p.username,
        p.extra?.['ID numérico'] || p.extra?.ID, p.url || r.profileUrl,
        [r.reason, r.basis, ...(r.why || []), r.manualVerdict?.note].filter(Boolean).join(' · '),
        r.manualVerdict ? 'Manual' : p.extra?.['Método'] || (r.viaTab ? 'Pestaña' : 'Automático'), r.ts, r.responseSha256];
    })]);
}

export function buildCsvTrace() {
  return csv([['hora_utc', 'consulta', 'fuente', 'tipo', 'intento', 'metodo', 'http', 'ms', 'bytes', 'sha256_cuerpo', 'url', 'url_final', 'error'],
    ...state.session.trace.map(t => [t.ts, t.query, t.source, t.tag || 'consulta', t.attempt, t.method, t.status ?? '', t.ms ?? '', t.bytes ?? '', t.sha256 || '', t.url, t.finalUrl || '', t.error || ''])]);
}

export function buildCsvEntities() {
  computeConfidence();
  const head = ['consulta', 'identificador', 'plataforma', 'estado', 'confianza', 'vinculo', 'url', 'nombre', 'usuario', 'ubicacion', 'web', 'alta', 'ultima_actividad', 'seguidores', 'correos', 'sha256_respuesta', 'motivo', 'hora_utc', 'tipo_evidencia', 'fundamento', 'cobertura', 'fragmento',
    'categoria', 'origen_dato', 'valoracion_manual', 'nota_investigador', 'hora_valoracion_utc', 'resultado_automatico_previo', 'captura_id', 'avatar', 'id_numerico'];
  const qv = Object.fromEntries(state.session.queries.map(q => [q.id, q.value]));
  return csv([head, ...allResults().filter(r => r.status === 'found' || r.status === 'info' || r.status === 'unknown' || r.manualVerdict).map(r => {
    const p = r.profile || {};
    const v = r.manualVerdict;
    const ex = p.extra || {};
    return [r.query, qv[r.query], r.name, STATUS_LABEL[r.status], r.confidence || '', (r.why || []).join('; '), p.url || r.profileUrl, p.displayName, p.username, p.location, p.website, U.date(p.created), U.date(p.lastActive), p.followers, (p.emails || []).join(' '), r.responseSha256, r.reason, r.ts, r.evidenceType, r.basis, r.coverage ? JSON.stringify(r.coverage) : null, r.manual ? p.bio : null,
      r.cat, ORIGIN_LABEL[originOf(r)], v ? VERDICT_LABEL[v.verdict] : '', v ? v.note : '', v ? v.ts : '', r.autoResult ? `${STATUS_LABEL[r.autoResult.status] || r.autoResult.status}: ${r.autoResult.reason || ''}` : '', r.captureId || '', p.avatar || '',
      ex['ID numérico'] || ex['ID'] || ex['GAIA ID'] || ex['SteamID64'] || ex['UUID'] || ex['DID'] || ''];
  })]);
}

export function buildCsvRelations() {
  computeConfidence();
  const rows = [['origen', 'tipo_origen', 'relacion', 'destino', 'tipo_destino', 'confianza', 'via', 'consulta']];
  const qv = Object.fromEntries(state.session.queries.map(q => [q.id, q]));
  allResults().filter(r => r.status === 'found').forEach(r => {
    const q = qv[r.query];
    const acc = (r.profile && !r.profile.existenceOnly && r.profile.url) || r.profileUrl || `${r.name}:${q.value}`;
    rows.push([q.value, q.type, q.type === 'email' ? (r.evidenceType === 'Correo público exacto' ? 'publica_correo' : 'indicio_asociacion') : 'alias_en', acc, 'cuenta', r.confidence, r.name, r.query]);
    (r.pivots || []).forEach(x => rows.push([acc, 'cuenta', x.type === 'url' ? 'enlaza_a' : 'menciona', x.value, x.type, '', r.name, r.query]));
  });
  correlationData().avatars.forEach((g, i) => {
    for (let a = 0; a < g.length - 1; a++) {
      const A = g[a], B = g[a + 1];
      rows.push([(A.profile && A.profile.url) || A.name, 'cuenta', 'mismo_avatar', (B.profile && B.profile.url) || B.name, 'cuenta', 'media', `grupo ${i + 1}`, `${A.query}/${B.query}`]);
    }
  });
  return csv(rows);
}

/* ---------- CSV de comprobaciones manuales y capturas ---------- */
export function buildCsvManual() {
  const S = state.session;
  const qv = Object.fromEntries(S.queries.map(q => [q.id, q.value]));
  const rows = [['tipo', 'consulta', 'identificador', 'plataforma_o_busqueda', 'valoracion_o_estado', 'nota', 'url', 'hora_utc', 'resultado_automatico_previo', 'captura_id', 'sha256_html_captura']];
  allResults().filter(r => r.manualVerdict).forEach(r => {
    const v = r.manualVerdict;
    rows.push(['valoracion', r.query, qv[r.query], r.name, VERDICT_LABEL[v.verdict] || v.verdict, v.note, v.url || (r.profile && r.profile.url) || r.profileUrl, v.ts,
      r.autoResult ? `${STATUS_LABEL[r.autoResult.status] || r.autoResult.status}: ${r.autoResult.reason || ''}` : '', r.captureId || '', r.captureId ? r.responseSha256 : '']);
  });
  [...S.manualChecks.values()].forEach(c => rows.push(['busqueda_manual', c.query, qv[c.query], c.name, MANUAL_STATUS[c.status] || c.status, c.note, c.url, c.opened || c.ts, '', '', '']));
  return csv(rows);
}
export function buildCsvCaptures() {
  return csv([['id', 'hora_utc', 'via', 'estado', 'url', 'titulo', 'sha256_html', 'html_truncado', 'caracteres_html', 'sha256_imagen', 'bytes_imagen', 'seleccion', 'sha256_seleccion', 'asociada_a', 'incidencias'],
    ...(state.session.captures || []).map(c => [c.id, c.ts, c.via, c.status, c.url, c.title, c.sha256Html, c.truncated ? 'sí' : 'no', c.htmlChars, c.sha256Img, c.imgBytes, c.selection, c.sha256Selection,
      (c.linked || []).map(l => `${l.query}/${l.source}:${l.verdict}`).join(' '), (c.errors || []).join(' · ')])]);
}
