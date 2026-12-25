/* RASTRO · HUELLA 0.9.0 — fuentes nuevas con resultado directo
   Se construyen con los mismos ayudantes que sources.js (OK/NF/UNK, pageSource, existsSource…)
   para no duplicar la lógica de contraste ni de interpretación de páginas.
   Criterios de inclusión:
     - respuesta explícita de existencia/ausencia (API, JSON o marcador inequívoco);
     - ningún flujo de recuperación, inicio de sesión ni envío de códigos al titular;
     - los servicios de terceros (filtraciones, infostealers) solo se consultan con su opción activada. */
import * as U from './util.js';

const enc = encodeURIComponent;
const pick = (...v) => v.find(x => !U.isEmpty(x)) ?? null;
const lc = s => String(s || '').toLowerCase();

export function buildExtraSources(h) {
  const { OK, NF, UNK, pageSource, existsSource, ogProfile, httpReason } = h;

  /* ---------- Fábricas ---------- */
  /* Instancias Mastodon y compatibles (API /api/v1/accounts/lookup) */
  function mastodonSource({ id, name, host, lookup, cat = 'Redes sociales', reliability = 'alta', valid = /^[A-Za-z0-9_]{1,30}$/ }) {
    const api = lookup || (u => `https://${host}/api/v1/accounts/lookup?acct=${enc(u)}`);
    return {
      id, name, cat, kind: 'api', reliability,
      method: `API pública compatible con Mastodon en ${host} (lookup de cuenta)`,
      endpoint: api('{usuario}').replace(enc('{usuario}'), '{usuario}'),
      profileUrl: u => `https://${host}/@${enc(u)}`, valid,
      async check(u, ctx) {
        const r = await ctx.req(api(u), { headers: { Accept: 'application/json' } });
        if (r.status === 404 || r.status === 410) return NF();
        const j = r.json();
        if (r.status !== 200 || !j || !j.id) return UNK(httpReason(r));
        if (!lookup && (String(j.acct || j.username || '').toLowerCase() !== u.toLowerCase()
          || U.hostOf(j.url) !== host)) return UNK('El alias o la instancia no coinciden con la consulta');
        const fields = (j.fields || []).map(f => ({ name: f.name, value: U.strip(f.value) }));
        return OK({
          displayName: j.display_name, username: String(j.acct || j.username || '').split('@')[0], bio: U.strip(j.note),
          avatar: j.avatar, banner: j.header, followers: j.followers_count, following: j.following_count,
          posts: j.statuses_count, postsLabel: 'publicaciones', created: j.created_at, lastActive: j.last_status_at, url: j.url,
          links: fields.map(f => f.value).filter(v => /^https?:\/\//.test(v)),
          extra: Object.assign({ 'ID': j.id, 'Bot': j.bot, 'Instancia': host }, ...fields.map(f => ({ ['Campo · ' + f.name]: f.value })))
        });
      }
    };
  }

  /* Forjas Gitea/Forgejo */
  function giteaSource({ id, name, host }) {
    return {
      id, name, cat: 'Desarrollo', kind: 'api', reliability: 'alta',
      method: `API Gitea/Forgejo pública de ${host}`, endpoint: `https://${host}/api/v1/users/{usuario}`,
      profileUrl: u => `https://${host}/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{1,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://${host}/api/v1/users/${enc(u)}`);
        if (r.status === 404) return NF();
        const j = r.json();
        if (r.status !== 200 || !j || !j.login) return UNK(httpReason(r));
        return OK({
          displayName: j.full_name, username: j.login, bio: j.description, avatar: j.avatar_url, location: j.location,
          website: j.website, created: j.created, followers: j.followers_count, following: j.following_count,
          emails: j.email && !/noreply|@localhost$/i.test(j.email) ? [j.email] : [], extra: { 'ID numérico': j.id }
        });
      }
    };
  }

  /* Infostealers (Hudson Rock Cavalier, gratuito): por correo o por usuario. Tercero. */
  function hudsonRock(kind) {
    const param = kind === 'email' ? 'email' : 'username';
    const ep = `https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-${param}?${param}=`;
    return {
      id: kind === 'email' ? 'e-hudsonrock' : 'hudsonrock', name: 'Hudson Rock · infostealers', cat: 'Filtraciones', kind: 'api',
      reliability: 'media', leaks: true, control: false, info: true,
      method: `API gratuita de Hudson Rock (tercero): equipos infectados por infostealers donde figura el ${kind === 'email' ? 'correo' : 'usuario'}. No se recogen contraseñas.`,
      endpoint: ep + '{' + (kind === 'email' ? 'correo' : 'usuario') + '}',
      profileUrl: () => 'https://www.hudsonrock.com/free-tools',
      valid: kind === 'email' ? null : /^[A-Za-z0-9._-]{3,64}$/,
      async check(v, ctx) {
        const r = await ctx.req(ep + enc(v), { headers: { Accept: 'application/json' } });
        const j = r.json();
        if (r.status === 404) return NF();
        if (r.status !== 200 || !j) return UNK(httpReason(r));
        const st = Array.isArray(j.stealers) ? j.stealers : [];
        if (!st.length) return /not associated|no est[aá] asociad/i.test(j.message || '') || Array.isArray(j.stealers) ? NF('Sin equipos infectados asociados en Hudson Rock') : UNK('Respuesta de Hudson Rock no interpretable');
        const extra = { 'Equipos infectados': st.length, 'Servicios corporativos expuestos': j.total_corporate_services, 'Servicios de usuario expuestos': j.total_user_services };
        st.slice(0, 5).forEach((s, i) => {
          extra[`Equipo ${i + 1}`] = [U.date(s.date_compromised) && `fecha ${U.date(s.date_compromised)}`, s.stealer_family && `familia ${s.stealer_family}`,
            s.computer_name && `equipo ${s.computer_name}`, s.operating_system, s.ip && `IP ${s.ip}`, s.malware_path && `ruta ${s.malware_path}`,
            Array.isArray(s.antiviruses) && s.antiviruses.length ? `antivirus ${s.antiviruses.join('/')}` : null,
            Array.isArray(s.top_logins) && s.top_logins.length ? `accesos (enmascarados) ${s.top_logins.slice(0, 5).join(', ')}` : null].filter(Boolean).join(' · ');
        });
        const dates = st.map(s => U.date(s.date_compromised)).filter(U.isDay).sort();
        return {
          status: 'info', evidenceType: 'Exposición en infostealer', leak: true,
          basis: 'Hudson Rock declara que el identificador aparece en credenciales robadas por malware. Dato de tercero, no verificado por RASTRO; indica exposición, no titularidad.',
          profile: {
            displayName: `${st.length} equipo${st.length > 1 ? 's' : ''} infectado${st.length > 1 ? 's' : ''}`,
            bio: `Asociado a ${st.length} equipo(s) infectado(s) por infostealer${dates.length ? `; última infección ${dates[dates.length - 1]}` : ''}.`,
            lastActive: dates[dates.length - 1] || null, created: dates[0] || null, url: 'https://www.hudsonrock.com/free-tools', extra
          }
        };
      }
    };
  }

  /* ---------- OpenPGP: lectura mínima de una clave armada (fecha, huella, UIDs) ---------- */
  async function parseArmoredKey(armored) {
    const m = String(armored || '').match(/-----BEGIN PGP PUBLIC KEY BLOCK-----([\s\S]*?)-----END PGP PUBLIC KEY BLOCK-----/);
    if (!m) return null;
    const lines = m[1].split(/\r?\n/).map(l => l.trim());
    const blank = lines.indexOf('');
    const b64 = lines.slice(blank >= 0 ? blank + 1 : 0).filter(l => l && !l.startsWith('=') && !/:/.test(l)).join('');
    let bin;
    try { bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); } catch { return null; }
    const packets = [];
    for (let p = 0; p < bin.length && packets.length < 200;) {
      const b = bin[p++];
      if (!(b & 0x80)) break;
      let tag, len;
      if (b & 0x40) {
        tag = b & 0x3f;
        const l1 = bin[p++];
        if (l1 < 192) len = l1;
        else if (l1 < 224) len = ((l1 - 192) << 8) + bin[p++] + 192;
        else if (l1 === 255) { len = ((bin[p] << 24) | (bin[p + 1] << 16) | (bin[p + 2] << 8) | bin[p + 3]) >>> 0; p += 4; }
        else break;                                   // longitud parcial: no esperada en claves públicas
      } else {
        tag = (b >> 2) & 0x0f;
        const lt = b & 3;
        if (lt === 0) len = bin[p++];
        else if (lt === 1) { len = (bin[p] << 8) | bin[p + 1]; p += 2; }
        else if (lt === 2) { len = ((bin[p] << 24) | (bin[p + 1] << 16) | (bin[p + 2] << 8) | bin[p + 3]) >>> 0; p += 4; }
        else break;
      }
      packets.push({ tag, body: bin.subarray(p, p + len) });
      p += len;
    }
    const pk = packets.find(x => x.tag === 6);
    if (!pk || pk.body.length < 6) return null;
    const version = pk.body[0];
    const created = ((pk.body[1] << 24) | (pk.body[2] << 16) | (pk.body[3] << 8) | pk.body[4]) >>> 0;
    let fingerprint = null;
    if (version === 4) {
      const pre = new Uint8Array(3 + pk.body.length);
      pre[0] = 0x99; pre[1] = (pk.body.length >> 8) & 0xff; pre[2] = pk.body.length & 0xff; pre.set(pk.body, 3);
      const d = await crypto.subtle.digest('SHA-1', pre);
      fingerprint = [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    }
    const uids = packets.filter(x => x.tag === 13).map(x => new TextDecoder().decode(x.body));
    return { version, created: created ? new Date(created * 1000).toISOString() : null, fingerprint, keyId: fingerprint ? fingerprint.slice(-16) : null, uids };
  }

  /* ======================= POR NOMBRE DE USUARIO ======================= */
  const user = [
    {
      id: 'wikimedia', name: 'Wikipedia / Wikimedia', cat: 'Wikis y conocimiento', kind: 'api', reliability: 'alta',
      method: 'API oficial de Wikimedia (cuenta global: wiki principal, fecha de alta, ediciones y wikis donde participa)',
      endpoint: 'https://meta.wikimedia.org/w/api.php?action=query&meta=globaluserinfo&guiuser={usuario}',
      profileUrl: u => `https://meta.wikimedia.org/wiki/Special:CentralAuth/${enc(u)}`, valid: /^[\p{L}\p{N} ._-]{1,85}$/u,
      async check(u, ctx) {
        const r = await ctx.req(`https://meta.wikimedia.org/w/api.php?action=query&meta=globaluserinfo&guiuser=${enc(u)}&guiprop=merged%7Ceditcount&format=json&formatversion=2&origin=*`);
        const j = r.json();
        if (r.status !== 200 || !j || !j.query) return UNK(httpReason(r));
        const g = j.query.globaluserinfo || {};
        if (g.missing !== undefined || !g.name) return NF('Sin cuenta global de Wikimedia');
        const merged = (g.merged || []).slice().sort((a, b) => (b.editcount || 0) - (a.editcount || 0));
        const home = merged.find(w => w.wiki === g.home) || merged[0];
        const homeUrl = home && U.safeUrl(home.url);
        return OK({
          username: String(g.name).replace(/ /g, '_'), displayName: g.name, created: g.registration,
          posts: g.editcount, postsLabel: 'ediciones', url: homeUrl ? `${homeUrl.replace(/\/$/, '')}/wiki/User:${enc(String(g.name).replace(/ /g, '_'))}` : null,
          extra: {
            'ID global': g.id, 'Wiki principal': g.home, 'Bloqueo global': g.locked ? 'Sí' : null,
            'Wikis con actividad': merged.filter(w => w.editcount).slice(0, 12).map(w => `${w.wiki} (${w.editcount})`).join(', '),
            'Wikis vinculados': merged.length
          }
        });
      }
    },
    {
      id: 'revolut', name: 'Revolut (revolut.me)', cat: 'Pagos y creadores', kind: 'api', reliability: 'alta',
      method: 'Perfil web público de revolut.me (nombre y foto que muestra la página de pago)',
      endpoint: 'https://revolut.me/api/web-profile/{usuario}', profileUrl: u => `https://revolut.me/${enc(u)}`,
      valid: /^[A-Za-z0-9_.-]{3,32}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://revolut.me/api/web-profile/${enc(u.toLowerCase())}`, { headers: { Accept: 'application/json' } });
        if (r.status === 404) return NF();
        const j = r.json();
        if (r.status !== 200 || !j || !(j.firstName || j.lastName || j.username)) return UNK(httpReason(r));
        return OK({
          displayName: [j.firstName, j.lastName].filter(Boolean).join(' ') || null, username: j.username || u,
          avatar: U.safeUrl(j.avatar || j.avatarUrl || j.photo),
          extra: { 'Nombre': j.firstName, 'Apellido (tal como se muestra)': j.lastName, 'País': j.countryCode || j.country, 'Cuenta de empresa': j.isBusiness ?? j.business }
        });
      }
    },
    (() => {
      const parse = (html, u) => {
        const h = html || '';
        const i = h.indexOf('"recipientSlugDetails"');
        if (i < 0) return /griffinMetadata|paypalme/i.test(h) ? NF('PayPal.me no muestra un perfil para este alias') : UNK('Página de PayPal sin datos del perfil');
        const seg = h.slice(i, i + 6000);
        const g = k => { const m = seg.match(new RegExp(`"${k}"\\s*:\\s*"([^"]{1,300})"`)); return m ? U.decode(m[1].replace(/\\u([0-9a-f]{4})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))).replace(/\\\//g, '/')) : null; };
        const slugName = g('slugName') || g('slug');
        if (slugName && lc(slugName) !== lc(u)) return UNK('PayPal muestra un perfil con otro alias');
        const name = pick(g('displayName'), g('alternateFullName'), [g('givenName'), g('familyName')].filter(Boolean).join(' '), U.meta(h, 'og:title'));
        return OK({
          displayName: name, username: slugName || u,
          avatar: U.safeUrl(pick(g('profilePhotoUrl'), g('primaryImageUrl'), g('photoUrl'))),
          extra: { 'PayerID': g('payerId'), 'País': g('countryCode'), 'Perfil activo': /"isProfileStatusActive"\s*:\s*true/.test(seg) ? 'Sí' : null, 'Método': 'Datos embebidos en la página paypal.me' }
        });
      };
      return {
        id: 'paypalme', name: 'PayPal.me', cat: 'Pagos y creadores', kind: 'page', reliability: 'media', tabPreferred: true, tabNoGuard: true,
        method: 'Página pública paypal.me: nombre, foto, país y PayerID embebidos (si bloquea, verificación en pestaña)',
        endpoint: 'https://www.paypal.com/paypalme/{usuario}', profileUrl: u => `https://www.paypal.com/paypalme/${enc(u)}`,
        valid: /^[A-Za-z0-9]{1,20}$/,
        async check(u, ctx) {
          const r = await ctx.req(`https://www.paypal.com/paypalme/${enc(u)}`, { headers: { Accept: 'text/html', 'Accept-Language': 'es-ES,es;q=0.9' } });
          if (r.status === 404) return NF();
          if (r.status !== 200) return UNK(httpReason(r) + ': verifica en pestaña');
          return parse(r.text, u);
        },
        tabParse: (page, u) => parse(page.html, u)
      };
    })(),
    {
      id: 'discord', name: 'Discord', cat: 'Mensajería', kind: 'api', reliability: 'media',
      method: 'Comprobación pública de disponibilidad del nombre de usuario del alta de Discord (no envía avisos). Solo indica que el alias está ocupado: Discord no tiene perfiles web públicos',
      endpoint: 'POST https://discord.com/api/v9/unique-username/username-attempt-unauthed',
      valid: /^[A-Za-z0-9_.]{2,32}$/,
      async check(u, ctx) {
        const r = await ctx.req('https://discord.com/api/v9/unique-username/username-attempt-unauthed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u.toLowerCase() }) });
        const j = r.json();
        if (r.status !== 200 || !j || typeof j.taken !== 'boolean') return UNK(httpReason(r));
        if (!j.taken) return NF('El alias está libre en Discord');
        return OK({ username: u.toLowerCase(), existenceOnly: true, bio: 'El nombre de usuario está ocupado en Discord. No hay perfil público que consultar: busca el alias en servidores o pide los datos a la plataforma.', extra: { 'Tipo de comprobación': 'Alias ocupado (formulario de alta)' } });
      }
    },
    {
      id: 'fansly', name: 'Fansly', cat: 'Contenido adulto', kind: 'api', reliability: 'alta',
      method: 'API pública de Fansly (cuenta por nombre de usuario)', endpoint: 'https://apiv3.fansly.com/api/v1/account?usernames={usuario}',
      profileUrl: u => `https://fansly.com/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://apiv3.fansly.com/api/v1/account?usernames=${enc(u)}`, { headers: { Accept: 'application/json' } });
        const j = r.json();
        if (r.status !== 200 || !j || !Array.isArray(j.response)) return UNK(httpReason(r));
        const a = j.response.find(x => lc(x.username) === lc(u));
        if (!a) return j.response.length ? UNK('Fansly devuelve otro usuario') : NF();
        const loc = x => U.safeUrl((((x || {}).locations || [])[0] || {}).location);
        return OK({
          displayName: a.displayName, username: a.username, bio: a.about, location: a.location, created: a.createdAt,
          followers: a.followCount, avatar: loc(a.avatar), banner: loc(a.banner),
          links: (a.profileSocials || []).map(s => U.safeUrl(s.handle && /^https?:/.test(s.handle) ? s.handle : null)).filter(Boolean),
          extra: { 'ID numérico': a.id, 'Me gusta en medios': a.accountMediaLikes, 'Redes declaradas': (a.profileSocials || []).map(s => `${s.providerId}: ${s.handle}`).join(' | ') }
        });
      }
    },
    {
      id: 'mixcloud', name: 'Mixcloud', cat: 'Música', kind: 'api', reliability: 'alta',
      method: 'API oficial pública de Mixcloud', endpoint: 'https://api.mixcloud.com/{usuario}/',
      profileUrl: u => `https://www.mixcloud.com/${enc(u)}/`, valid: /^[A-Za-z0-9_-]{2,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://api.mixcloud.com/${enc(u)}/`);
        if (r.status === 404) return NF();
        const j = r.json();
        if (r.status !== 200 || !j || !j.username) return UNK(httpReason(r));
        return OK({
          displayName: j.name, username: j.username, bio: j.biog, avatar: (j.pictures || {}).extra_large || (j.pictures || {}).large,
          location: [j.city, j.country].filter(Boolean).join(', '), created: j.created_time, lastActive: j.updated_time, url: j.url,
          followers: j.follower_count, following: j.following_count, posts: j.cloudcast_count, postsLabel: 'sesiones',
          extra: { 'Pro': j.is_pro, 'Premium': j.is_premium }
        });
      }
    },
    {
      id: 'dailymotion', name: 'Dailymotion', cat: 'Vídeo', kind: 'api', reliability: 'alta',
      method: 'API oficial pública de Dailymotion', endpoint: 'https://api.dailymotion.com/user/{usuario}',
      profileUrl: u => `https://www.dailymotion.com/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{3,50}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://api.dailymotion.com/user/${enc(u)}?fields=id,username,screenname,description,avatar_720_url,cover_250_url,followers_total,following_total,videos_total,country,created_time,verified,url`);
        if (r.status === 404 || r.status === 400) return NF();
        const j = r.json();
        if (r.status !== 200 || !j || !j.id) return UNK(httpReason(r));
        if (j.username && lc(j.username) !== lc(u)) return UNK('Dailymotion resuelve otro usuario (posible ID interno)');
        return OK({
          displayName: j.screenname, username: j.username, bio: j.description, avatar: j.avatar_720_url, banner: j.cover_250_url,
          followers: j.followers_total, following: j.following_total, posts: j.videos_total, postsLabel: 'vídeos',
          location: j.country, created: j.created_time, url: j.url, verified: j.verified ? 'Verificada' : null, extra: { 'ID': j.id }
        });
      }
    },
    pageSource({
      id: 'medium', name: 'Medium', cat: 'Blogs', reliability: 'media', url: u => `https://medium.com/@${enc(u)}`, valid: /^[A-Za-z0-9_.]{1,30}$/,
      parse(html, u) {
        const canon = U.meta(html, 'og:url') || (html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)/i) || [])[1] || '';
        if (!new RegExp(`medium\\.com/@${u.replace(/[.]/g, '\\.')}(?:[/?#"]|$)`, 'i').test(U.decode(canon))) return { __status: UNK('Página de Medium sin perfil reconocible') };
        const p = ogProfile(html, 'Medium');
        return { __status: OK({ ...p, username: u, extra: { 'Seguidores (texto)': (html.match(/([\d.,]+[KkMm]?)\s+(?:Followers|seguidores)/) || [])[1] } }) };
      }
    }),
    pageSource({
      id: 'spotify', name: 'Spotify (usuario)', cat: 'Música', reliability: 'media', url: u => `https://open.spotify.com/user/${enc(u)}`, valid: /^[A-Za-z0-9._-]{1,40}$/,
      parse(html, u) {
        const canon = U.decode(U.meta(html, 'og:url') || '');
        if (!new RegExp(`/user/${u.replace(/[.]/g, '\\.')}(?:[/?#]|$)`, 'i').test(canon) || U.meta(html, 'og:type') !== 'profile') return { __status: UNK('Página de Spotify sin perfil de usuario reconocible') };
        const p = ogProfile(html, 'Spotify');
        return { __status: OK({ ...p, username: u, extra: { 'Descripción Open Graph': U.meta(html, 'og:description') } }) };
      }
    }),
    {
      id: 'codeforces', name: 'Codeforces', cat: 'Desarrollo', kind: 'api', reliability: 'alta',
      method: 'API oficial pública de Codeforces (user.info)', endpoint: 'https://codeforces.com/api/user.info?handles={usuario}',
      profileUrl: u => `https://codeforces.com/profile/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{3,24}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://codeforces.com/api/user.info?handles=${enc(u)}`);
        const j = r.json();
        if (j && j.status === 'FAILED' && /not found/i.test(j.comment || '')) return NF();
        if (r.status !== 200 || !j || j.status !== 'OK' || !j.result?.[0]) return UNK(httpReason(r));
        const x = j.result[0];
        return OK({
          displayName: [x.firstName, x.lastName].filter(Boolean).join(' ') || null, username: x.handle, avatar: U.safeUrl(x.titlePhoto || x.avatar),
          location: [x.city, x.country].filter(Boolean).join(', '), created: x.registrationTimeSeconds, lastActive: x.lastOnlineTimeSeconds,
          followers: x.friendOfCount, extra: { 'Organización': x.organization, 'Rating': x.rating, 'Rango': x.rank, 'Rating máximo': x.maxRating, 'Contribución': x.contribution }
        });
      }
    },
    {
      id: 'codewars', name: 'Codewars', cat: 'Desarrollo', kind: 'api', reliability: 'alta',
      method: 'API pública v1 de Codewars', endpoint: 'https://www.codewars.com/api/v1/users/{usuario}',
      profileUrl: u => `https://www.codewars.com/users/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{1,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://www.codewars.com/api/v1/users/${enc(u)}`);
        if (r.status === 404) return NF();
        const j = r.json();
        if (r.status !== 200 || !j || !j.username) return UNK(httpReason(r));
        return OK({
          displayName: j.name, username: j.username, posts: (j.codeChallenges || {}).totalCompleted, postsLabel: 'retos',
          extra: { 'ID': j.id, 'Clan': j.clan, 'Honor': j.honor, 'Posición': j.leaderboardPosition, 'Lenguajes': Object.keys((j.ranks || {}).languages || {}).join(', ') }
        });
      }
    },
    {
      id: 'tryhackme', name: 'TryHackMe', cat: 'Ciberseguridad', kind: 'api', reliability: 'media',
      method: 'Endpoint público de existencia de usuario de TryHackMe', endpoint: 'https://tryhackme.com/api/user/exist/{usuario}',
      profileUrl: u => `https://tryhackme.com/p/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://tryhackme.com/api/user/exist/${enc(u)}`, { headers: { Accept: 'application/json' } });
        const j = r.json();
        if (r.status !== 200 || !j || typeof j.success !== 'boolean') return UNK(httpReason(r));
        return j.success ? OK({ username: u, bio: 'Usuario registrado en TryHackMe (plataforma de formación en hacking).' }) : NF();
      }
    },
    {
      id: 'hackerone', name: 'HackerOne', cat: 'Ciberseguridad', kind: 'api', reliability: 'media',
      method: 'GraphQL público de HackerOne (resolución de perfil por nombre)', endpoint: 'POST https://hackerone.com/graphql',
      profileUrl: u => `https://hackerone.com/${enc(u)}`, valid: /^[A-Za-z0-9_-]{2,40}$/,
      async check(u, ctx) {
        const body = JSON.stringify({ query: 'query($url: URI!){resource(url:$url){__typename ... on User{username}}}', variables: { url: u } });
        const r = await ctx.req('https://hackerone.com/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
        const j = r.json();
        if (r.status !== 200 || !j) return UNK(httpReason(r));
        const res = (j.data || {}).resource;
        if (res && res.username && lc(res.username) === lc(u)) return OK({ username: res.username, bio: 'Investigador registrado en HackerOne (programas de recompensas por vulnerabilidades).' });
        if (/NOT_FOUND/.test(r.text || '') || (j.data && !res)) return NF();
        return UNK('Respuesta de HackerOne no concluyente');
      }
    },
    {
      id: 'bugcrowd', name: 'Bugcrowd', cat: 'Ciberseguridad', kind: 'api', reliability: 'media',
      method: 'Servicio público de perfiles de Bugcrowd', endpoint: 'https://bugcrowd.com/profile-service/v1/profiles/{usuario}',
      profileUrl: u => `https://bugcrowd.com/${enc(u)}`, valid: /^[A-Za-z0-9_.-]{2,40}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://bugcrowd.com/profile-service/v1/profiles/${enc(u)}`, { headers: { Accept: 'application/json' } });
        if (r.status === 404) return NF();
        const j = r.json();
        const d = j && (j.data || j.profile || j);
        if (r.status !== 200 || !d || !d.username) return UNK(httpReason(r));
        if (lc(d.username) !== lc(u)) return UNK('Bugcrowd devuelve otro usuario');
        return OK({ username: d.username, displayName: pick(d.name, d.display_name), bio: pick(d.bio, d.about), avatar: U.safeUrl(pick(d.avatar, d.avatar_url, d.image)), location: pick(d.country, d.location) });
      }
    },
    {
      id: 'bitbucket', name: 'Bitbucket', cat: 'Desarrollo', kind: 'api', reliability: 'alta',
      method: 'API REST 2.0 pública de Bitbucket (repositorios del espacio de trabajo)', endpoint: 'https://bitbucket.org/!api/2.0/repositories/{usuario}',
      profileUrl: u => `https://bitbucket.org/${enc(u)}/`, valid: /^[A-Za-z0-9_-]{1,62}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://bitbucket.org/!api/2.0/repositories/${enc(u)}?pagelen=10&sort=-updated_on`, { headers: { Accept: 'application/json' } });
        if (r.status === 404) return NF();
        const j = r.json();
        if (r.status !== 200 || !j || !Array.isArray(j.values)) return UNK(httpReason(r));
        const own = (j.values[0] || {}).owner || {};
        return OK({
          displayName: own.display_name, username: own.username || u, avatar: U.safeUrl((((own.links || {}).avatar) || {}).href),
          posts: j.size, postsLabel: 'repositorios públicos', lastActive: (j.values[0] || {}).updated_on,
          extra: { 'Tipo': own.type, 'UUID': own.uuid, 'Account ID': own.account_id, 'Repositorios (muestra)': j.values.map(v => v.full_name).join(', ') }
        });
      }
    },
    giteaSource({ id: 'gitea', name: 'Gitea.com', host: 'gitea.com' }),
    {
      id: 'faceit', name: 'FACEIT', cat: 'Juegos', kind: 'api', reliability: 'media',
      method: 'API web pública de FACEIT (perfil por apodo)', endpoint: 'https://www.faceit.com/api/users/v1/nicknames/{usuario}',
      profileUrl: u => `https://www.faceit.com/es/players/${enc(u)}`, valid: /^[A-Za-z0-9_-]{2,16}$/,
      async check(u, ctx) {
        const r = await ctx.req(`https://www.faceit.com/api/users/v1/nicknames/${enc(u)}`, { headers: { Accept: 'application/json' } });
        if (r.status === 404) return NF();
        const j = r.json();
        const p = j && j.payload;
        if (r.status !== 200 || !p || !p.nickname) return UNK(httpReason(r));
        return OK({
          username: p.nickname, avatar: U.safeUrl(p.avatar), banner: U.safeUrl(p.cover_image_url), location: p.country, created: p.created_at,
          extra: { 'ID': p.id || p.guid, 'Juegos': Object.keys(p.games || {}).join(', '), 'Steam ID64': (p.platforms || {}).steam?.id64 || p.steam_id_64, 'Membresías': (p.memberships || []).join(', ') },
          handles: (p.platforms || {}).steam?.nickname ? [{ platform: 'Steam', handle: p.platforms.steam.nickname }] : []
        });
      }
    },
    ...['mastodon.world', 'mas.to', 'fosstodon.org'].map(host =>
      mastodonSource({ id: host.replaceAll('.', ''), name: 'Mastodon (' + host + ')', host })),
    mastodonSource({ id: 'mastoes', name: 'Mastodon (masto.es)', host: 'masto.es' }),
    mastodonSource({ id: 'mastonline', name: 'Mastodon (mastodon.online)', host: 'mastodon.online' }),
    mastodonSource({ id: 'mstdnsocial', name: 'Mastodon (mstdn.social)', host: 'mstdn.social' }),
    mastodonSource({ id: 'infosecexch', name: 'Mastodon (infosec.exchange)', host: 'infosec.exchange' }),
    mastodonSource({ id: 'gab', name: 'Gab', host: 'gab.com', reliability: 'media', lookup: u => `https://gab.com/api/v1/account_by_username/${enc(u)}` }),
    mastodonSource({ id: 'truthsocial', name: 'Truth Social', host: 'truthsocial.com', reliability: 'media' }),
    {
      id: 'wayback', name: 'Wayback Machine (perfiles archivados)', cat: 'Archivo', kind: 'api', reliability: 'alta', control: false, info: true,
      method: 'API de disponibilidad de Internet Archive: captura más antigua de x.com/twitter, Instagram, TikTok, Facebook, Fotolog y Taringa con ese alias (útil para cuentas borradas, renombradas o de redes cerradas)',
      endpoint: 'https://archive.org/wayback/available?url={red}/{usuario}&timestamp=19960101',
      profileUrl: u => `https://web.archive.org/web/*/twitter.com/${enc(u)}*`, valid: /^[A-Za-z0-9._-]{2,40}$/,
      async check(u, ctx) {
        const targets = [['X / Twitter', `twitter.com/${u}`], ['Instagram', `instagram.com/${u}/`], ['TikTok', `tiktok.com/@${u}`], ['Facebook', `facebook.com/${u}`],
          ['Fotolog (cerrado)', `fotolog.com/${u}`], ['Taringa (cerrado en 2024)', `taringa.net/${u}`]];
        const found = [], issues = [];
        await Promise.all(targets.map(async ([label, t]) => {
          try {
            const r = await ctx.req(`https://archive.org/wayback/available?url=${enc(t)}&timestamp=19960101`, { noRetry: true });
            const c = ((r.json() || {}).archived_snapshots || {}).closest;
            if (r.status !== 200) { issues.push(`${label}: HTTP ${r.status}`); return; }
            if (c && c.available && String(c.status) === '200') found.push({ r, label, ts: c.timestamp, url: String(c.url).replace(/^http:/, 'https:') });
          } catch (e) { issues.push(`${label}: ${e.message || e}`); }
        }));
        if (!found.length) return issues.length === targets.length ? UNK('Internet Archive no respondió: ' + issues.join(' · ')) : NF('Sin capturas archivadas con respuesta 200 de esos perfiles' + (issues.length ? ` (sin respuesta: ${issues.join(', ')})` : ''));
        const day = ts => `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;
        found.sort((a, b) => a.ts.localeCompare(b.ts));
        ctx.last = found[0].r;                        // sustenta el hallazgo la captura más antigua, no la última respuesta en llegar
        return {
          status: 'info', evidenceType: 'Perfil archivado', basis: 'Internet Archive conserva una captura (HTTP 200) de la URL del perfil con ese alias. Prueba que la página existió en esa fecha; no que siga existiendo ni quién la gestionaba.',
          profile: {
            displayName: `${found.length} red${found.length > 1 ? 'es' : ''} con capturas`, username: u,
            bio: found.map(f => `${f.label}: primera captura ${day(f.ts)}`).join(' · '), created: day(found[0].ts),
            url: `https://web.archive.org/web/*/twitter.com/${enc(u)}*`,
            extra: Object.fromEntries([...found.map(f => [`${f.label} · primera captura`, f.url]), ['Sin respuesta', issues.join(' · ') || null]])
          }
        };
      }
    },
    hudsonRock('username')
  ];

  /* ======================= POR CORREO ======================= */
  const email = [
    {
      id: 'e-openpgp', name: 'keys.openpgp.org', cat: 'Perfil asociado', kind: 'api', reliability: 'alta', control: false,
      method: 'Directorio verificado de claves OpenPGP: solo publica una identidad si su titular confirmó el correo. Devuelve huella, fecha de creación e identidades',
      endpoint: 'https://keys.openpgp.org/vks/v1/by-email/{correo}',
      async check(e, ctx) {
        const r = await ctx.req(`https://keys.openpgp.org/vks/v1/by-email/${enc(e)}`);
        if (r.status === 404) return NF('Sin clave con este correo verificado en keys.openpgp.org');
        if (r.status !== 200 || !/BEGIN PGP PUBLIC KEY BLOCK/.test(r.text || '')) return UNK(httpReason(r));
        const k = await parseArmoredKey(r.text);
        const names = [...new Set(((k && k.uids) || []).map(x => x.replace(/<[^>]*>/, '').replace(/\(.*?\)/, '').trim()).filter(Boolean))];
        return {
          status: 'found', evidenceType: 'Correo verificado por el directorio de claves',
          basis: 'keys.openpgp.org solo publica la identidad tras confirmar el correo por un enlace enviado a ese buzón: quien creó la clave controlaba el correo en esa fecha. No acredita identidad civil.',
          profile: {
            displayName: names.join(' / ') || null, emails: [e], created: k && k.created,
            url: k && k.fingerprint ? `https://keys.openpgp.org/search?q=${k.fingerprint}` : `https://keys.openpgp.org/search?q=${enc(e)}`,
            extra: { 'Huella (fingerprint)': k && k.fingerprint, 'ID de clave': k && k.keyId, 'Versión de clave': k && k.version, 'Identidades (UID)': ((k && k.uids) || []).join(' | ') }
          }
        };
      }
    },
    existsSource({
      id: 'e-microsoft', name: 'Microsoft (cuenta personal o Entra ID)', reliability: 'media', site: 'https://login.microsoftonline.com',
      method: 'Consulta previa del inicio de sesión de Microsoft (GetCredentialType): el servicio indica si el nombre de usuario existe, sin enviar avisos ni códigos',
      endpoint: 'POST https://login.microsoftonline.com/common/GetCredentialType',
      async probe(e, ctx) {
        const r = await ctx.req('https://login.microsoftonline.com/common/GetCredentialType', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ Username: e, isOtherIdpSupported: true, checkPhones: false, isRemoteNGCSupported: true, isCookieBannerShown: false, isFidoSupported: true, forceotclogin: false, isExternalFederationDisallowed: false, isRemoteConnectSupported: false, federationFlags: 0, isSignup: false }) });
        const j = r.json();
        if (r.status !== 200 || !j || typeof j.IfExistsResult !== 'number') return httpReason(r);
        if (j.ThrottleStatus === 1) return 'Microsoft limita temporalmente las consultas (ThrottleStatus): repite más tarde';
        const dom = { 1: 'Desconocido (no es Entra ID)', 2: 'Cuenta personal Microsoft', 3: 'Entra ID administrado', 4: 'Entra ID federado' }[(j.EstsProperties || {}).DomainType] || null;
        const cred = j.Credentials || {};
        const extra = { 'Tipo de dominio': dom, 'Resultado (IfExistsResult)': j.IfExistsResult, 'Con contraseña': cred.HasPassword, 'Federación': U.safeUrl(cred.FederationRedirectUrl), 'Inquilino no administrado': j.IsUnmanaged, 'Marca del inquilino': (((j.EstsProperties || {}).UserTenantBranding || [])[0] || {}).BoilerPlateText ? 'Sí (personalizada)' : null };
        if (j.IfExistsResult === 0 || j.IfExistsResult === 6) return { exists: true, extra: { ...extra, 'Clase de cuenta': j.IfExistsResult === 6 ? 'Organizativa y personal' : 'Organizativa (Entra ID / Microsoft 365)' } };
        if (j.IfExistsResult === 5) return { exists: true, extra: { ...extra, 'Clase de cuenta': 'Personal (Outlook, Hotmail, Xbox, Skype…)' } };
        if (j.IfExistsResult === 1) return false;
        return `Respuesta de Microsoft no concluyente (IfExistsResult ${j.IfExistsResult})`;
      }
    }),
    existsSource({
      id: 'e-adobe', name: 'Adobe', site: 'https://account.adobe.com',
      method: 'Consulta previa del inicio de sesión de Adobe (tipos de cuenta asociados al correo; no envía avisos)',
      endpoint: 'POST https://auth.services.adobe.com/signin/v2/users/accounts',
      async probe(e, ctx) {
        const r = await ctx.req('https://auth.services.adobe.com/signin/v2/users/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-IMS-ClientId': 'adobedotcom2', Accept: 'application/json' }, body: JSON.stringify({ username: e, usernameType: 'EMAIL' }) });
        const j = r.json();
        if (r.status !== 200 || !Array.isArray(j)) return httpReason(r);
        if (!j.length) return false;
        const a = j[0] || {};
        return { exists: true, extra: { 'Tipo de cuenta': j.map(x => x.type).filter(Boolean).join(', '), 'Estado': (a.status || {}).code, 'Métodos de acceso': (a.authenticationMethods || []).map(m => m.id).join(', '), 'Cuentas asociadas': j.length } };
      }
    }),
    existsSource({
      id: 'e-chesscom', name: 'Chess.com', site: 'https://www.chess.com',
      method: 'Comprobación pública de disponibilidad del correo del alta de Chess.com (no envía avisos)',
      endpoint: 'https://www.chess.com/callback/email/available?email={correo}',
      async probe(e, ctx) {
        const r = await ctx.req(`https://www.chess.com/callback/email/available?email=${enc(e)}`, { headers: { Accept: 'application/json' } });
        const j = r.json();
        if (j && j.isEmailAvailable === false) return true;
        if (j && j.isEmailAvailable === true) return false;
        return httpReason(r);
      }
    }),
    existsSource({
      id: 'e-lastpass', name: 'LastPass', site: 'https://www.lastpass.com',
      method: 'Comprobación pública de disponibilidad del alta de LastPass (no envía avisos)',
      endpoint: 'https://lastpass.com/create_account.php?check=avail&username={correo}',
      async probe(e, ctx) {
        const r = await ctx.req(`https://lastpass.com/create_account.php?check=avail&skipcontent=1&mistype=1&username=${enc(e)}`);
        const t = String(r.text || '').trim();
        if (r.status !== 200) return httpReason(r);
        if (t === 'no') return true;
        if (t === 'ok' || t === 'emailinvalid') return false;
        return 'Respuesta de LastPass no reconocida';
      }
    }),
    existsSource({
      id: 'e-mailru', name: 'Mail.ru (buzón)', reliability: 'alta', site: 'https://mail.ru',
      method: 'API pública de existencia de buzón de Mail.ru (solo dominios del grupo: mail.ru, inbox.ru, list.ru, bk.ru, internet.ru)',
      endpoint: 'POST https://account.mail.ru/api/v1/user/exists', valid: /@(mail|inbox|list|bk|internet)\.ru$/i,
      async probe(e, ctx) {
        const r = await ctx.req('https://account.mail.ru/api/v1/user/exists', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=' + enc(e) });
        const b = (r.json() || {}).body;
        if (b && b.exists === true) return true;
        if (b && b.exists === false) return false;
        return httpReason(r);
      }
    }),
    hudsonRock('email'),
    {
      id: 'e-xposedornot', name: 'XposedOrNot · filtraciones', cat: 'Filtraciones', kind: 'api', reliability: 'media', leaks: true, control: false, info: true,
      method: 'API gratuita de XposedOrNot (tercero): filtraciones públicas en las que aparece el correo, con tipo de datos expuestos',
      endpoint: 'https://api.xposedornot.com/v1/check-email/{correo}', profileUrl: () => 'https://xposedornot.com/',
      async check(e, ctx) {
        const r = await ctx.req(`https://api.xposedornot.com/v1/check-email/${enc(e)}`, { headers: { Accept: 'application/json' } });
        const j = r.json();
        if (r.status === 404 || (j && /not found/i.test(j.Error || ''))) return NF('Sin filtraciones registradas en XposedOrNot');
        if (r.status !== 200 || !j || !Array.isArray(j.breaches)) return UNK(httpReason(r));
        const names = [...new Set(j.breaches.flat().filter(Boolean))];
        if (!names.length) return NF('Sin filtraciones registradas en XposedOrNot');
        let details = [];
        try {
          const a = await ctx.req(`https://api.xposedornot.com/v1/breach-analytics?email=${enc(e)}`, { aux: true, headers: { Accept: 'application/json' }, noRetry: true });
          details = ((((a.json() || {}).ExposedBreaches) || {}).breaches_details) || [];
        } catch { /* el detalle es opcional */ }
        const extra = { 'Filtraciones': names.join(', ') };
        details.slice(0, 25).forEach(d => { extra[`Filtración · ${d.breach}`] = [d.xposed_date && `año ${d.xposed_date}`, d.domain, d.xposed_data && `datos: ${String(d.xposed_data).replace(/;/g, ', ')}`, d.password_risk && `contraseñas: ${d.password_risk}`].filter(Boolean).join(' · '); });
        const years = details.map(d => String(d.xposed_date || '')).filter(y => /^\d{4}$/.test(y)).sort();
        return {
          status: 'info', evidenceType: 'Exposición en filtraciones', leak: true,
          basis: 'Un tercero declara que el correo figura en esas filtraciones. Indica que el correo estuvo registrado en esos servicios; no acredita titularidad y no se descargan credenciales.',
          profile: { displayName: `${names.length} filtración${names.length > 1 ? 'es' : ''}`, bio: names.join(', '), created: years[0] ? `${years[0]}-01-01` : null, url: 'https://xposedornot.com/', extra }
        };
      }
    },
    {
      id: 'e-leakcheck', name: 'LeakCheck · filtraciones', cat: 'Filtraciones', kind: 'api', reliability: 'media', leaks: true, control: false, info: true,
      method: 'API pública gratuita de LeakCheck (tercero): nombre y fecha de las bases de datos filtradas y tipos de campo, sin credenciales',
      endpoint: 'https://leakcheck.io/api/public?check={correo}', profileUrl: () => 'https://leakcheck.io/',
      async check(e, ctx) {
        const r = await ctx.req(`https://leakcheck.io/api/public?check=${enc(e)}`, { headers: { Accept: 'application/json' } });
        const j = r.json();
        if (j && j.success === false && /not found/i.test(j.error || '')) return NF('Sin filtraciones en el índice público de LeakCheck');
        if (r.status !== 200 || !j || j.success !== true) return UNK(j && j.error ? `LeakCheck: ${j.error}` : httpReason(r));
        const src = (j.sources || []).filter(s => s && s.name);
        if (!j.found && !src.length) return NF('Sin filtraciones en el índice público de LeakCheck');
        const dates = src.map(s => s.date).filter(d => /^\d{4}(-\d{2})?$/.test(d || '')).sort();
        return {
          status: 'info', evidenceType: 'Exposición en filtraciones', leak: true,
          basis: 'Un tercero declara que el correo figura en esas bases filtradas. Sugiere registro en esos servicios; no acredita titularidad y no se descargan credenciales.',
          profile: {
            displayName: `${j.found || src.length} registro${(j.found || src.length) > 1 ? 's' : ''} filtrado${(j.found || src.length) > 1 ? 's' : ''}`,
            bio: src.map(s => `${s.name}${s.date ? ` (${s.date})` : ''}`).join(', '), created: dates[0] ? (dates[0].length === 4 ? dates[0] + '-01-01' : dates[0] + '-01') : null,
            url: 'https://leakcheck.io/', extra: { 'Bases filtradas': src.map(s => `${s.name}${s.date ? ` (${s.date})` : ''}`).join(' | '), 'Campos expuestos': (j.fields || []).join(', ') }
          }
        };
      }
    },
    {
      id: 'e-rdap', name: 'Registro del dominio (RDAP)', cat: 'Infraestructura', kind: 'api', reliability: 'alta', control: false, info: true,
      method: 'RDAP (sucesor de WHOIS) vía rdap.org: fecha de alta, registrador y estado del dominio. Solo dominios propios: se omite en correo gratuito',
      endpoint: 'https://rdap.org/domain/{dominio}',
      async check(e, ctx) {
        const dom = e.split('@')[1].toLowerCase();
        if (U.isFreemail(dom)) return { status: 'na', reason: 'Proveedor de correo gratuito o de operador: su registro no aporta sobre el titular' };
        const r = await ctx.req(`https://rdap.org/domain/${enc(dom)}`, { headers: { Accept: 'application/rdap+json, application/json' } });
        if (r.status === 404) return UNK('RDAP sin datos: el registro de este TLD (p. ej. .es) puede no ofrecer RDAP; consulta su WHOIS oficial');
        const j = r.json();
        if (r.status !== 200 || !j || !j.ldhName) return UNK(httpReason(r));
        const ev = a => ((j.events || []).find(x => x.eventAction === a) || {}).eventDate || null;
        const ent = role => (j.entities || []).find(x => (x.roles || []).includes(role));
        const fn = x => { const v = ((x || {}).vcardArray || [])[1] || []; return (v.find(f => f[0] === 'fn') || [])[3] || null; };
        const reg = ev('registration');
        const days = reg ? Math.floor((Date.now() - new Date(reg)) / 86400000) : null;
        const fresh = days !== null && days < 180;
        return {
          status: 'info', evidenceType: 'Infraestructura', basis: 'Datos públicos del registro del dominio del correo. Describen el dominio, no el buzón ni su titular.',
          profile: {
            displayName: dom, created: reg, lastActive: ev('last changed'),
            bio: [reg ? `Dominio registrado el ${U.date(reg)}${days !== null ? ` (hace ${days} días)` : ''}` : 'Sin fecha de registro', fresh ? '⚠ dominio de creación reciente' : null, fn(ent('registrar')) && `registrador: ${fn(ent('registrar'))}`].filter(Boolean).join(' · '),
            extra: {
              'Alta': reg, 'Expiración': ev('expiration'), 'Último cambio': ev('last changed'), 'Registrador': fn(ent('registrar')),
              'Titular (si es público)': fn(ent('registrant')), 'Estado': (j.status || []).join(', '),
              'Servidores DNS': (j.nameservers || []).map(n => lc(n.ldhName)).join(', '), 'Dominio reciente (<180 días)': fresh ? 'Sí' : null
            }
          }
        };
      }
    }
  ];

  return { user, email };
}

