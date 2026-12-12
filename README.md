# RASTRO · HUELLA 0.10.2

**Huella digital por nombre de usuario y correo electrónico · Kit RASTRO**
Creado por **S3GAD3** · Licencia [MIT](#licencia)

Extensión de navegador (Manifest V3, Chrome y Edge) para investigar en fuentes abiertas la huella pública asociada a un nombre de usuario o a un correo electrónico. Trabaja desde el equipo del investigador, sin servidores intermedios. Documenta cada petición con hora y SHA-256, y genera un informe con hash listo para incorporar a un expediente.

> **Encontrado indica una huella pública, no una identidad acreditada.** Una coincidencia de alias es un indicio. La herramienta separa lo que confirma una plataforma, lo que la vincula con el objetivo y lo que requiere comprobación del investigador.

---

## Índice

1. [Qué hace](#qué-hace)
2. [Novedades de la 0.10.2, 0.10.1 y 0.10.0](#novedades-de-la-0102)
3. [Instalación y actualización](#instalación-y-actualización)
4. [Uso rápido](#uso-rápido)
5. [Cómo leer los resultados](#cómo-leer-los-resultados)
6. [Comprobación manual y capturas](#comprobación-manual-y-capturas)
7. [Informe y exportación](#informe-y-exportación)
8. [Fuentes](#fuentes)
9. [Opciones](#opciones)
10. [Privacidad, permisos y trazabilidad](#privacidad-permisos-y-trazabilidad)
11. [Limitaciones](#limitaciones)
12. [Desarrollo y pruebas](#desarrollo-y-pruebas)
13. [Historial de versiones](#historial-de-versiones)
14. [Licencia](#licencia)

---

## Qué hace

- **Busca un usuario en 128 adaptadores y un correo en 34**, con APIs públicas, páginas de perfil y comprobaciones de registro que no avisan al titular.
- **Contrasta cada positivo** con un identificador de control inexistente para descartar plataformas que responden «existe» a todo.
- **Calcula el vínculo** de cada cuenta con el objetivo: enlaces recíprocos, correo exacto publicado, nombre completo coincidente o avatar similar. Las coincidencias de alias sin otro elemento quedan como **solo alias**.
- **Extrae identificadores** (usuarios, correos, enlaces) para seguir buscando, a mano o con el pivoteo automático.
- **Integra la comprobación manual**: verificación en pestaña, capturas con imagen, HTML y hash, y valoraciones del investigador, todo incorporado a la sesión.
- **Exporta** un informe TXT/HTML/JSON con hash, CSV y un paquete ZIP con un manifiesto de hashes.

---

## Novedades de la 0.10.2

**Instagram vuelve a aparecer (corrección).** En la 0.10.1, Instagram podía quedar oculto en «Sin resultado» aunque la cuenta existiera. Pasaba cuando el navegador tenía la sesión de Instagram abierta pero Chrome no adjuntaba sus cookies a las peticiones de la extensión: Instagram respondía como a un anónimo y la extensión lo tomaba por «no encontrado».
- Un «usuario vacío» en una consulta directa ya no es nunca «no encontrado».
- Con sesión de Instagram, la consulta se repite **automáticamente desde una pestaña de fondo de instagram.com**, como si la hiciera la propia web. Solo esa respuesta, con sesión, o un 404 de la API cuentan como «no encontrado».
- El ID numérico solo se acepta si aparece emparejado con el usuario consultado. Un ID suelto podía ser el de la cuenta con la que navegas y se descarta.
- Instagram ya no se descarta nunca por el control de contraste. Además, los descartes de fuentes dejan de guardarse entre sesiones: una fuente descartada antes vuelve a consultarse.

## Novedades de la 0.10.1

**Instagram con la sesión del navegador (corrección).** En la 0.10.0, Instagram se consultaba sin cookies salvo con «Consultas dentro de la plataforma». Sin sesión, Instagram responde «usuario vacío» incluso para cuentas que existen, y la página del perfil es el muro de acceso, así que Instagram quedaba sin resultado aunque hubiera una sesión abierta en el navegador.
- Nueva opción **«Instagram con la sesión del navegador»**, activada por defecto. Hace lo mismo que RASTRO Social-ID: las consultas a Instagram llevan las cookies de la sesión abierta en el navegador y el token CSRF (leído con el permiso `cookies`, que se añade).
- Secuencia: `web_profile_info` (www → i.instagram.com) → ID numérico en el HTML del perfil → `users/{id}/info`, que solo se acepta si devuelve el mismo usuario.
- Una respuesta vacía **sin sesión** ya no cuenta como «no encontrado»: queda en «Requiere acción» con el motivo («no hay sesión de Instagram iniciada en este navegador»).
- Las peticiones con sesión aparecen en la trazabilidad como `GET · sesión del navegador`.

## Novedades de la 0.10.0

### Instagram con ID y foto, como RASTRO Social-ID
- Misma secuencia que RASTRO Social-ID: `web_profile_info` (www e i.instagram.com) → **ID numérico extraído del HTML** del perfil → `users/{id}/info` con sesión.
- Sin opciones, la consulta es directa y sin cookies; si la página no trae el título con «(@usuario)», se acepta igualmente por el par ID-usuario del HTML.
- Con **«Consultas dentro de la plataforma»**, la consulta se ejecuta desde una pestaña de fondo de instagram.com con las cookies del navegador: ficha completa (ID, FBID, foto HD, contadores exactos, enlaces, contacto profesional).
- **Foto guardada al encontrarla**: la extensión pide la imagen a la CDN con `Referer: instagram.com` y sin `Origin`, como Social-ID, y guarda una copia local con su SHA-256. Las tarjetas, la pestaña Fotos, el informe HTML y el ZIP (`fotos_perfil/`) usan esa copia, que no caduca. Igual para TikTok y Facebook.
- El **ID numérico** se muestra destacado en cada tarjeta, con botón de copiar, y figura en el informe.

### Correo: más resultados en las plataformas de uso habitual
- **Registro dentro de la plataforma** (con la opción activada): Instagram (formulario de alta, con su token CSRF), Snapchat, Amazon.es (primer paso del acceso, sin contraseña), y X y Pinterest repetidos desde su web cuando la consulta directa falla. Además, Imgur por consulta directa.
- **Menciones en buscadores**: búsqueda literal del correo en Google (o en Bing si Google pide verificación) en una pestaña del navegador. Solo se guardan las páginas cuyo fragmento contiene el correo exacto, con su enlace y fragmento.
- **Alias confirmados → búsqueda de usuario**: tras un correo, se buscan como usuario (máximo 3) los alias que confirman las fuentes (Gravatar, GitHub, Duolingo…), nunca los inventados.
- **Claves de API opcionales**: Have I Been Pwned (filtraciones verificadas y pegados) y Hunter.io (páginas donde aparece el correo). Se guardan solo en el navegador; no entran en la sesión, los informes, las exportaciones ni la trazabilidad.
- El módulo de Google no cambia.

### 25 fuentes nuevas con uso en España (128 por usuario)
- **Foros y compraventa**: Rankia, Burbuja.info, HTCMania, eBay España y Vinted (dentro de la plataforma).
- **Redes y profesional**: LinkedIn y OnlyFans (verificación en pestaña), Threads, Tinder (perfil web) y Quora.
- **Deporte y viajes**: Strava, Garmin Connect y Tripadvisor.
- **Contenido adulto y streaming**: Stripchat, Pornhub, XVideos, xHamster y BIGO Live.
- **Otras**: Picsart, VSCO por usuario, AniList, MyAnimeList, Academia.edu, Xbox (xboxgamertag) y PlayStation (psnprofiles).
- **Wayback Machine** incluye ahora **Fotolog** y **Taringa** (redes cerradas).

### Herramientas
- **Lector de URL** en Identificadores: «Leer página» abre en pestaña cualquier enlace descubierto (Wallapop, Wikiloc, iVoox…), lee nombre, foto y descripción y lo añade a la consulta con el SHA-256 del HTML.
- **Autocomprobación de fuentes** en Fuentes: con un correo y un usuario de control, marca qué fuentes responden y cuáles están bloqueadas o rotas, sin tocar la sesión.

## Novedades de la 0.9.0

### Fuentes nuevas con resultado directo
**Por correo**
- **Gravatar ampliado**: además de la API v3 (hash SHA-256), lee el perfil antiguo por hash MD5, que muestra nombre, ubicación y las **cuentas verificadas con su alias**. Esos alias pasan a Identificadores.
- **keys.openpgp.org**: solo publica identidades cuyo correo ha confirmado su titular. Devuelve huella, ID y fecha de creación de la clave.
- **Microsoft** (cuenta personal o Entra ID), **Adobe**, **Chess.com**, **LastPass** y **Mail.ru**: comprobaciones previas al inicio de sesión o de disponibilidad en el alta, sin avisos ni códigos.
- **Registro del dominio (RDAP)**: fecha de alta, registrador y estado. Avisa de dominios con menos de 180 días. Se omite con correo gratuito o de operador.
- **DNS del dominio**: además de MX, en dominios propios lee TXT, SPF y DMARC, y reconoce más de 30 servicios contratados por sus registros de verificación.

**Filtraciones e infostealers** (opción propia, desactivada por defecto)
- **Hudson Rock** (por correo y por usuario): equipos infectados por infostealer, familia de malware, fecha, nombre del equipo e IP enmascarada.
- **XposedOrNot** y **LeakCheck**: filtraciones públicas en las que figura el correo, con año y tipo de datos expuestos.
- **Nunca se recogen contraseñas.** Estos resultados se muestran como inteligencia, no como cuentas.

**Por usuario**
- Wikipedia/Wikimedia (cuenta global), **Revolut** (revolut.me), **PayPal.me**, **Discord** (alias ocupado), Fansly, Mixcloud, Dailymotion, Medium, Spotify, Codeforces, Codewars, TryHackMe, HackerOne, Bugcrowd, Bitbucket, Gitea.com y FACEIT.
- Mastodon en **masto.es**, mastodon.online, mstdn.social e infosec.exchange, además de Gab y Truth Social.
- **Wayback Machine**: primera captura archivada de los perfiles de X/Twitter, Instagram, TikTok y Facebook con ese alias. Útil con cuentas borradas o renombradas.
- Mejoras: TikTok recurre a oEmbed si la página no devuelve datos; Tellonym usa su API; Snapchat lee nombre, biografía, suscriptores y Snapcode.

### Resultados más claros
- Recuadros de resumen que sirven de filtro: Relevantes, Con vínculo, Solo alias, Inteligencia, Requieren acción, No encontrados, No aplica y Todos.
- Cada consulta se divide en **Cuentas localizadas**, **Inteligencia y datos técnicos**, **Requieren comprobación manual** y **Sin resultado** (compacto y plegado).
- Vista **tabla** alternativa, con el mismo filtro.
- Etiquetas de origen del dato: automático, pestaña, manual, captura, tercero o proveedor externo.

### Comprobación manual integrada
- Botones **Abrir**, **Verificar en pestaña**, **Capturar** y **Registrar** en cada resultado pendiente.
- **Capturas** con imagen visible, HTML renderizado y SHA-256, emparejadas solas con el resultado pendiente y con una propuesta de resultado.
- **Menú contextual** en cualquier web para añadir la página o la selección a la investigación.
- **Búsquedas manuales con estado**: abierta, sin resultados o con hallazgo.

### Exportación
- **Paquete completo (ZIP)** con informe, CSV, evidencias, capturas, fotos opcionales y `MANIFIESTO.csv` con el SHA-256 de cada fichero.
- Informe con secciones nuevas: comprobaciones del investigador, capturas aportadas y plataformas consultadas.
- CSV de entidades con columnas nuevas (al final, para no romper hojas de cálculo existentes) y CSV nuevos de comprobaciones manuales y de capturas.

---

## Instalación y actualización

1. Descomprime `RASTRO-HUELLA-v0.10.2.zip`.
2. Abre `chrome://extensions` (o `edge://extensions`) y activa el **Modo desarrollador**.
3. Pulsa **Cargar descomprimida** y selecciona la carpeta `RASTRO-HUELLA-v0.10.2`, la que contiene `manifest.json`.
4. Pulsa el icono de la extensión para abrir la consola.

**Para actualizar desde una versión anterior:** sustituye los archivos de la carpeta, pulsa **Recargar** en la página de extensiones y empieza una **sesión nueva**. Al recuperar una sesión antigua no se repiten sus consultas.

Al actualizar, Chrome puede pedir de nuevo los permisos, porque el acceso a sitios pasa a `<all_urls>` (ver [Permisos](#privacidad-permisos-y-trazabilidad)).

---

## Uso rápido

1. Escribe el **número de expediente** y uno o varios identificadores (usuarios o correos, uno por línea para un lote).
2. Pulsa **Buscar**. Los resultados aparecen según responden las fuentes.
3. Revisa **Con vínculo** y **Solo alias** en Resultados.
4. Atiende **Requieren acción**: primero «Verificar en pestaña» y, si persiste, abre y captura.
5. Sigue los identificadores descubiertos en **Identificadores**.
6. En **Informe**, rellena agente/TIP y observaciones, genera el informe y descarga el **Paquete completo (ZIP)**.

Desde cualquier web: selecciona un texto y usa clic derecho → **«RASTRO HUELLA: buscar «…»»** para lanzar una búsqueda.

---

## Cómo leer los resultados

| Estado | Significado |
|---|---|
| **ENCONTRADO** | La plataforma (o tu comprobación) confirma una cuenta con ese identificador. |
| **INFO / INTELIGENCIA** | Dato que no es una cuenta: filtración, infostealer, perfil archivado, dominio, aportación manual. |
| **REQUIERE ACCIÓN** | Bloqueo, sesión obligatoria o respuesta ambigua: necesita tu comprobación. |
| **NO ENCONTRADO** | La comprobación no encontró la cuenta. Solo vale para esa comprobación. |
| **NO APLICA** | El identificador no cumple el formato de la plataforma, o la fuente se descartó por fallar el control. |

**Vínculo con el objetivo** (solo en encontrados):

- **Alto**: enlaces recíprocos entre perfiles, correo exacto publicado o un identificador técnico compartido.
- **Medio**: enlace en un solo sentido, nombre completo coincidente (puede ser homónimo) o avatar similar (puede ser genérico o copiado).
- **Solo alias**: existe una cuenta con ese nombre, pero nada la relaciona todavía con el objetivo.

Cada tarjeta muestra su **fundamento** (tipo de evidencia y alcance), el **control** con identificador inexistente y el **SHA-256** de la respuesta que la sostiene.

---

## Comprobación manual y capturas

La pestaña **Comprobación manual** reúne todo lo que necesita intervención:

- **Pendientes de comprobación**: cada plataforma sin resolver, con su motivo, qué hacer y los botones de acción.
- **Capturas de página**: imagen visible (JPEG), HTML renderizado, selección y SHA-256 de cada pieza.
- **Búsquedas manuales**: enlaces que solo se abren al pulsarlos, con su estado registrado.
- **Mención pública de correo**: guarda URL y fragmento literal con su SHA-256.

### Flujo recomendado
1. **⟳ Verificar en pestaña** (automático): abre el perfil en una pestaña de fondo con la sesión normal del navegador, lo lee y la cierra.
2. Si sigue sin resolverse, **↗ Abrir**, revisa el perfil (con la cuenta de investigación si hace falta) y pulsa **📷 Capturar**. La extensión muestra un instante la pestaña, la captura, la lee con el intérprete de esa plataforma y **propone el resultado**. Tú lo confirmas o lo corriges.
3. En cualquier web, clic derecho → **«RASTRO HUELLA: añadir esta página a la investigación»** o **«añadir la selección como evidencia»**. La captura se empareja con el resultado pendiente cuya URL coincide. El icono de la extensión muestra cuántas capturas esperan revisión.
4. Si no hay nada que capturar, **✎ Registrar** guarda tu valoración (existe / no existe / no concluyente) con nota y URL.

Cada aportación queda marcada como **manual** o **captura**, conserva el resultado automático previo, se puede deshacer y figura en la trazabilidad (método `MANUAL` o `CAPTURA`), en el informe y en las exportaciones.

---

## Informe y exportación

| Exportación | Contenido |
|---|---|
| **Paquete completo (ZIP)** | Todo lo siguiente, más capturas, fotos opcionales y `MANIFIESTO.csv` con el SHA-256 de cada fichero. La pantalla muestra el SHA-256 del ZIP. |
| Informe **TXT** | Texto con su SHA-256 en la última línea. |
| Informe **HTML** | Versión imprimible, con imágenes de las capturas (opcional). |
| **JSON** | Informe y sesión completa estructurados. |
| **CSV de entidades** | Una fila por resultado relevante, con fundamento, origen del dato y valoración manual. |
| **CSV de relaciones** | Vínculos entre cuentas e identificadores. |
| **CSV de trazabilidad** | Todas las peticiones: hora, URL, estado, bytes y SHA-256. |
| **CSV de comprobaciones manuales** | Valoraciones del investigador y búsquedas manuales realizadas. |
| **Evidencias (JSON)** | Respuestas originales de los positivos de la sesión. |
| **Fotos (ZIP)** | Fotos de perfil y portadas con su manifiesto de hashes. |

**Secciones del informe:** A. Cuentas con vínculo · B. Solo alias · C. Datos de interés · D. Pendientes (con enlace para comprobar) · E. Comprobaciones del investigador · F. Capturas aportadas · G. Plataformas consultadas · Anexo técnico opcional.

Los CSV usan separador `;` y UTF-8 con BOM para abrirse directamente en Excel.

---

## Fuentes

**128 adaptadores por usuario y 34 por correo**, más 27 enlaces de búsqueda manual por usuario y 25 por correo. La lista completa, con método, endpoint y fiabilidad, está en la pestaña **Fuentes**, donde se pueden activar y desactivar una a una.

**Fiabilidad de cada fuente**
- **Alta**: API con respuesta explícita.
- **Media**: página o endpoint web.
- **Baja**: plataforma con anti-bot frecuente.

**Categorías principales:** redes sociales, mensajería, vídeo y música, desarrollo, ciberseguridad, juegos, foros (incluidos Forocoches, Mediavida y Menéame), pagos y creadores (Revolut, PayPal.me, Ko-fi, Patreon…), contenido adulto, wikis, archivo, filtraciones e infraestructura del correo.

**Fuentes que requieren activación**
- **Consultas dentro de la plataforma**: Instagram completo, Vinted y el registro del correo en Instagram, Snapchat, Amazon.es, X y Pinterest.
- **Menciones del correo en buscadores**: Google y Bing en pestaña.
- **Claves de API**: Have I Been Pwned y Hunter.io (pestaña Enriquecimiento).
- **Fuentes de terceros**: FxTwitter/vxTwitter para X/Twitter, xboxgamertag y psnprofiles.
- **Filtraciones e infostealers**: Hudson Rock, XposedOrNot y LeakCheck.
- **Google por correo**: usa la sesión de Google del navegador.
- **Enriquecimiento** (pestaña propia): OSINT Industries con clave del usuario o importación de su JSON.

---

## Opciones

| Opción | Efecto |
|---|---|
| Cargar avatares | Muestra las fotos de perfil (las solicita el navegador). |
| Fuentes de terceros | Activa FxTwitter/vxTwitter, xboxgamertag y psnprofiles. |
| **Instagram con la sesión del navegador** | Activada por defecto. Las consultas a Instagram llevan las cookies de la sesión de Instagram abierta en el navegador, como RASTRO Social-ID. Si Instagram no responde con datos, la consulta se repite en una pestaña de fondo de instagram.com. Sin sesión, Instagram oculta cuentas que existen. Usa una cuenta de investigación. |
| **Consultas dentro de la plataforma** | Ejecuta Instagram, Vinted y las comprobaciones de registro del correo desde una pestaña de fondo de cada web, con las cookies del navegador. Usa un perfil de navegador con cuentas de investigación. |
| Menciones del correo en buscadores | Búsqueda literal del correo en Google/Bing en pestaña. |
| Buscar alias confirmados del correo | Activada por defecto. Busca como usuario hasta 3 alias confirmados por las fuentes. |
| Filtraciones e infostealers | Activa Hudson Rock, XposedOrNot y LeakCheck. |
| Google por correo | Consulta de cuenta Google con la sesión del navegador. |
| Explorar alias del correo | Busca hasta 3 alias derivados de la parte local del correo (hipótesis). |
| Pivoteo automático | Lanza solo búsquedas de los identificadores descubiertos (con límite). |
| Verificar bloqueados en pestaña | Verifica automáticamente en pestaña los resultados bloqueados. |
| Candidatos por correo | Fichas revisadas en GitHub/GitLab (5, 10, 20 o 30). |
| Paralelo / Timeout | Consultas simultáneas y tiempo máximo por petición. |

---

## Privacidad, permisos y trazabilidad

- **Sin servidores propios.** Las consultas salen del navegador del investigador y la sesión se guarda solo en su equipo.
- **Las consultas directas omiten cookies.** La verificación en pestaña, las capturas, las búsquedas en buscadores y las «Consultas dentro de la plataforma» usan la sesión normal del navegador: trabaja con un perfil de navegador dedicado y cuentas de investigación. Las consultas dentro de la plataforma solo se permiten en una lista cerrada de sitios y hacia sus propios dominios.
- **Claves de API**: solo en el almacenamiento local de la extensión; nunca en la sesión, los informes, las exportaciones ni la trazabilidad (Hunter y HIBP las reciben en cabecera, no en la URL).
- **Cada plataforma recibe el identificador consultado.** Los servicios de terceros solo se consultan con su opción activada. Los enlaces manuales solo se abren al pulsarlos.
- **No se solicitan códigos ni recuperaciones de contraseña**, y no se descargan credenciales filtradas.
- **Permisos**
  - `<all_urls>`: consultar las fuentes y capturar la imagen de una pestaña elegida desde la consola (Chrome lo exige para `captureVisibleTab`). El aviso al instalar es el mismo que con `https://*/*`.
  - `scripting`: leer la página en la verificación en pestaña y en las capturas.
  - `cookies`: leer el token CSRF y comprobar si hay sesión de Instagram (solo instagram.com), como RASTRO Social-ID.
  - `contextMenus`: menú de búsqueda y captura.
  - `storage` y `unlimitedStorage`: sesión, historial y capturas locales.
  - `declarativeNetRequestWithHostAccess`: retirar la cabecera `Origin` de la extensión en las consultas, la cookie de consentimiento en YouTube y el `Referer` de la plataforma para las CDN de fotos de Instagram/Facebook y TikTok (solo en peticiones de la propia extensión).
- **Trazabilidad**: cada petición queda registrada con hora UTC, URL, estado, bytes y SHA-256 del cuerpo (texto decodificado en UTF-8). No es una captura de red forense.
- **Capturas**: el SHA-256 del HTML corresponde al documento renderizado en ese momento; la imagen recoge solo el área visible.

---

## Limitaciones

- **No se ha validado en vivo cada servicio.** Las plataformas cambian sin aviso. Ante cualquier respuesta inesperada, la fuente queda en «Requiere acción», nunca como falso negativo. Prueba la extensión con una cuenta de investigación antes del uso operativo.
- Las comprobaciones de registro (Microsoft, Adobe, LastPass…) son **indicios de registro**, no prueba de titularidad.
- Los datos de filtraciones e infostealers proceden de **terceros** y no los verifica la herramienta.
- Perfiles privados, no indexados o protegidos por anti-bot pueden quedar fuera de la búsqueda automática.
- Correos de commits y claves PGP pueden ser autodeclarados; los avatares pueden ser genéricos o copiados.
- Al restaurar una sesión no se conservan los cuerpos de respuesta; las imágenes y el HTML de las capturas sí, en el almacenamiento local de la extensión.

---

## Desarrollo y pruebas

```
RASTRO-HUELLA-v0.10.2/
├── manifest.json        Manifest V3
├── background.js        Service worker: reglas de red, pestañas, capturas, menú contextual
├── app.html / app.css   Consola de investigación
├── js/
│   ├── engine.js        Sesión, ejecución, control, vínculo y pivotes
│   ├── sources.js       Adaptadores por usuario y correo
│   ├── sources-extra.js Fuentes añadidas en la 0.9.0
│   ├── sources-es.js    Fuentes de España y de correo añadidas en la 0.10.0
│   ├── sitetab.js       Consultas dentro de la web de la plataforma
│   ├── images.js        Copia local de las fotos de perfil
│   ├── email.js         Envoltorio estricto de fuentes de correo
│   ├── social.js        Facebook, X e Instagram
│   ├── google.js        Consulta de cuenta Google
│   ├── manual.js        Valoraciones manuales, capturas y búsquedas manuales
│   ├── report.js        Informe TXT/HTML/JSON y CSV
│   ├── enrichment.js    Proveedor externo opcional
│   ├── http.js          Peticiones con traza y SHA-256
│   ├── zip.js           Generador ZIP sin dependencias
│   ├── util.js          Utilidades (SHA-256, MD5, normalización…)
│   └── ui.js            Interfaz
└── tests/regression.mjs Pruebas de regresión
```

Requiere **Node.js 20 o posterior** para las pruebas. No hay dependencias que instalar.

```
node --test tests/regression.mjs
```

**Validación de la 0.10.0**
- 64 pruebas de regresión superadas (0.10.2), con respuestas simuladas.
- 0.10.2: reproducido con un Instagram simulado que solo entrega datos a peticiones hechas desde su propia web con sesión. La 0.10.1 daba «no encontrado»; la 0.10.2 lo encuentra con ID y foto.
- 0.10.1: reproducido el fallo con un Instagram simulado que solo entrega datos a peticiones con cookie de sesión y token CSRF (como el real con anónimos). La 0.10.0 lo dejaba sin resultado; la 0.10.1 lo encuentra con ID y foto.
- Prueba completa en Chrome for Testing 158 con la extensión cargada y un servidor HTTPS local que simula las plataformas, también para las pestañas que abre la extensión. Resultados:
  - Instagram con ID y foto: la CDN simulada solo entrega la imagen con el `Referer` de instagram.com, y la recibió.
  - Registro del correo en Instagram (con token CSRF), Snapchat, Amazon.es y X.
  - Menciones en buscadores, HIBP con clave, Vinted, Rankia, encadenado correo → usuario y lector de Wallapop.
  - Autocomprobación y paquete ZIP: manifiesto verificado y la clave de API no aparece en él. Sin errores de JavaScript.
- **No se ha validado contra las plataformas reales**: el entorno de desarrollo no tiene salida a ellas. Usa la autocomprobación con cuentas de trabajo antes del uso operativo.

---

## Historial de versiones

**0.10.2**
- Instagram: nunca «no encontrado» por un usuario vacío; con sesión se consulta desde instagram.com; ID solo emparejado; sin descartes persistentes.

**0.10.1**
- Instagram con la sesión del navegador (como RASTRO Social-ID); sin sesión, nunca «no encontrado» por respuestas vacías.

**0.10.0**
- Instagram con la secuencia de RASTRO Social-ID, ID destacado y foto guardada localmente.
- Consultas dentro de la plataforma; registro del correo en Instagram, Snapchat, Amazon.es, X, Pinterest e Imgur.
- Menciones en buscadores, alias confirmados del correo, claves de HIBP y Hunter.
- 25 fuentes con uso en España; Fotolog y Taringa en Wayback.
- Lector de URL y autocomprobación de fuentes.

**0.9.0**
- 25 fuentes nuevas por usuario y 10 por correo.
- Opción de filtraciones e infostealers.
- Vista de resultados por grupos, recuadros de resumen y vista tabla.
- Comprobación manual integrada con capturas y menú contextual.
- Paquete ZIP con manifiesto de hashes.
- Informe y CSV ampliados.

**0.8.1**
- Instagram: lectura mejorada de la página de perfil y verificación en pestaña.

**0.8.0**
- Fuentes por correo reforzadas: GitHub y GitLab paginados, fundamento visible, detectores de registro estrictos, DNS y Null MX, menciones públicas documentadas y enriquecimiento externo opcional.

---

## Licencia

MIT License

Copyright (c) 2026 S3GAD3

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

*RASTRO · HUELLA — Kit RASTRO · Creado por S3GAD3*
