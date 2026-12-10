# RASTRO · HUELLA 0.9.0
Creado por S3GAD3 · Kit RASTRO.

Extensión Manifest V3 para investigar huellas públicas por nombre de usuario y correo. Conserva el logotipo aportado y la interfaz azul institucional.

## Novedades 0.9.0

### Fuentes nuevas con resultado directo (78 → 103 por usuario, 17 → 27 por correo)
**Por correo**
- **Gravatar ampliado**: además de la API v3 (SHA-256), lee el perfil heredado por MD5: nombre, ubicación, «sobre mí» y las **cuentas verificadas con su alias**, que pasan a Identificadores como pivotes. Muestra ambos hashes. Se mantiene la comprobación de avatar.
- **keys.openpgp.org**: solo publica una identidad si su titular confirmó el correo. Devuelve huella, ID y fecha de creación de la clave (lector OpenPGP propio, sin dependencias).
- **Microsoft** (cuenta personal o Entra ID), **Adobe**, **Chess.com**, **LastPass** y **Mail.ru** (solo dominios del grupo). Son consultas previas al inicio de sesión o comprobaciones del alta que no envían avisos ni códigos. Quedan como «indicio de registro» y siguen sujetas al control con correo inexistente.
- **Registro del dominio (RDAP)**: fecha de alta, registrador, estado y DNS. Avisa si el dominio tiene menos de 180 días. Se omite con correo gratuito u operador.
- **Dominio del correo**: además de MX, en dominios propios lee TXT/SPF/DMARC y reconoce más de 30 servicios por sus registros de verificación (Microsoft 365, Google, Meta Business, Stripe…).

**Filtraciones e infostealers** (nueva opción, desactivada por defecto; servicios de terceros)
- **Hudson Rock** (correo y usuario): equipos infectados, familia de malware, fecha, nombre del equipo, IP enmascarada. Nunca se recogen contraseñas.
- **XposedOrNot** y **LeakCheck**: filtraciones en las que figura el correo, con año y tipo de datos expuestos. No se descargan credenciales.
- Se presentan como «Inteligencia», no como cuentas, con su fundamento.

**Por usuario**
- Wikipedia/Wikimedia (cuenta global), **Revolut** (revolut.me), **PayPal.me**, **Discord** (alias ocupado), Fansly, Mixcloud, Dailymotion, Medium, Spotify, Codeforces, Codewars, TryHackMe, HackerOne, Bugcrowd, Bitbucket, Gitea.com, FACEIT, Mastodon (masto.es, mastodon.online, mstdn.social, infosec.exchange), Gab y Truth Social.
- **Wayback Machine**: primera captura archivada de los perfiles de X/Twitter, Instagram, TikTok y Facebook con ese alias (útil con cuentas borradas o renombradas).
- Mejoras: TikTok recurre a oEmbed si la página no trae datos; Tellonym usa su API; Snapchat lee nombre, bio, suscriptores y Snapcode de `__NEXT_DATA__`.

### Resultados más claros
- **Tarjetas de resumen** que sirven de filtro: Relevantes, Con vínculo, Solo alias, Inteligencia, Requieren acción, No encontrados, No aplica, Todos.
- Cada consulta se divide en **Cuentas localizadas**, **Inteligencia y datos técnicos**, **Requieren comprobación manual** y **Sin resultado** (este último en formato compacto y plegado).
- **Vista tabla** alternativa, con el mismo filtro.
- Insignias de origen del dato: automático, pestaña, **manual**, **captura**, tercero, proveedor externo.

### Comprobación manual integrada
- Lo que no se resuelve solo aparece como **REQUIERE ACCIÓN**, con el motivo, qué hacer y los botones ↗ Abrir · ⟳ Verificar en pestaña · 📷 Capturar · ✎ Registrar.
- **📷 Capturar**: elige la pestaña donde tengas abierto el perfil. La extensión guarda la **imagen visible (JPEG), el HTML renderizado y el SHA-256 de ambos**, lee la página con el mismo intérprete que la verificación en pestaña y **propone el resultado** (p. ej. ENCONTRADO con nombre y foto). Tú lo confirmas.
- **Menú contextual en cualquier web**: «añadir esta página a la investigación» o «añadir la selección como evidencia». La captura llega a la pestaña «Comprobación manual» y se **empareja sola** con el resultado pendiente cuya URL coincide. El icono de la extensión muestra cuántas capturas esperan revisión.
- **✎ Registrar**: valoración del investigador (existe / no existe / no concluyente) con nota y URL. Se conserva el resultado automático previo y se puede deshacer. Cada valoración queda en la trazabilidad (método MANUAL o CAPTURA).
- **Búsquedas manuales con estado**: al abrir un enlace queda registrado; después se marca «sin resultados» o se añade el hallazgo (URL y nota), que entra en la sesión como inteligencia.

