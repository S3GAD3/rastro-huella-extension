# RASTRO · HUELLA

**Investigación de huella digital por nombre de usuario y correo electrónico**

Extensión para Chrome y Edge · Manifest V3 · Versión **0.11.1** · Licencia MIT  
Creada por [S3GAD3](https://github.com/S3GAD3) · [Kit RASTRO](https://s3gad3.github.io/Osint-s3gad3/)

RASTRO HUELLA reúne en una sesión las cuentas, menciones y enlaces que aparecen al consultar un alias o un correo. Permite comparar perfiles, registrar comprobaciones manuales y exportar un informe que identifica la consulta de origen de cada hallazgo.

[Instalación](#instalación) · [Primeros pasos](#primeros-pasos) · [Instagram](#instagram) · [Interpretación](#interpretación-de-resultados) · [Exportación](#exportación) · [Privacidad](#privacidad-y-permisos)

![Resultados en tarjetas con enlaces recíprocos entre GitHub e Instagram y una coincidencia de alias en Mastodon](docs/img/01-tarjetas.png)

*Sesión ficticia de formación. Las tres capturas muestran la interfaz de la versión 0.11.0 con respuestas simuladas. Los nombres, enlaces, identificadores y cifras del ejemplo no describen cuentas investigadas.*

## Novedades de la versión 0.11.0

- **Tres alcances de búsqueda.** Elige todas las fuentes activas, la categoría de redes sociales o únicamente Instagram.
- **Instagram.** Un 404 aislado de la API o una respuesta sin usuario ya no bastan para declarar el perfil ausente. La extensión puede revisar la página renderizada en segundo plano.
- **Catálogo ampliado.** 131 adaptadores por alias y 34 por correo. Se añaden tres instancias de Mastodon, `mastodon.world`, `mas.to` y `fosstodon.org`. Cada una mantiene su propio conjunto de cuentas.
- **Resultados más fáciles de revisar.** El filtro **Localizados** agrupa todas las cuentas encontradas. La tabla y las tarjetas comparten filtros por consulta y texto.
- **Exportación.** El CSV filtrado recoge la selección actual. El paquete completo incorpora un resumen CSV de todas las comprobaciones. El HTML identifica la consulta de origen de cada ficha.
- **Rendimiento.** El motor indexa nombres y enlaces para reducir comparaciones repetidas y agrupa las actualizaciones de pantalla.

El catálogo incluye adaptadores que requieren opciones adicionales, sesión o claves. La barra de búsqueda indica cuántas fuentes están habilitadas. El formato del identificador y la disponibilidad de cada servicio también afectan a la cobertura.

## Instalación

Se necesita un navegador de escritorio compatible con Manifest V3. El manifiesto declara Chrome 116 como versión mínima. La extensión se distribuye con el código listo para cargar.

1. Descarga `RASTRO-HUELLA-v0.11.1.zip` desde **[Releases](https://github.com/S3GAD3/rastro-huella-extension/releases)** del repositorio y descomprímelo.
2. Abre `chrome://extensions` en Chrome o `edge://extensions` en Edge.
3. Activa **Modo de desarrollador** y pulsa **Cargar descomprimida**.
4. Selecciona la carpeta que contiene `manifest.json`.
5. Fija el icono de RASTRO HUELLA en la barra del navegador y ábrelo.

**Si ya utilizas una versión anterior**, exporta primero el trabajo pendiente. Sustituye el contenido de la carpeta de instalación por los archivos nuevos y pulsa **Recargar** en la página de extensiones. Inicia una sesión nueva para repetir las comprobaciones con el motor actualizado.

**Para desinstalar**, pulsa **Quitar** en la tarjeta de la extensión en `chrome://extensions` o `edge://extensions`. Se borran también los datos que guarda en el navegador, así que exporta antes lo que necesites conservar.

## Primeros pasos

1. Utiliza un perfil de navegador dedicado. Revisa **Fuentes** y **Opciones avanzadas** antes de introducir datos reales.
2. Elige el alcance y escribe un alias, una URL de perfil compatible o un correo. Puedes pegar varios identificadores separados por espacios, comas, punto y coma o saltos de línea.
3. Introduce una referencia de expediente, si procede, y pulsa **Buscar**. El botón **Detener** permite interrumpir el lote.
4. Abre **Localizados** para examinar los perfiles. En **Requieren acción** encontrarás las comprobaciones pendientes.
5. Registra las verificaciones relevantes y genera el informe antes de cerrar la sesión.

| Alcance | Entrada | Cuándo utilizarlo |
|---|---|---|
| **Fuentes activas** | Alias, URL de perfil o correo | Consulta general o lote mixto. Permite encadenar nuevas búsquedas según los ajustes. |
| **Redes sociales** | Alias o URL de perfil | Consultar las fuentes activas de esa categoría sin encadenar nuevas búsquedas automáticas. |
| **Solo Instagram** | Alias o URL de perfil | Revisar uno o varios perfiles de Instagram sin consultar los demás adaptadores. |

### Instagram

Selecciona **Solo Instagram** y pega, por ejemplo, `@faro_demo26` o `instagram.com/faro_demo26/`. Las URL de publicaciones, historias y reels quedan fuera de esta búsqueda.

La extensión compara el alias consultado con el devuelto por la API. Si faltan datos, puede comprobar la ruta del perfil, el título, el encabezado renderizado o la presencia conjunta del alias y un ID en el HTML. En Instagram se utiliza esta comprobación específica en lugar de consultar un alias aleatorio de control.

**Usar sesión para alias de Instagram** está activado de forma predeterminada. Permite utilizar la sesión del navegador y abrir una pestaña de fondo para verificar el perfil. Si lo desmarcas, la consulta del alias se realiza sin esa sesión ni esa pestaña automática. La opción de comprobaciones por correo dentro de las plataformas es independiente.

Al detectar un límite HTTP 429, la extensión deja el resultado pendiente y pausa las consultas automáticas de alias de Instagram durante al menos un minuto en esa consola. Los cambios de la plataforma, los bloqueos y la sesión disponible pueden impedir la comprobación.

### Correo electrónico

Selecciona **Fuentes activas**. Antes de buscar, revisa qué servicios recibirán el correo y si están habilitadas las consultas dentro de las plataformas.

- **Buscar alias confirmados del correo** permite continuar con hasta tres alias devueltos por las fuentes.
- **Explorar alias del correo** genera hipótesis a partir de la parte anterior a la arroba. Un perfil con ese nombre puede pertenecer a otra persona.
- **Menciones del correo en buscadores** busca el correo literal y puede guardar fragmentos que lo contienen.
- Las integraciones opcionales con servicios como HIBP y Hunter requieren claves propias. La búsqueda básica funciona sin esas claves.

## Interpretación de resultados

![Vista de tabla con cinco cuentas localizadas y dos comprobaciones pendientes por límite temporal e inicio de sesión](docs/img/02-tabla.png)

En el ejemplo hay diez comprobaciones. **Relevantes** muestra siete filas, cinco perfiles y dos comprobaciones pendientes. Para ver también las tres búsquedas sin resultado, selecciona **Todos**.

| Filtro | Qué significa | Qué conviene comprobar |
|---|---|---|
| **Con vínculo** | Existen señales adicionales al alias. | Revisa la explicación del vínculo y los enlaces originales. |
| **Solo alias** | Se ha localizado una cuenta con ese nombre. | Busca un identificador independiente que permita relacionarla con el objetivo. |
| **Inteligencia** | Hay información complementaria, como datos de dominio, menciones o referencias históricas. | Contrasta el origen y la fecha. |
| **Requieren acción** | La respuesta fue ambigua o hubo un bloqueo, un error o una exigencia de sesión. | Abre la fuente, verifica lo observado y registra la valoración. |
| **No encontrados** | La comprobación no localizó el perfil en esa fuente. | Ten en cuenta el momento de la consulta y las limitaciones de cobertura. |
| **No aplica** | El formato es incompatible o el motor descartó la fuente. | Consulta el motivo antes de interpretar el resultado. |

> **Una coincidencia de alias no acredita identidad.** En la demostración, GitHub e Instagram se enlazan mutuamente. Esto aporta un indicio de relación entre los perfiles. La atribución a una persona requiere comprobaciones independientes.

### Revisar y documentar

- **Identificadores** reúne alias, correos y enlaces que permiten continuar la investigación.
- **Correlación** ayuda a revisar coincidencias entre los resultados. Un nombre común o una imagen reutilizada pueden inducir a error.
- **Comprobación manual** permite registrar una valoración, añadir una nota y asociar capturas a los resultados. La captura puede contener el área visible y el HTML de la página.
- **Trazabilidad** permite revisar los intentos registrados, las horas, los estados de respuesta y los hashes disponibles.

## Exportación

![Parte superior del informe HTML con resumen, fundamentos de los vínculos, coincidencias de alias y comprobaciones pendientes](docs/img/03-informe.png)

| Necesidad | Opción |
|---|---|
| Compartir únicamente las filas seleccionadas por los filtros | **CSV filtrado** en Resultados |
| Preparar una lectura visual o una copia impresa | **Informe** → **Generar informe** → **Descargar HTML** o **Imprimir / PDF** |
| Analizar las relaciones en otra herramienta | **CSV entidades** y **CSV relaciones** |
| Conservar los datos estructurados y las respuestas disponibles | **Descargar JSON** y **Evidencias (JSON)** |
| Archivar la sesión completa | **Paquete ZIP completo** |

El informe y el ZIP abarcan **toda la sesión**, aunque haya filtros activos. El paquete incluye informes, tablas, trazabilidad y un manifiesto con hashes SHA-256. También incorpora las capturas, imágenes y respuestas disponibles según los datos guardados y las opciones de exportación.

Para conservar los valores originales de campos largos, utiliza el JSON. En el CSV se añade un apóstrofo protector a ciertas cadenas que una hoja de cálculo podría interpretar como fórmulas o números largos.

**Exporta antes de cerrar.** Al recuperar la sesión se reconstruyen los resultados, pero los cuerpos originales de las respuestas no se conservan en esa copia. Un hash permite comprobar la integridad de los datos guardados. Por sí solo no acredita la veracidad del contenido ni la titularidad de una cuenta.

## Privacidad y permisos

La consola funciona en el navegador. Las búsquedas requieren conexión y envían identificadores o valores derivados a los servicios consultados. Las plataformas pueden registrar las peticiones y asociarlas con la sesión utilizada. Algunas comprobaciones de correo emplean formularios de terceros cuyo comportamiento puede cambiar.

| Permiso | Uso en la extensión |
|---|---|
| `storage`, `unlimitedStorage` | Ajustes, historial, sesión y material guardado localmente. |
| `cookies` | Comprobación de sesión y lectura del token CSRF de Instagram cuando se usa esa opción. |
| `contextMenus` | Acciones de búsqueda y captura desde el menú contextual. |
| `scripting` | Lectura de páginas renderizadas y comprobaciones en pestañas. |
| `declarativeNetRequestWithHostAccess` | Ajuste de cabeceras en determinadas peticiones de la extensión. |
| `<all_urls>` | Acceso amplio a sitios para consultas y capturas en distintas plataformas. |

Usa la herramienta únicamente en actuaciones autorizadas. Revisa los permisos, evita mezclar sesiones personales y profesionales y protege el almacenamiento del navegador. Antes de compartir un ZIP, comprueba los datos personales, las capturas y el HTML que contiene. Evita publicar resultados reales, credenciales o claves en el repositorio y en sus incidencias.

## Desarrollo y pruebas

La aplicación utiliza HTML, CSS y JavaScript. Para ejecutar la batería de regresión desde la carpeta que contiene `package.json`, utiliza Node.js 20 o posterior.

```bash
npm test
```

En la versión 0.11.0 se superaron **75 pruebas automatizadas** con datos simulados. También se revisaron las vistas, los filtros y las exportaciones en Chromium con las funciones de extensión simuladas. Quedan pendientes la validación de la extensión instalada en Chrome y Edge, la comprobación con una sesión real de Instagram y la verificación en vivo de cada servicio.

Para comunicar un fallo, incluye la versión de la extensión, el navegador, el sistema operativo, la fuente afectada y los pasos para reproducirlo con datos de prueba.

## Licencia

[MIT](LICENSE) · © 2026 S3GAD3
