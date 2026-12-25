/* RASTRO · HUELLA 0.11.2 — sesiones guardadas
   Cada sesión tiene su propia clave («rhSession:<id>») y un índice («rhSessions»): dos consolas abiertas o una
   búsqueda lanzada desde el menú contextual no se pisan. Al eliminar una sesión se borran también sus capturas
   y fotos, salvo las que use otra sesión guardada. */
export const INDEX = 'rhSessions';
export const sessionKey = id => 'rhSession:' + id;
const LEGACY = 'rhSession';                       // clave única hasta la 0.11.0
const area = () => chrome.storage.local;
const registered = new Set();

/* Exclusión entre consolas y service worker (misma extensión) */
export const withLock = (name, fn) => globalThis.navigator?.locks?.request ? navigator.locks.request(name, fn) : fn();

/* Datos locales (capturas y fotos) que usa una sesión serializada */
export function localRefs(o) {
  const refs = new Set();
  for (const c of (o && o.captures) || []) refs.add('rhCap:' + c.id);
  for (const q of (o && o.queries) || []) for (const r of q.results || []) {
    for (const x of [r, (r.autoResult || {}).snapshot]) {
      if (x && x.avatarLocal) refs.add('rhImg:' + x.avatarLocal);
      if (x && x.captureId) refs.add('rhCap:' + x.captureId);
    }
  }
  return refs;
}
const hasData = o => !!o && ((o.queries || []).length > 0 || (o.captures || []).length > 0);

/* La escritura de los datos se lanza de forma síncrona: también sirve al cerrar la pestaña */
export async function saveSession(o) {
  const write = area().set({ [sessionKey(o.id)]: o });
  if (!registered.has(o.id)) {
    registered.add(o.id);
    try {
      await withLock('rhIndex', async () => {
        const ids = (await area().get(INDEX))[INDEX] || [];
        if (!ids.includes(o.id)) await area().set({ [INDEX]: [...ids, o.id] });
      });
    } catch (e) { registered.delete(o.id); await write; throw e; }
  }
  await write;
}

async function migrateLegacy() {
  const old = (await area().get(LEGACY))[LEGACY];
  if (old && old.id && hasData(old)) {
    const k = sessionKey(old.id);
    if (!(await area().get(k))[k]) await saveSession(old);
  }
  if (old !== undefined) await area().remove(LEGACY);
}

/* Sesiones guardadas con contenido, la más reciente primero */
export async function listSessions() {
  await migrateLegacy();
  const ids = (await area().get(INDEX))[INDEX] || [];
  if (!ids.length) return [];
  const all = await area().get(ids.map(sessionKey));
  return ids.map(id => all[sessionKey(id)]).filter(hasData).sort((a, b) => String(b.saved).localeCompare(String(a.saved)));
}
export async function getSession(id) { const k = sessionKey(id); return (await area().get(k))[k] || null; }

/* Elimina una sesión. `current`: su estado en memoria, por si aún no estaba guardado.
   keepData: quita solo la ficha (sus capturas han pasado a otra sesión). Devuelve las claves borradas. */
export async function deleteSession(id, { current = null, keepData = false } = {}) {
  return withLock('rhIndex', async () => {
    const ids = (await area().get(INDEX))[INDEX] || [];
    const keys = [sessionKey(id)];
    if (!keepData) {
      const refs = new Set([...localRefs(await getSession(id)), ...localRefs(current)]);
      const others = ids.filter(x => x !== id);
      const rest = others.length ? await area().get(others.map(sessionKey)) : {};
      Object.values(rest).forEach(o => localRefs(o).forEach(k => refs.delete(k)));
      keys.push(...refs);
    }
    await area().remove(keys);
    await area().set({ [INDEX]: ids.filter(x => x !== id) });
    registered.delete(id);
    return keys;
  });
}

/* Capturas y fotos que no pertenecen a ninguna sesión guardada ni a la bandeja de entrada */
export async function sweepOrphans(current) {
  return withLock('rhIndex', async () => {
    const keys = area().getKeys ? await area().getKeys() : Object.keys(await area().get(null));
    const ids = keys.filter(k => k.startsWith('rhSession:'));
    const used = localRefs(current);
    if (ids.length) Object.values(await area().get(ids)).forEach(o => localRefs(o).forEach(k => used.add(k)));
    ((await area().get('rhInbox')).rhInbox || []).forEach(id => used.add('rhCap:' + id));
    const orphans = keys.filter(k => /^rh(Cap|Img):/.test(k) && !used.has(k));
    if (orphans.length) await area().remove(orphans);
    await area().set({ [INDEX]: ids.map(k => k.slice('rhSession:'.length)) });   // recupera fichas fuera del índice
    return orphans;
  });
}

/* ---------- Sesión abierta en cada consola ---------- */
let release = null;
export async function claimSession(id) {
  if (!globalThis.navigator?.locks?.request) return true;
  return new Promise(resolve => {
    navigator.locks.request('rhLive:' + id, { ifAvailable: true }, lock => {
      if (!lock) { resolve(false); return undefined; }
      const prev = release;
      return new Promise(free => { release = free; if (prev) prev(); resolve(true); });
    }).catch(() => resolve(false));
  });
}
export async function liveSessions() {
  if (!globalThis.navigator?.locks?.query) return new Set();
  const { held = [] } = await navigator.locks.query();
  return new Set(held.filter(l => l.name.startsWith('rhLive:')).map(l => l.name.slice(7)));
}