### Exportación
- **Paquete completo (ZIP)** con un clic: informe TXT/HTML/JSON, CSV de entidades, relaciones, trazabilidad y comprobaciones manuales, evidencias JSON, `capturas/` (JPEG + HTML + CSV), fotos de perfil opcionales y **MANIFIESTO.csv con el SHA-256 de cada fichero**. La pantalla muestra el SHA-256 del ZIP.
- **Informe** con secciones nuevas: E. Comprobaciones del investigador (valoraciones y búsquedas manuales realizadas), F. Capturas aportadas (con imagen en el HTML) y G. Plataformas consultadas (resultado de cada fuente). Los pendientes llevan su enlace para comprobar a mano. Los motivos de vínculo repetidos se agrupan.
- CSV de entidades con columnas nuevas al final: categoría, origen del dato, valoración y nota del investigador, resultado automático previo, ID de captura, avatar e ID numérico. Nuevos CSV de comprobaciones manuales y de capturas.

### Permisos
- `host_permissions` pasa de `https://*/*` a `<all_urls>`: Chrome lo exige para capturar la imagen de una pestaña elegida desde la consola. El aviso de instalación es el mismo («leer y cambiar todos tus datos en todos los sitios web»). La captura desde el menú contextual solo usa la pestaña sobre la que se pulsa.

### Pruebas 0.9.0
50 pruebas de regresión (15 nuevas): MD5, Gravatar heredado, OpenPGP (huella y fecha frente a valores calculados aparte), Microsoft/Adobe/Chess.com/LastPass/Mail.ru, filtraciones sin contraseñas y desactivadas por defecto, RDAP y TXT, Wikimedia/Revolut/Discord/Mixcloud/Wayback, oEmbed de TikTok, Snapchat, valoración manual con deshacer, emparejamiento y lectura de capturas, búsquedas manuales en exportaciones y normalización de URL.
Prueba de extremo a extremo en Chrome for Testing 158 con la extensión cargada y **respuestas simuladas** de las plataformas: búsqueda de usuario y de correo, vista tabla, captura desde el selector de pestañas con propuesta automática, captura por la función del menú contextual, búsquedas manuales, valoración manual y paquete ZIP (18 ficheros; manifiesto y hash del TXT verificados). Sin errores de JavaScript. **No se ha validado en vivo** contra las plataformas: el entorno de desarrollo no tiene salida a ellas. Las fuentes nuevas se basan en endpoints documentados por sus servicios o por proyectos OSINT de referencia (WhatsMyName, holehe) y quedan indeterminadas ante cualquier respuesta inesperada. Prueba con una cuenta de investigación antes del uso operativo.

## Novedades 0.8.1 · Instagram
- Corrige falsos «No encontrado»: la API `web_profile_info` responde 404 o `user: null` a peticiones anónimas o limitadas aunque la cuenta exista. Esa negativa ya no se acepta sola.
- Si la API no confirma, se comprueba la página `instagram.com/{usuario}/` (lo mismo que teclearla en el navegador): nombre y alias del título Open Graph, foto, ID numérico y recuentos en texto. El hallazgo indica en «Método» que procede de la página.
- «No encontrado» solo con dos negativas (API 404/usuario vacío y página 404 o «página no disponible»). Cualquier otra combinación queda indeterminada con el botón «Verificar en pestaña», que lee el perfil renderizado con el navegador.
- 3 pruebas nuevas (35 en total).

