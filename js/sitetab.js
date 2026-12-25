/* RASTRO · HUELLA 0.10 — consultas ejecutadas dentro de la web de la plataforma (pestaña de fondo)
   Se apoya en ctx.bridge: cada consulta queda en la trazabilidad con método PESTAÑA y SHA-256 de la respuesta. */

/* ctx cuyo req() se ejecuta desde la página del sitio (mismo origen, cookies y token CSRF del navegador) */
export function siteCtx(ctx, site) {
  const t = Object.create(ctx);
  t.req = async (url, opts = {}) => {
    const r = await ctx.bridge({
      type: 'siteProbe', site, probe: 'fetch',
      args: [{ url, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body == null ? undefined : String(opts.body), csrf: opts.csrf || [] }]
    }, `PESTAÑA ${opts.method || 'GET'} ${url}`);
    if (!r.ok) throw new Error(r.error || 'Consulta en pestaña fallida');
    return r;
  };
  t.viaSite = site;
  return t;
}

/* Sonda con lógica propia (Instagram, Amazon, buscadores): devuelve el objeto que entrega la página */
export async function siteRun(ctx, site, probe, args, label) {
  const r = await ctx.bridge({ type: 'siteProbe', site, probe, args }, label || `PESTAÑA ${probe} ${site}`);
  if (!r.ok) return { error: r.error || 'Consulta en pestaña fallida' };
  return { ...(r.json() || {}), _pageUrl: r.pageUrl, _pageTitle: r.pageTitle };
}

export const SITE_TAB_HINT = 'activa «Consultas dentro de la plataforma» para hacerla desde una pestaña de la propia web';
