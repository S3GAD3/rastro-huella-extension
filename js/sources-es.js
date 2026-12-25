/* RASTRO · HUELLA 0.10.0 — fuentes con uso relevante en España y mejoras de correo
   Criterios: respuesta explícita (API, JSON o marcador inequívoco), sin flujos de recuperación ni avisos al
   titular. Las que solo funcionan dentro de la web de la plataforma (siteTab) requieren la opción
   «Consultas dentro de la plataforma». Las de solo pestaña (tabOnly) se leen con «Verificar en pestaña». */
import * as U from './util.js';
import { siteCtx, siteRun } from './sitetab.js';

const enc = encodeURIComponent;
const lc = s => String(s || '').toLowerCase();
const pick = (...v) => v.find(x => !U.isEmpty(x)) ?? null;
const reEsc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const txt = h => String(h || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

export function buildSpainSources(h) {
  const { OK, NF, UNK, pageSource, existsSource, ogProfile, httpReason } = h;

  /* Página con marcadores propios de existencia/ausencia; se acepta sin exigir el alias en el título */
  function markerSource(def) {
    return pageSource(Object.assign({}, def, {
      parse(html, u, r) {
        if (def.missing && def.missing.test(html)) return { __status: NF('La página indica que el perfil no existe') };
        if (def.present && !def.present.test(html)) return { __status: UNK('Página sin marcador de perfil reconocible') };
        const p = def.read ? def.read(html, u, r) : ogProfile(html, def.name);
        if (p && p.__status) return p;
        return { __status: OK(Object.assign({ username: u }, p || {})) };
      }
    }));
  }

  /* ======================= POR NOMBRE DE USUARIO ======================= */
  const user = [
    markerSource({
      id: 'rankia', name: 'Rankia', cat: 'Foros España', reliability: 'media',
      url: u => `https://www.rankia.com/usuarios/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      present: /Se registr[oó] el|Publicaciones|Posici[oó]n en Rankia/i,
      read(html) {
        const t = txt(html);
        const n = re => (t.match(re) || [])[1] || null;
        return {
          displayName: U.meta(html, 'og:title') && U.meta(html, 'og:title').replace(/\s*[-|].*Rankia.*$/i, '').trim(),
          avatar: U.safeUrl(U.meta(html, 'og:image')), bio: n(/Sobre [^ ]+ (.{5,400}?) \d[\d.]* Publicaciones/),
          created: (() => { const d = n(/Se registr[oó] el (\d{2}\/\d{2}\/\d{4})/); return d ? d.split('/').reverse().join('-') : null; })(),
          posts: n(/([\d.]+) Publicaciones/), postsLabel: 'publicaciones', followers: n(/([\d.]+) Seguidores/),
          extra: { 'Recomendaciones': n(/([\d.]+) Recomendaciones/), 'Posición en Rankia': n(/([\d.]+) Posici[oó]n en Rankia/) }
        };
      }
    }),
    {
      id: 'burbuja', name: 'Burbuja.info', cat: 'Foros España', kind: 'api', reliability: 'media',
      method: 'Buscador de miembros del foro (XenForo members/find, el mismo que usa el autocompletado de menciones)',
      endpoint: 'https://www.burbuja.info/inmobiliaria/members/find?q={usuario}&_xfResponseType=json',
      profileUrl: u => `https://www.burbuja.info/inmobiliaria/search/?type=post&c[users]=${enc(u)}`, valid: /^[\p{L}\p{N} ._-]{2,50}$/u,
      async check(u, ctx) {
        const r = await ctx.req(`https://www.burbuja.info/inmobiliaria/members/find?q=${enc(u)}&_xfResponseType=json`, { headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
        const j = r.json();
        if (r.status !== 200 || !j || !Array.isArray(j.results)) return UNK(httpReason(r) + ' (el foro puede exigir sesión para buscar miembros)');
        const hit = j.results.find(x => lc(x.text || x.id) === lc(u));
        if (!hit) return NF(j.results.length ? 'Solo hay miembros con alias parecidos' : 'Sin miembros con ese alias');
        const av = ((hit.iconHtml || '').match(/src="([^"]+)"/) || [])[1];
        return OK({ username: hit.text || hit.id, avatar: av ? U.safeUrl(new URL(av.replace(/&amp;/g, '&'), 'https://www.burbuja.info/').href) : null,
          bio: 'Miembro registrado en Burbuja.info (foro de economía y vivienda).', extra: { 'Alias parecidos': j.results.map(x => x.text).filter(x => lc(x) !== lc(u)).slice(0, 8).join(', ') } });
      }
    },
    markerSource({
      id: 'htcmania', name: 'HTCMania', cat: 'Foros España', reliability: 'media',
      url: u => `https://www.htcmania.com/member.php?username=${enc(u)}`, valid: /^[\p{L}\p{N} ._-]{2,40}$/u,
      missing: /no est[aá] registrado|not registered|usuario no v[aá]lido|Invalid User|no existe/i,
      present: /member\.php\?u=\d+|Ver perfil|View Profile|Fecha de registro|Join Date/i,
      read(html) {
        const t = txt(html);
        return {
          displayName: (U.title(html) || '').replace(/^(?:HTCMania\s*-\s*)?(?:Ver perfil|View Profile)\s*:\s*/i, '').trim() || null,
          extra: { 'Registro (texto)': (t.match(/(?:Fecha de registro|Join Date):?\s*([\d/-]{6,12}|\d{1,2} \w+ \d{4})/i) || [])[1], 'Mensajes': (t.match(/(?:Mensajes totales|Total Posts):?\s*([\d.,]+)/i) || [])[1],
            'ID de miembro': (html.match(/member\.php\?u=(\d+)/) || [])[1] }
        };
      }
    }),
    markerSource({
      id: 'ebayes', name: 'eBay España', cat: 'Compraventa', reliability: 'baja', tabPreferred: true,
      url: u => `https://www.ebay.es/usr/${enc(u)}`, valid: /^[A-Za-z0-9_.*-]{2,64}$/,
      missing: /no se ha encontrado|no encontramos|was not found|no longer registered|ya no est[aá] registrado/i,
      present: /Miembro desde|Member since|Valoraciones|feedback/i,
      read(html) {
        const t = txt(html);
        return {
          displayName: U.meta(html, 'og:title'), avatar: U.safeUrl(U.meta(html, 'og:image')),
          location: (t.match(/(?:Ubicaci[oó]n|Location):\s*([^·|]{2,60}?)\s+(?:Miembro|Member)/i) || [])[1] || null,
          created: (t.match(/(?:Miembro desde|Member since):?\s*([0-9]{1,2} \w{3,10}\.? \d{4}|\w{3} \d{1,2}, \d{4})/i) || [])[1] || null,
          extra: { 'Valoraciones (texto)': (t.match(/\(([\d.,]+)\)\s*(?:Valoraciones|feedback)/i) || t.match(/([\d.,]+)\s+(?:valoraciones|feedback)/i) || [])[1] }
        };
      }
    }),
    {
      id: 'strava', name: 'Strava', cat: 'Deporte', kind: 'page', reliability: 'media',
      method: 'URL personalizada del atleta: Strava redirige al ID numérico si existe', endpoint: 'https://www.strava.com/athletes/{usuario}',
      profileUrl: u => `https://www.strava.com/athletes/${enc(u)}`, valid: /^[A-Za-z0-9_-]{3,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://www.strava.com/athletes/${enc(u)}`, { headers: { Accept: 'text/html' } });
        if (r.status === 404) return NF();
        if (r.status !== 200) return UNK(httpReason(r));
        const id = (String(r.url).match(/\/athletes\/(\d+)/) || [])[1];
        if (!id) return UNK('Strava no redirigió a un atleta (puede exigir sesión)');
        const p = ogProfile(r.text, 'Strava');
        return OK({ ...p, username: u, url: `https://www.strava.com/athletes/${id}`, extra: { 'ID de atleta': id } });
      }
    },
    markerSource({
      id: 'garmin', name: 'Garmin Connect', cat: 'Deporte', reliability: 'media',
      url: u => `https://connect.garmin.com/app/profile/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{3,40}$/,
      missing: /window\.VIEWER_USERPREFERENCES\s*=\s*null/, present: /window\.VIEWER_USERPREFERENCES\s*=\s*\{/,
      read(html) { return { bio: 'Perfil de Garmin Connect con preferencias públicas (actividad deportiva).', extra: { 'Título': U.title(html) } }; }
    }),
    markerSource({
      id: 'tripadvisor', name: 'Tripadvisor', cat: 'Viajes y reseñas', reliability: 'baja', tabPreferred: true,
      url: u => `https://www.tripadvisor.es/Profile/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      present: /Contribuciones|Contributions|Se uni[oó] en|Joined in/i,
      read(html) {
        const t = txt(html);
        return { displayName: U.meta(html, 'og:title'), avatar: U.safeUrl(U.meta(html, 'og:image')),
          location: (t.match(/(?:De|From)\s+([A-ZÁÉÍÓÚ][^,]{2,40},\s*[A-ZÁÉÍÓÚ][\w ]{2,30})/) || [])[1] || null,
          extra: { 'Se unió (texto)': (t.match(/(?:Se uni[oó] en|Joined in)\s+([\w ]{3,25}\d{4})/i) || [])[1], 'Contribuciones': (t.match(/([\d.,]+)\s+(?:Contribuciones|Contributions)/i) || [])[1] } };
      }
    }),
    {
      id: 'tinder', name: 'Tinder (perfil web)', cat: 'Citas', kind: 'page', reliability: 'media',
      method: 'Perfil web público de Tinder (solo si el usuario activó su nombre de usuario público)', endpoint: 'https://tinder.com/@{usuario}',
      profileUrl: u => `https://tinder.com/@${enc(u)}`, valid: /^[A-Za-z0-9_.]{2,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://tinder.com/@${enc(u)}`, { headers: { Accept: 'text/html' } });
        if (r.status === 404) return NF();
        if (r.status !== 200) return UNK(httpReason(r));
        const t = U.title(r.text) || '';
        const m = t.match(/^(.*?)\s*\(@([^)]+)\)\s*\|\s*Tinder/);
        if (m && lc(m[2]) === lc(u)) return OK({ displayName: m[1].trim(), username: m[2], avatar: U.safeUrl(U.meta(r.text, 'og:image')), bio: U.meta(r.text, 'og:description') });
        if (/^Tinder\s*\|/i.test(t)) return NF('Tinder muestra su portada: no hay perfil web público con ese alias');
        return UNK('Página de Tinder sin perfil reconocible');
      }
    },
    {
      id: 'stripchat', name: 'Stripchat', cat: 'Contenido adulto', kind: 'api', reliability: 'alta',
      method: 'Comprobación de disponibilidad del alias del alta de Stripchat (no envía avisos)', endpoint: 'https://stripchat.com/api/front/users/checkUsername?username={usuario}',
      profileUrl: u => `https://stripchat.com/${enc(u)}`, valid: /^[A-Za-z0-9_-]{3,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://stripchat.com/api/front/users/checkUsername?username=${enc(u)}`, { headers: { Accept: 'application/json' } });
        if (r.status === 400 && /already exists|ya existe/i.test(r.text || '')) return OK({ username: u, existenceOnly: true, bio: 'El alias está ocupado en Stripchat (usuario o modelo).' });
        if (r.status === 200 && /^\s*\[\s*\]\s*$/.test(r.text || '')) return NF('El alias está libre en Stripchat');
        return UNK(httpReason(r));
      }
    },
    {
      id: 'pornhub', name: 'Pornhub (usuario o modelo)', cat: 'Contenido adulto', kind: 'page', reliability: 'media',
      method: 'Páginas públicas de usuario y de modelo', endpoint: 'https://www.pornhub.com/users/{usuario} · /model/{usuario}',
      profileUrl: u => `https://www.pornhub.com/users/${enc(u)}`, valid: /^[A-Za-z0-9_-]{2,40}$/,
      async check(u, ctx) {
        let unknown = '';
        for (const [path, label] of [['users', 'usuario'], ['model', 'modelo']]) {
          const url = `https://www.pornhub.com/${path}/${enc(u)}`;
          const r = await ctx.req(url, { headers: { Accept: 'text/html' }, noRetry: true });
          if (r.status === 200 && /topProfileHeader/.test(r.text || '') && !(r.redirected && !String(r.url).includes(`/${path}/`))) {
            const t = txt(r.text);
            return OK({ username: u, displayName: (U.meta(r.text, 'og:title') || '').replace(/'s?\s+.*$/i, '') || null, avatar: U.safeUrl(U.meta(r.text, 'og:image')), url,
              extra: { 'Tipo de perfil': label, 'Visitas al perfil (texto)': (t.match(/Profile Views:?\s*([\d.,]+)/i) || [])[1], 'Se unió (texto)': (t.match(/Joined:?\s*([\w ,]{3,30}ago|\d{4}-\d{2}-\d{2})/i) || [])[1] } });
          }
          if (!(r.status === 404 || (r.redirected && !String(r.url).includes(`/${path}/`)))) unknown = httpReason(r);
        }
        return unknown ? UNK(unknown + ' (posible verificación de edad)') : NF();
      }
    },
    markerSource({
      id: 'xvideos', name: 'XVideos (perfil)', cat: 'Contenido adulto', reliability: 'media',
      url: u => `https://www.xvideos.com/profiles/${enc(u)}`, valid: /^[A-Za-z0-9_-]{2,40}$/,
      missing: /Unknown user|Usuario desconocido/i, present: /profile-page|id="profile-title"|"result":true|class="profile/i
    }),
    markerSource({
      id: 'xhamster', name: 'xHamster (usuario)', cat: 'Contenido adulto', reliability: 'media',
      url: u => `https://xhamster.com/users/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      missing: /User not found|Usuario no encontrado/i, present: /and bio on xHamster|y biograf[ií]a en xHamster|user-info|profile-/i
    }),
    markerSource({
      id: 'bigo', name: 'BIGO Live', cat: 'Streaming', reliability: 'media',
      url: u => `https://www.bigo.tv/user/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      missing: /userInfo:\{\}/, present: /userInfo:\{nickName/,
      read(html) { return { displayName: (html.match(/userInfo:\{nickName:"([^"]{1,100})"/) || [])[1] || null, avatar: U.safeUrl(U.meta(html, 'og:image')), extra: { 'BIGO ID': (html.match(/bigoId:"([^"]+)"/) || [])[1] } }; }
    }),
    {
      id: 'picsart', name: 'Picsart', cat: 'Fotografía', kind: 'api', reliability: 'alta',
      method: 'API pública de Picsart (users/show)', endpoint: 'https://api.picsart.com/users/show/{usuario}.json',
      profileUrl: u => `https://picsart.com/u/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://api.picsart.com/users/show/${enc(u)}.json`);
        const j = r.json();
        if (j && j.status === 'error') return NF();
        if (r.status !== 200 || !j || j.status !== 'success') return UNK(httpReason(r));
        return OK({ displayName: j.name, username: j.username, avatar: U.safeUrl(j.photo), bio: j.status_message || j.bio, followers: j.followers_count, following: j.following_count,
          posts: j.photos_count, postsLabel: 'imágenes', location: [(j.location || {}).city, (j.location || {}).country].filter(Boolean).join(', '), extra: { 'ID': j.id, 'Verificado': j.is_verified } });
      }
    },
    markerSource({
      id: 'vscouser', name: 'VSCO (usuario)', cat: 'Fotografía', reliability: 'media',
      url: u => `https://vsco.co/${enc(u)}/gallery`, valid: /^[A-Za-z0-9_-]{2,40}$/,
      missing: /site_not_found/, present: /permaSubdomain/,
      read(html) { return { ...ogProfile(html, 'VSCO'), extra: { 'ID del sitio': (html.match(/"siteId":(\d+)/) || [])[1] } }; }
    }),
    {
      id: 'anilist', name: 'AniList', cat: 'Anime y manga', kind: 'api', reliability: 'alta',
      method: 'API GraphQL oficial de AniList', endpoint: 'POST https://graphql.anilist.co',
      profileUrl: u => `https://anilist.co/user/${enc(u)}/`, valid: /^[A-Za-z0-9_-]{2,40}$/,
      async check(u, ctx) {
        const body = JSON.stringify({ query: 'query($n:String){User(name:$n){id name about avatar{large} bannerImage createdAt updatedAt siteUrl statistics{anime{count} manga{count}}}}', variables: { n: u } });
        const r = await ctx.req('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body });
        const j = r.json();
        const x = j && j.data && j.data.User;
        if (!x && j && (j.errors || []).some(e => e.status === 404)) return NF();
        if (!x) return UNK(httpReason(r));
        return OK({ username: x.name, bio: U.strip(x.about || ''), avatar: x.avatar && x.avatar.large, banner: x.bannerImage, created: x.createdAt, lastActive: x.updatedAt, url: x.siteUrl,
          extra: { 'ID': x.id, 'Anime': ((x.statistics || {}).anime || {}).count, 'Manga': ((x.statistics || {}).manga || {}).count } });
      }
    },
    markerSource({
      id: 'myanimelist', name: 'MyAnimeList', cat: 'Anime y manga', reliability: 'alta',
      url: u => `https://myanimelist.net/profile/${enc(u)}`, valid: /^[A-Za-z0-9_-]{2,40}$/,
      present: /Profile - MyAnimeList\.net|user-status/i,
      read(html) {
        const st = {};
        for (const m of html.matchAll(/<span class="user-status-title[^"]*">([^<]+)<\/span>\s*<span class="user-status-data[^"]*">([^<]+)<\/span>/g)) st[m[1].trim()] = m[2].trim();
        return { avatar: U.safeUrl(U.meta(html, 'og:image')), location: st.Location || null, lastActive: null, created: st.Joined || null,
          extra: { 'Última conexión (texto)': st['Last Online'], 'Género': st.Gender, 'Cumpleaños': st.Birthday, 'Se unió (texto)': st.Joined } };
      }
    }),
    markerSource({
      id: 'quora', name: 'Quora (es)', cat: 'Preguntas y respuestas', reliability: 'baja', tabPreferred: true,
      url: u => `https://es.quora.com/profile/${enc(u)}`, valid: /^[A-Za-z0-9-]{2,80}$/,
      missing: /Page Not Found|P[aá]gina no encontrada/i, present: /Credenciales|Credentials|seguidores|followers/i
    }),
    markerSource({
      id: 'academia', name: 'Academia.edu', cat: 'Académico', reliability: 'media',
      url: u => `https://independent.academia.edu/${enc(u)}`, valid: /^[A-Za-z0-9_-]{2,60}$/,
      present: /- Academia\.edu/
    }),
    /* ----- solo pestaña / dentro de la plataforma ----- */
    {
      id: 'linkedin', name: 'LinkedIn', cat: 'Profesional', kind: 'tab', reliability: 'media', tabOnly: true, tabPreferred: true, tabNoGuard: true,
      tabWait: 6000, tabWaitTitle: 'LinkedIn',
      method: 'Perfil linkedin.com/in/{usuario} leído en pestaña con la sesión del navegador (LinkedIn exige sesión)', endpoint: 'https://www.linkedin.com/in/{usuario}',
      profileUrl: u => `https://www.linkedin.com/in/${enc(u)}/`, valid: /^[A-Za-z0-9\-À-ÿ_%]{3,100}$/,
      async check() { return UNK('LinkedIn exige sesión: usa «Verificar en pestaña» con la cuenta de investigación'); },
      tabParse(page, u) {
        if (/authwall|\/login|checkpoint|uas\/login/i.test(page.url || '')) return UNK('LinkedIn pide iniciar sesión');
        if (/Página no encontrada|Page not found|perfil no está disponible|profile is not available/i.test((page.title || '') + ' ' + txt(page.html).slice(0, 4000))) return NF('LinkedIn indica que el perfil no existe');
        const canon = U.meta(page.html, 'og:url') || page.url || '';
        if (!new RegExp(`/in/${reEsc(enc(u))}/?`, 'i').test(decodeURIComponent(canon)) && !new RegExp(`/in/${reEsc(u)}/?`, 'i').test(decodeURIComponent(canon))) return UNK('La pestaña no muestra el perfil esperado');
        const t = (page.title || '').replace(/\s*\|\s*LinkedIn\s*$/i, '');
        const [name, ...rest] = t.split(/\s+[-–]\s+/);
        return h.OK({ displayName: name || null, username: u, bio: rest.join(' - ') || U.meta(page.html, 'og:description'), avatar: U.safeUrl(U.meta(page.html, 'og:image')), url: `https://www.linkedin.com/in/${u}/` });
      }
    },
    markerSource({
      id: 'threads', name: 'Threads', cat: 'Redes sociales', reliability: 'media', tabPreferred: true,
      url: u => `https://www.threads.com/@${enc(u)}`, valid: /^[A-Za-z0-9._]{1,30}$/,
      read(html, u) {
        const og = U.meta(html, 'og:title') || U.title(html) || '';
        const m = og.match(/^(.*?)\s*\(@([A-Za-z0-9._]+)\)/);
        if (!m && !new RegExp(`"username":"${reEsc(u)}"`, 'i').test(html)) return { __status: UNK('Threads no muestra el perfil sin sesión: verifica en pestaña') };
        if (m && lc(m[2]) !== lc(u)) return { __status: UNK('Threads muestra otro alias') };
        const desc = U.meta(html, 'og:description') || '';
        return { displayName: m ? m[1].trim() : null, username: u, avatar: U.safeUrl(U.meta(html, 'og:image')), bio: desc,
          extra: { 'Seguidores (texto)': (desc.match(/([\d.,]+\s*(?:[KkMm]|mil)?)\s+(?:seguidores|Followers)/i) || [])[1], 'ID': (html.match(new RegExp(`"pk":"(\\d+)"[^{}]{0,200}"username":"${reEsc(u)}"`, 'i')) || [])[1] } };
      }
    }),
    {
      id: 'vinted', name: 'Vinted (vinted.es)', cat: 'Compraventa', kind: 'site', reliability: 'media', siteTab: true,
      method: 'Buscador de miembros de Vinted ejecutado dentro de vinted.es (pestaña de fondo; la API exige el token de la web)',
      endpoint: 'https://www.vinted.es/api/v2/users?search_text={usuario}',
      profileUrl: u => `https://www.vinted.es/member/general/search?search_text=${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      async check(u, ctx) {
        const t = siteCtx(ctx, 'https://www.vinted.es/');
        const r = await t.req(`https://www.vinted.es/api/v2/users?search_text=${enc(u)}&page=1&per_page=20`, { headers: { Accept: 'application/json' } });
        const j = r.json();
        const list = j && (j.users || j.items);
        if (r.status !== 200 || !Array.isArray(list)) return UNK(httpReason(r) + ' (Vinted dentro de la plataforma)');
        const x = list.find(v => lc(v.login) === lc(u));
        if (!x) return NF(list.length ? 'Vinted solo tiene miembros con alias parecidos' : 'Sin miembros con ese alias en Vinted');
        const photo = x.photo || {};
        return OK({
          username: x.login, avatar: U.safeUrl(photo.full_size_url || photo.url), location: [x.city, x.country_title].filter(Boolean).join(', '),
          followers: x.followers_count, following: x.following_count, posts: x.item_count, postsLabel: 'artículos', lastActive: x.last_loged_on_ts || null,
          url: `https://www.vinted.es/member/${x.id}-${enc(x.login)}`,
          extra: { 'ID de miembro': x.id, 'Valoraciones': x.feedback_count, 'Reputación': x.feedback_reputation, 'Profesional': x.business, 'Alias parecidos': list.filter(v => v !== x).map(v => v.login).slice(0, 8).join(', ') }
        });
      }
    },
    {
      id: 'onlyfans', name: 'OnlyFans', cat: 'Contenido adulto', kind: 'tab', reliability: 'media', tabOnly: true, tabPreferred: true, tabNoGuard: true,
      tabWait: 8000, tabWaitTitle: '@|OnlyFans',
      method: 'Perfil onlyfans.com/{usuario} leído en pestaña (la web solo pinta el perfil con JavaScript)', endpoint: 'https://onlyfans.com/{usuario}',
      profileUrl: u => `https://onlyfans.com/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      async check() { return UNK('OnlyFans necesita navegador: usa «Verificar en pestaña»'); },
      tabParse(page, u) {
        const t = page.title || '', body = txt(page.html).slice(0, 6000);
        if (/Sorry|no est[aá] disponible|not available|no existe|page you were looking/i.test(body) && !new RegExp(`@${reEsc(u)}`, 'i').test(t)) return NF('OnlyFans indica que la página no existe');
        if (!new RegExp(`@${reEsc(u)}\\b`, 'i').test(t + ' ' + body)) return UNK('La pestaña no muestra el perfil (verificación de edad, sesión o carga incompleta)');
        return h.OK({ displayName: t.split(/\s*\(@|\s+-\s+|\s*\|\s*/)[0].trim() || null, username: u, avatar: U.safeUrl(U.meta(page.html, 'og:image')), bio: U.meta(page.html, 'og:description') });
      }
    },
    markerSource({
      id: 'xboxgt', name: 'Xbox (xboxgamertag.com)', cat: 'Juegos', reliability: 'media', third: true,
      url: u => `https://www.xboxgamertag.com/search/${enc(u)}`, valid: /^[A-Za-z0-9 ]{1,16}$/,
      missing: /Gamertag doesn(?:'|’)t exist/i, present: /Games Played|Gamerscore/i,
      read(html) { const t = txt(html); return { avatar: U.safeUrl(U.meta(html, 'og:image')), extra: { 'Gamerscore': (t.match(/Gamerscore\s*([\d,.]+)/i) || [])[1], 'Juegos': (t.match(/Games Played\s*([\d,.]+)/i) || [])[1], 'Servicio': 'xboxgamertag.com (tercero)' } }; }
    }),
    {
      id: 'psnprofiles', name: 'PlayStation (psnprofiles.com)', cat: 'Juegos', kind: 'page', reliability: 'media', third: true,
      method: 'Perfil en psnprofiles.com (tercero que indexa los trofeos de PSN)', endpoint: 'https://psnprofiles.com/{usuario}',
      profileUrl: u => `https://psnprofiles.com/${enc(u)}`, valid: /^[A-Za-z0-9_-]{3,16}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://psnprofiles.com/${enc(u)}`, { headers: { Accept: 'text/html' } });
        if (r.status === 404 || /\?psnId=|\/search\//.test(r.url || '')) return NF('psnprofiles no tiene ese PSN ID');
        if (r.status !== 200) return UNK(httpReason(r));
        if (!new RegExp(`psnprofiles\\.com/${reEsc(u)}(?:[/?#]|$)`, 'i').test(r.url || '')) return UNK('psnprofiles redirigió a otra página');
        const t = txt(r.text);
        return OK({ username: u, avatar: U.safeUrl(U.meta(r.text, 'og:image')), extra: { 'Nivel': (t.match(/Level\s*(\d+)/i) || [])[1], 'Trofeos': (t.match(/([\d,]+)\s+Trophies/i) || [])[1], 'Servicio': 'psnprofiles.com (tercero)' } });
      }
    }
  ];

  /* ======================= POR CORREO ======================= */
  const email = [
    existsSource({
      id: 'e-instagram', name: 'Instagram', reliability: 'media', site: 'https://www.instagram.com', siteTab: true,
      method: 'Formulario de alta de Instagram ejecutado dentro de instagram.com: indica si el correo ya está en uso (no crea la cuenta ni avisa al titular)',
      endpoint: 'POST https://www.instagram.com/api/v1/web/accounts/web_create_ajax/attempt/',
      async probe(e, ctx) {
        const t = siteCtx(ctx, 'https://www.instagram.com/accounts/emailsignup/');
        const body = new URLSearchParams({ email: e, first_name: '', username: '', opt_into_one_tap: 'false' }).toString();
        const r = await t.req('https://www.instagram.com/api/v1/web/accounts/web_create_ajax/attempt/', { method: 'POST', body, csrf: [['csrftoken', 'X-CSRFToken']],
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-IG-App-ID': '936619743392459', 'X-Requested-With': 'XMLHttpRequest' } });
        const j = r.json();
        if (!j) return httpReason(r) + ' (Instagram)';
        const codes = (((j.errors || {}).email) || []).map(x => x.code || x.message || x);
        if (codes.some(c => /email_is_taken|email_sharing_limit|already/i.test(String(c)))) return { exists: true, extra: { 'Respuesta': codes.join(', ') } };
        if (j.errors && !j.errors.email && (j.errors.username || j.errors.first_name || j.errors.__all__ || j.dryrun_passed !== undefined)) return false;
        if (j.status === 'ok' && j.dryrun_passed) return false;
        return `Respuesta de Instagram no concluyente${j.message ? ': ' + j.message : ''}`;
      }
    }),
    existsSource({
      id: 'e-snapchat', name: 'Snapchat', reliability: 'media', site: 'https://accounts.snapchat.com', siteTab: true,
      method: 'Comprobación de cuenta del acceso de Snapchat/Bitmoji ejecutada dentro de accounts.snapchat.com (no envía códigos)',
      endpoint: 'POST https://accounts.snapchat.com/accounts/merlin/login',
      async probe(e, ctx) {
        const t = siteCtx(ctx, 'https://accounts.snapchat.com/accounts/v2/login');
        const r = await t.req('https://accounts.snapchat.com/accounts/merlin/login', { method: 'POST', body: JSON.stringify({ email: e, app: 'BITMOJI_APP' }),
          csrf: [['xsrf_token', 'x-xsrf-token']], headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
        const j = r.json();
        if (j && typeof j.hasSnapchat === 'boolean') return j.hasSnapchat ? { exists: true, extra: { 'Bitmoji': j.hasBitmoji } } : false;
        return httpReason(r) + ' (Snapchat)';
      }
    }),
    existsSource({
      id: 'e-amazon', name: 'Amazon.es', reliability: 'media', site: 'https://www.amazon.es', siteTab: true,
      method: 'Primer paso del inicio de sesión de Amazon.es ejecutado en su página: solo se envía el correo; Amazon pide la contraseña si la cuenta existe (no se envía contraseña ni código)',
      endpoint: 'https://www.amazon.es/ap/signin (formulario de acceso)',
      async probe(e, ctx) {
        const signin = 'https://www.amazon.es/ap/signin?openid.pape.max_auth_age=0&openid.return_to=https%3A%2F%2Fwww.amazon.es%2F&openid.identity=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select&openid.assoc_handle=esflex&openid.mode=checkid_setup&openid.claimed_id=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select&openid.ns=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0';
        const r = await siteRun(ctx, signin, 'amazonEmail', [e], 'PESTAÑA Amazon.es · paso 1 del acceso');
        if (r.error) return r.error;
        if (r.verdict === 'exists') return true;
        if (r.verdict === 'missing') return false;
        if (r.verdict === 'challenge') return 'Amazon pide verificación (captcha): ábrelo a mano';
        return 'Respuesta de Amazon no concluyente' + (r.detail ? ': ' + r.detail : '');
      }
    }),
    existsSource({
      id: 'e-imgur', name: 'Imgur', site: 'https://imgur.com',
      method: 'Comprobación pública de disponibilidad de correo del alta de Imgur (no envía avisos)', endpoint: 'POST https://imgur.com/signin/ajax_email_available',
      async probe(e, ctx) {
        const r = await ctx.req('https://imgur.com/signin/ajax_email_available', { method: 'POST', body: 'email=' + enc(e), headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Accept: '*/*' } });
        const d = ((r.json() || {}).data) || {};
        if (d.available === false) return true;
        if (d.available === true) return false;
        return httpReason(r);
      }
    }),
    {
      id: 'e-mentions', name: 'Menciones en buscadores', cat: 'Mención pública', kind: 'search', reliability: 'media', control: false, info: true, mentions: true, noTab: true,
      method: 'Búsqueda literal del correo en Google (o Bing si Google pide verificación) ejecutada en una pestaña del navegador; solo se aceptan resultados cuyo fragmento contiene el correo exacto',
      endpoint: 'https://www.google.es/search?q="{correo}" · https://www.bing.com/search?q="{correo}"',
      profileUrl: e => `https://www.google.es/search?q=${enc('"' + e + '"')}`,
      async check(e, ctx) {
        const engines = [['Google', `https://www.google.es/search?q=${enc('"' + e + '"')}&num=30&hl=es&filter=0`], ['Bing', `https://www.bing.com/search?q=${enc('"' + e + '"')}&count=30`]];
        const notes = [];
        for (const [name, url] of engines) {
          const r = await siteRun(ctx, url, 'serp', [e], `PESTAÑA búsqueda ${name}`);
          if (r.error) { notes.push(`${name}: ${r.error}`); continue; }
          if (r.captcha) { notes.push(`${name} pide verificación`); continue; }
          const all = r.results || [];
          const exact = all.filter(x => x.exact && U.safeUrl(x.url));
          if (!exact.length) return NF(`${name}: ${all.length ? `${all.length} resultados, ninguno con el correo literal en el fragmento` : 'sin resultados literales'}`);
          const hosts = [...new Set(exact.map(x => U.hostOf(x.url)))];
          return {
            status: 'info', evidenceType: 'Mención pública en buscador', mentions: exact,
            basis: `${name} devuelve páginas cuyo fragmento contiene el correo exacto. Indica publicación del correo en esas páginas; ábrelas para confirmar el contexto y quién lo publicó.`,
            profile: {
              displayName: `${exact.length} página${exact.length > 1 ? 's' : ''} con el correo`, bio: hosts.slice(0, 12).join(', '), url,
              extra: Object.fromEntries([['Buscador', name], ['Resultados revisados', all.length], ...exact.slice(0, 25).map((x, i) => [`Mención ${i + 1}`, `${x.title} — ${x.url} — «${x.snippet.slice(0, 280)}»`])])
            }
          };
        }
        return UNK(notes.join(' · ') || 'Sin respuesta de los buscadores');
      }
    },
    {
      id: 'e-hibp', name: 'Have I Been Pwned', cat: 'Filtraciones', kind: 'api', reliability: 'alta', control: false, info: true, needsKey: 'hibp', noTab: true,
      method: 'API v3 de Have I Been Pwned con la clave del investigador: filtraciones verificadas (servicio, fecha, datos expuestos) y pegados',
      endpoint: 'https://haveibeenpwned.com/api/v3/breachedaccount/{correo}', profileUrl: () => 'https://haveibeenpwned.com/',
      async check(e, ctx) {
        const H = { 'hibp-api-key': (ctx.keys || {}).hibp || '', Accept: 'application/json' };
        const r = await ctx.req(`https://haveibeenpwned.com/api/v3/breachedaccount/${enc(e)}?truncateResponse=false`, { headers: H });
        if (r.status === 401) return UNK('Clave de HIBP no válida');
        if (r.status === 429) return UNK('HIBP limita las consultas con esta clave: espera unos segundos');
        let breaches = [];
        if (r.status === 200) breaches = r.json() || [];
        else if (r.status !== 404) return UNK(httpReason(r));
        let pastes = [];
        try { const p = await ctx.req(`https://haveibeenpwned.com/api/v3/pasteaccount/${enc(e)}`, { aux: true, headers: H, noRetry: true }); if (p.status === 200) pastes = p.json() || []; } catch { /* opcional */ }
        if (!breaches.length && !pastes.length) return NF('Sin filtraciones ni pegados en HIBP');
        breaches.sort((a, b) => String(a.BreachDate).localeCompare(String(b.BreachDate)));
        const extra = { 'Filtraciones': breaches.map(b => b.Name).join(', '), 'Pegados': pastes.length || null };
        breaches.slice(0, 40).forEach(b => { extra[`Filtración · ${b.Title || b.Name}`] = [b.BreachDate, b.Domain, (b.DataClasses || []).join(', '), b.IsVerified === false ? 'no verificada' : null, b.IsSensitive ? 'sensible' : null].filter(Boolean).join(' · '); });
        pastes.slice(0, 15).forEach((p, i) => { extra[`Pegado ${i + 1}`] = [p.Source, p.Id, p.Title, U.date(p.Date)].filter(Boolean).join(' · '); });
        return {
          status: 'info', evidenceType: 'Exposición en filtraciones', leak: true,
          basis: 'Have I Been Pwned verifica las filtraciones que publica. Indica que el correo estuvo registrado en esos servicios en la fecha de la filtración; no acredita titularidad.',
          profile: { displayName: `${breaches.length} filtraciones${pastes.length ? ` y ${pastes.length} pegados` : ''}`, bio: breaches.map(b => `${b.Name} (${String(b.BreachDate || '').slice(0, 4)})`).join(', '),
            created: breaches[0] && breaches[0].BreachDate, url: 'https://haveibeenpwned.com/', extra,
            handles: [] }
        };
      }
    },
    {
      id: 'e-hunter', name: 'Hunter · fuentes públicas', cat: 'Mención pública', kind: 'api', reliability: 'media', control: false, info: true, needsKey: 'hunter', noTab: true,
      method: 'Verificador de Hunter.io con la clave del investigador: páginas web donde Hunter encontró el correo y entregabilidad del buzón',
      endpoint: 'https://api.hunter.io/v2/email-verifier?email={correo}', profileUrl: () => 'https://hunter.io/',
      async check(e, ctx) {
        const r = await ctx.req(`https://api.hunter.io/v2/email-verifier?email=${enc(e)}`, { headers: { 'X-API-KEY': (ctx.keys || {}).hunter || '', Accept: 'application/json' } });
        const j = r.json();
        if (r.status === 401) return UNK('Clave de Hunter no válida');
        if (r.status === 429) return UNK('Hunter: cuota agotada');
        const d = j && j.data;
        if (r.status !== 200 || !d) return UNK(httpReason(r));
        const src = (d.sources || []).filter(x => U.safeUrl(x.uri));
        const base = { 'Estado del buzón': d.status, 'Resultado': d.result, 'Puntuación': d.score, 'Servidor MX': d.mx_records, 'Acepta todo (catch-all)': d.accept_all, 'Webmail': d.webmail, 'Desechable': d.disposable };
        if (!src.length) return { status: 'notfound', reason: `Hunter no conoce páginas públicas con el correo (buzón: ${d.status || 'desconocido'})` };
        return {
          status: 'info', evidenceType: 'Mención pública (índice de Hunter)', mentions: src.map(x => ({ url: x.uri, title: x.domain, snippet: `extraído ${x.extracted_on || '—'}; visto ${x.last_seen_on || '—'}${x.still_on_page ? '; sigue publicado' : ''}`, exact: true })),
          basis: 'Hunter declara haber encontrado el correo publicado en esas páginas. Dato de tercero: abre las páginas para confirmarlo.',
          profile: { displayName: `${src.length} página${src.length > 1 ? 's' : ''} según Hunter`, bio: [...new Set(src.map(x => x.domain))].join(', '), url: 'https://hunter.io/',
            extra: Object.assign(base, ...src.slice(0, 25).map((x, i) => ({ [`Fuente ${i + 1}`]: `${x.uri} — extraído ${x.extracted_on || '—'}, visto ${x.last_seen_on || '—'}${x.still_on_page ? ', sigue publicado' : ''}` }))) }
        };
      }
    }
  ];

  return { user, email };
}