## Novedades 0.8.0
### Google por correo: nombre, foto de perfil, portada y GAIA ID
- Nueva opción **«Google por correo (sesión)»**, desactivada por defecto. Al buscar un correo, el service worker abre `photos.google.com` en una pestaña de fondo y consulta, con la sesión de Google de ese navegador, la People API interna (`people-pa.clients6.google.com/v2/people/lookup`, autenticación SAPISIDHASH), la misma que usan las webs de Google para mostrar un contacto.
- Devuelve: nombre que el titular puso en su cuenta, foto de perfil (a 512 px), portada, GAIA ID, fecha de última edición del perfil si consta, apps donde es localizable y enlace a sus **reseñas públicas de Google Maps** (`/maps/contrib/{GAIA}`), que se añade como pivote.
- Solo se piden los contenedores PROFILE y DOMAIN_PROFILE: el nombre procede del perfil del titular, no de los contactos de la cuenta de investigación. Las fotos por defecto (monograma) no se usan como avatar.
- **Seguridad operativa**: el titular no recibe aviso. Google sí registra la consulta en la cuenta con sesión iniciada: usar SIEMPRE una cuenta de investigación en un perfil de navegador de trabajo. Si no hay sesión, el resultado queda indeterminado con el motivo.
- Es una API **no documentada**: si Google rota la clave del cliente web, la extensión prueba las claves públicas presentes en la propia página; si aun así falla, el resultado queda indeterminado con el código HTTP. La consulta figura en Trazabilidad con método PESTAÑA y SHA-256 de la respuesta.
- Este cambio revisa una decisión anterior («no se usan cookies personales»): la extensión sigue sin leer cookies con permisos propios; la consulta la hace la página de Google con su propia sesión, solo si el investigador activa la opción.

### Facebook y X por usuario (y por alias del correo)
- **Facebook** (nueva fuente): Open Graph del perfil (nombre, foto), URL canónica con el alias exacto e ID numérico (`fb://profile/…`). Facebook suele exigir sesión: entonces queda indeterminado con el botón «Verificar en pestaña», que lee el perfil con el navegador y contrasta con un alias inexistente. Fiabilidad baja: «contenido no disponible» puede ser inexistente o restringido.
- **X / Twitter (navegador)** (nueva fuente, sin terceros): lee el perfil renderizado en pestaña: nombre, foto a 400×400, portada, ID numérico (extraído de la URL de la portada), bio, ubicación, web, fecha de alta y recuentos en texto. Detecta «Esta cuenta no existe».
- **X por terceros**: si FxTwitter falla, se prueba vxTwitter (también tercero, solo con «Fuentes de terceros»).
- **Correo → X / Facebook**: la comprobación de registro en X por correo ya existía (`e-x`, no notifica). Facebook no ofrece una comprobación por correo que no pase por la recuperación de cuenta; no se incorpora. Con «Explorar alias del correo», los alias derivados se buscan también en Facebook y X. Nuevos pivotes manuales: búsqueda del correo en Facebook (con sesión), posts de X que lo mencionan, Google acotado a X/Facebook y Google Calendar público.

### Pestaña Fotos
- Galería de **fotos de perfil y portadas** de todos los hallazgos, sin duplicados y con «también en…» cuando la misma imagen aparece en varias fuentes. Se muestra la versión de mayor resolución conocida (X 400×400, Google original, Gravatar 1024, GitHub 460).
- **Descargar** cada foto: la petición queda en Trazabilidad (tipo «foto») y el nombre del fichero incluye consulta, fuente y SHA-256.
- **Descargar todas (ZIP + manifiesto)**: ZIP con `fotos/`, `manifiesto.csv` (fuente, perfil, URL, bytes, MIME, SHA-256, hora UTC) y `LEEME.txt` con el hash del manifiesto; la pantalla muestra el SHA-256 del ZIP.
- Enlaces de **búsqueda inversa** (Google Lens, Yandex, Bing, TinEye): envían la URL de la imagen a ese buscador, solo al pulsarlos. Las fotos de proveedores externos no se cargan hasta pedirlo.
- El informe incluye Portada y SHA-256 del avatar.

### Pruebas 0.8.0
32 pruebas de regresión (8 nuevas: parser de Google, foto por defecto, sesión/rechazo/ausencia, opción desactivada por defecto, Facebook directo y en pestaña, X en pestaña, galería sin duplicados y ZIP con CRC-32 de referencia). La extensión se cargó en Google Chrome (headless): arranque sin errores de script, pestaña Fotos, tabla de fuentes y búsqueda de correo con Google activado (sin red, queda indeterminado y trazado). **No se ha validado en vivo** contra Google, Facebook ni X: el entorno de desarrollo no tiene salida a esas webs. Prueba con una cuenta de investigación antes del uso operativo.