/* Servicios conocidos por los registros TXT de verificación de dominio */
const TXT_SERVICES = [
  [/^google-site-verification=/i, 'Google (Search Console / Workspace)'], [/^MS=ms\d+/i, 'Microsoft 365'], [/^facebook-domain-verification=/i, 'Meta / Facebook Business'],
  [/^apple-domain-verification=/i, 'Apple'], [/^atlassian-domain-verification=/i, 'Atlassian'], [/^docusign=/i, 'DocuSign'], [/^zoom-domain-verification/i, 'Zoom'],
  [/^adobe-idp-site-verification=/i, 'Adobe'], [/^stripe-verification=/i, 'Stripe'], [/^globalsign-domain-verification=/i, 'GlobalSign'],
  [/^dropbox-domain-verification=/i, 'Dropbox'], [/^slack-domain-verification=/i, 'Slack'], [/^yandex-verification:/i, 'Yandex'],
  [/^have-i-been-pwned-verification=/i, 'Have I Been Pwned'], [/^openai-domain-verification=/i, 'OpenAI'], [/^hubspot-developer-verification=/i, 'HubSpot'],
  [/^shopify-verification-code=/i, 'Shopify'], [/^wix-verification-code/i, 'Wix'], [/^cisco-ci-domain-verification=/i, 'Cisco Webex'],
  [/^teamviewer-sso-verification=/i, 'TeamViewer'], [/^mailru-verification:/i, 'Mail.ru'], [/^brevo-code:|^Sendinblue-code:/i, 'Brevo / Sendinblue'],
  [/^mandrill_verify\./i, 'Mailchimp Mandrill'], [/^amazonses:/i, 'Amazon SES'], [/^canva-site-verification=/i, 'Canva'], [/^notion-domain-verification/i, 'Notion'],
  [/^miro-verification=/i, 'Miro'], [/^twilio-domain-verification=/i, 'Twilio'], [/^bitwarden-domain-verification=/i, 'Bitwarden'], [/^1password-site-verification=/i, '1Password']
];
export function txtInsights(records) {
  const txt = records.map(r => String(r || '').replace(/^"|"$/g, '').replace(/"\s*"/g, ''));
  const spf = txt.find(t => /^v=spf1\b/i.test(t)) || null;
  const services = [...new Set(txt.flatMap(t => TXT_SERVICES.filter(([re]) => re.test(t)).map(([, n]) => n)))];
  const includes = spf ? [...spf.matchAll(/include:([^\s]+)/gi)].map(m => m[1].toLowerCase()) : [];
  return { spf, services, includes };
}
