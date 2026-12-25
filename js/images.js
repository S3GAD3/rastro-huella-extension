/* RASTRO · HUELLA 0.10 — copia local de las fotos de perfil
   Las CDN de Instagram, Facebook y TikTok firman sus URL (caducan) y solo entregan la imagen si la petición
   imita su web (Referer, sin Origin: reglas del service worker). Por eso la foto se descarga al encontrar el
   perfil y se guarda en chrome.storage.local («rhImg:<sha256>»): tarjetas, Fotos e informe usan esa copia. */
const MAX_BYTES = 2_500_000;
const mem = new Map();            // sha256 → data URL

const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

export async function storeImage(sha, bytes, type) {
  if (!sha || !bytes || bytes.length > MAX_BYTES || !/^image\//.test(type || '')) return null;
  const url = `data:${type.split(';')[0]};base64,${b64(bytes)}`;
  mem.set(sha, url);
  try { await chrome.storage.local.set({ ['rhImg:' + sha]: url }); } catch { /* fuera de la extensión */ }
  return url;
}

export async function loadImage(sha) {
  if (!sha) return null;
  if (mem.has(sha)) return mem.get(sha);
  try {
    const k = 'rhImg:' + sha;
    const url = (await chrome.storage.local.get(k))[k] || null;
    if (url) mem.set(sha, url);
    return url;
  } catch { return null; }
}

/* Olvida las copias en memoria de las claves ya borradas del almacenamiento */
export const forgetImages = keys => (keys || []).filter(k => k.startsWith('rhImg:')).forEach(k => mem.delete(k.slice(6)));

export const dataUrlBytes = d => Uint8Array.from(atob(String(d).split(',')[1] || ''), c => c.charCodeAt(0));