## Novedades 0.7.0 y alcance real
- Firma «Creado por S3GAD3» en el pie, pequeña y discreta.
- Enriquecimiento opcional con la API POST v2 de OSINT Industries. Requiere clave propia con acceso API y créditos: no está incluido ni es gratuito por defecto. Se activa exclusivamente desde su botón; envía el correo al proveedor. Premium desactivado; no hay reintentos automáticos de consultas de pago. La clave se borra del formulario al terminar y no se guarda en sesión, historial o exportaciones.
- La API puede tardar hasta 70 segundos. Detener la espera no garantiza cancelación en el proveedor ni evita un posible cobro.
- Los módulos devueltos aparecen como información externa no verificada por RASTRO; no adquieren confianza alta ni desencadenan pivotes automáticos. La procedencia se conserva en JSON y el fundamento en los informes. Las fotos externas no se descargan automáticamente.
- Importación local de respuestas JSON de OSINT Industries, máximo 5 MB y 500 módulos. El investigador declara el correo al que corresponden. No es un importador universal de Fingerprint/GHunt ni verifica que el fichero pertenezca a ese correo. Se calcula el hash del fichero; no se conserva una copia de sus bytes originales.
- Exploración opcional de hasta tres alias derivados del correo en las fuentes por usuario. Se conservan como hipótesis con confianza baja respecto al correo, aunque el perfil exista.
- Nueva comprobación pública npm: busca hasta 50 resultados indexados y solo acepta el correo exacto en mantenedores. Es información autodeclarada; el buscador puede omitir paquetes. No garantiza exhaustividad.
- Al comenzar una búsqueda normal se restaura el filtro Relevantes para evitar que Indeterminados o No encontrados oculten los positivos.

### Qué sigue sin estar implementado de forma directa
Apple, Adobe, Canva, Plex y ClassDojo por correo no tienen adaptador directo (Google sí desde la 0.8.0; Facebook por correo, solo pivotes manuales). Solo podrán aparecer si el proveedor los devuelve o se importan en su formato. No se añaden módulos ficticios ni se promete la misma cobertura de Fingerprint. VSCO permanece indeterminado: su endpoint respondió 403 al control sintético. Los métodos de recuperación y el acceso a cookies personales no se incorporan.

### Pruebas y referencias adicionales
24 pruebas automatizadas con respuestas simuladas, más sintaxis y recursos. Prueba de red sintética: npm HTTP 200 con esquema esperado; VSCO HTTP 403. No se ejecutó consulta real de pago, ni se validó la instalación visual en Chrome. La consulta de VSCO con el correo real de comparación fue bloqueada por revisión automática; no se llevó a cabo. No se ha validado la cobertura del proveedor con una clave real.
Documentación: https://docs.osint.industries/reference/search-1
Formato de referencia: https://github.com/MISP/misp-modules/blob/main/misp_modules/modules/expansion/osint_industries.py (normalizador implementado en JavaScript para esta extensión).
Investigación de compatibilidad: https://github.com/megadose/holehe y https://github.com/iojw/socialscan. No se incluye código de esos proyectos ni se atribuye a RASTRO su autoría.

## Instalación y actualización
Descomprime el ZIP. En chrome://extensions o edge://extensions activa Modo desarrollador y pulsa Cargar descomprimida. Selecciona RASTRO-HUELLA-v0.9.0, la carpeta que contiene manifest.json.
Para una instalación existente, sustituye los archivos en su carpeta y pulsa Recargar. Empieza una sesión nueva para aplicar los criterios nuevos; los resultados históricos no se vuelven a consultar al recuperarlos.

## Novedades por correo
- GitHub y GitLab: búsqueda paginada y contraste del campo de correo público exacto. Selecciona 5, 10, 20 o 30 candidatos por fuente; por defecto 10. No es el número de cuentas garantizadas. Los resultados indican cuántas fichas se revisaron y si la cobertura es parcial. Las APIs pueden limitar las consultas.
- Cada perfil positivo conserva URL, hora y hash de las respuestas que sostienen la coincidencia, cuando están disponibles. La ficha general adjunta la última respuesta HTTP; las respuestas de soporte se distinguen mediante sus referencias y hashes.
- Distinción visible entre correo público exacto, mención autodeclarada (commits/PGP), indicio de registro, asociación del servicio e infraestructura. Los informes y CSV incluyen el fundamento.
- Microsoft 365: el autodescubrimiento solo se presenta como información del servicio; no prueba existencia de buzón.
- Detectores de registro: HTTP 401/403/429 y errores 5xx no se interpretan como booleanos de existencia. Los positivos siguen sujetos al control negativo cuando corresponde. No son una garantía de titularidad.
- VSCO queda indeterminado hasta validar un adaptador actualizado; se elimina el token fijo anterior. No se anuncia como comprobación operativa.
- Gravatar: bloqueo del avatar no equivale a ausencia. PGP: filtrado por UID con correo exacto y tolerancia a escapes malformados.
- DNS: errores de resolución y Null MX diferenciados. Los datos del dominio se conservan en la ficha y no generan pivotes de persona.
- Alias derivados: filtro de caracteres, límite de variantes y búsqueda manual. Son hipótesis, no asociaciones demostradas. Se conserva el texto original del correo introducido; la comparación de las fuentes no distingue mayúsculas.

## Menciones públicas
En Pivotes manuales se generan enlaces con el correo entre comillas para buscadores, documentos PDF/Word, repositorios y redes sociales. Estos enlaces NO son scraping automático ni fuentes confirmadas. Abre un enlace, revisa el resultado y su página original.
El formulario Documentar una mención pública permite guardar el correo, URL y fragmento exacto. El texto debe contener el correo completo. Se marca explícitamente como aportación del investigador y se calcula el SHA-256 del fragmento; no es el hash de la web ni una captura automática. Se incluye en la sesión, informes y exportaciones. La URL se valida en formato, no se descarga. Evita introducir datos que no figuren en la fuente.

## Cobertura
103 adaptadores por usuario y 27 por correo (incluidos los de filtraciones, que solo se activan con su opción). 27 enlaces manuales por usuario y 25 por correo. El número de adaptadores no equivale a plataformas verificadas en vivo ni a redes diferentes. X por alias usa un tercero opcional. Forocoches requiere verificación en pestaña. Mastodon se limita a mastodon.social.
GitHub commits conserva una muestra de hasta 30 resultados de búsqueda; las fechas se refieren a esa muestra, no a toda la actividad histórica.

## Interpretación
Encontrado significa respuesta aceptada por el adaptador, no identidad acreditada. Indeterminado significa que no hay base suficiente. No encontrado solo se refiere a esa comprobación. El correo de un commit o una clave PGP puede ser autodeclarado; los avatares pueden ser genéricos o copiados. Los perfiles privados y no indexados pueden quedar fuera de la búsqueda.

## Privacidad y trazabilidad
Las consultas directas omiten cookies. La verificación opcional en pestaña usa la sesión normal del navegador. Las plataformas reciben los datos consultados; las búsquedas manuales solo se abren al pulsarlas. No se solicitan códigos ni recuperación de contraseña. No se garantiza cómo registran las plataformas las consultas.
La sesión se conserva localmente; los cuerpos de respuesta se omiten al restaurarla. Los fragmentos manuales quedan en las fichas. Los hashes HTTP de texto corresponden al cuerpo decodificado UTF-8, no a una captura de red. La detención de una pestaña ya en curso puede esperar a que termine su comprobación.

## Validación
50 pruebas de regresión (0.9.0) con respuestas simuladas superadas; sintaxis, referencias e IDs comprobados. Ejecutar con Node.js 20 o posterior: `node --test tests/regression.mjs`.
En la 0.8.0 la extensión se cargó en Google Chrome headless sin errores de script. No se ha validado en vivo cada servicio. Debe probarse la extensión instalada antes de uso operativo.

## Referencias técnicas
- https://docs.github.com/en/rest/search/search
- https://docs.github.com/en/rest/users/users
- https://docs.gitlab.com/api/users/
- https://developers.google.com/speed/public-dns/docs/doh/json
