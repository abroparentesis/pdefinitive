# 002 — Tareas

**Cómo se trabaja:**
- Tests primero: cada tarea empieza por el test que la demuestra, y ese test falla antes de implementarla.
- Cada tarea cierra con `pnpm test:rapido` al 100 %.
- Los pasos largos (Playwright, `tauri build`, comprobaciones y medidas de escritorio) se lanzan sueltos y con plazo (`tools/with-timeout.mjs`).
- Cuatro tramos. Cada uno cierra con su recorrido de extremo a extremo y su REPORTE, y Claude Code para ahí. `pnpm test` completo y `pnpm test:memoria` los lanza el mantenedor (AGENTS.md).

**Abreviaturas:**
- **E2E-web:** Playwright sobre el build web: Chromium y Firefox en local; los tres, con WebKit, en la CI de Linux.
- **E2E-escritorio:** comprobaciones por CDP sobre la app de Windows (`tools/desktop-checks.mjs`).
- **Gancho:** el gancho de pruebas (`?harness`).

## Decisiones

### Atajos
La tabla de la 001 sigue siendo la fuente única (`src/ui/shortcuts.ts`). H2 añade estas acciones, iguales en el escritorio y en la web:

| Acción | Atajo | Dónde actúa |
|---|---|---|
| Guardar | Ctrl+S | Toda la app |
| Guardar como… | Ctrl+Shift+S | Toda la app |
| Deshacer | Ctrl+Z | Toda la app, salvo en un campo de texto, donde manda el del campo |
| Rehacer | Ctrl+Y o Ctrl+Shift+Z | Igual que Deshacer |
| **Resaltar** | **H** | Con texto seleccionado en el área de lectura |
| **Subrayar** | **U** | Igual |
| **Tachar** | **X** | Igual |
| **Nota** | **N** | Con texto seleccionado: crea el resaltado y abre su nota. Con una anotación seleccionada: abre su nota |
| **Color 1 a 5** (amarillo, verde, azul, rosa, rojo) | **1 a 5** | Con texto seleccionado: el color de la siguiente marca. Con un resaltado, subrayado o tachado seleccionado: su color |
| **Borrar anotación** | **Supr** | Con una anotación seleccionada |
| **Añadir nota** | **Shift+N** | Área de lectura con el foco |

- **Una tecla, como R, T e I (001):** H, U, X, N, Shift+N, 1 a 5 y Supr actúan solo con el foco en el área de lectura; N, 1 a 5 y Supr, también en la vista Anotaciones. Nunca en un campo de texto ni en un diálogo (WCAG 2.1.4). Sin modificador no chocan con ningún atajo de navegador ni de sistema.
  - Se buscó que valieran en los dos idiomas: H (*highlight*), U (*underline*, s**u**brayar), X (tachar con una cruz) y N (nota, *note*). R y T, que darían Resaltar y Tachar, son de girar y del tema.
  - Una acción por tecla: N es «Nota» en las dos pastillas, y cada número, un color en las dos. Así el test de choques no cambia de regla.
- **Teclas locales**, fuera de la tabla, como el Esc de los diálogos de la 001:
  - Esc: deselecciona la anotación, cancela «Añadir nota» y, en el editor de nota, descarta lo escrito;
  - Ctrl+Intro: en el editor de nota, cierra y aplica;
  - Intro: con «Añadir nota» activo, coloca la nota en el centro de la zona visible de la página actual (el camino sin ratón del clic); en la vista Anotaciones, va a la entrada y la selecciona;
  - flechas arriba y abajo: se mueven por la vista Anotaciones.
- **Reservados:** Ctrl+S, Ctrl+Z, Ctrl+Y y Ctrl+Shift+Z salen de la lista de reservados para funcionalidades futuras, porque ya se usan. Ctrl+P sigue reservado (F-15).
- **Ctrl+Shift+S** es también la captura de pantalla de Firefox y la captura web de Edge. La app lo toma a propósito para Guardar como…, como Ctrl+F para buscar (maqueta aprobada). El test de atajos lo ejerce en Firefox. En Edge, la web, a mano, una vez (T-28): si Edge no lo cede, se dice en el reporte, y Guardar como… sigue en el menú.
- **Guardar con el editor de nota abierto** aplica antes lo escrito, como salir del editor.
- **Nombres de tecla en español**, como en la maqueta: Shift pasa a «Mayús» y Enter a «Intro» (catálogo `key.*`), y Supr es «Supr» (en inglés, «Del»). Cambia también cómo se muestran los atajos de la 001 (Ctrl+Mayús+Tab).
- **macOS** (sin un Mac no se ejerce): ⌘ ocupa el lugar de Ctrl, como en la 001. ⌘Y es el historial de Safari; se revisa con Mac, antes de H5.

**Test de choques** (`src/ui/shortcuts.test.ts`), además de lo de la 001:
- toda acción de H2 tiene atajo en las dos plataformas, y ninguno está reservado ni lo comparte otra acción;
- la lista de reservados ya no lleva Ctrl+S, Ctrl+Z, Ctrl+Y ni Ctrl+Shift+Z, y sigue llevando Ctrl+P;
- H, U, X, N, Shift+N, 1 a 5 y Supr no llevan Ctrl ni Alt y no actúan en el ámbito de toda la app;
- Deshacer y Rehacer no actúan en un campo de texto.

### Colores (P2)
Los cinco de la spec, en `src/ui/theme/tokens.ts` (`MARK_COLORS`), de donde los leen la pastilla, el motor y los tests.

| Color | Hex | `/C` (R/255, G/255, B/255) | `/C` escrito (≈) | pdf.js lee | Luminancia |
|---|---|---|---|---|---|
| Amarillo | #FFD400 | 255/255, 212/255, 0/255 | 1 0,8314 0 | 255, 212, 0 | 0,683 |
| Verde | #8EDE6B | 142/255, 222/255, 107/255 | 0,5569 0,8706 0,4196 | 142, 222, 107 | 0,591 |
| Azul | #5CACFF | 92/255, 172/255, 255/255 | 0,3608 0,6745 1 | 92, 172, 255 | 0,390 |
| Rosa | #FF8FCA | 255/255, 143/255, 202/255 | 1 0,5608 0,7922 | 255, 143, 202 | 0,452 |
| Rojo | #E5484D | 229/255, 72/255, 77/255 | 0,8980 0,2824 0,3020 | 229, 72, 77 | 0,218 |

- **`/C` exacto:** lo escribe PDFium (`FPDFAnnot_SetColor`) como R/255, G/255 y B/255. CA3 lo lee con pdf.js y pide exactamente esos tres bytes, sin tolerancia.
- **Resaltado:** `/CA` 1 y, en su `/AP`, un `ExtGState` con `/BM /Multiply` (lo que genera PDFium para un `Highlight`; si no, `EPDFAnnot_GenerateAppearanceWithBlend`). Sobre blanco se ve el color tal cual y el texto conserva el suyo. Sin opacidad menor que 1: aclararía los colores y les quitaría la diferencia de luminancia.
- **Subrayado y tachado:** `/CA` 1, con la línea que genera PDFium en su `/AP`.
- **Nota suelta:** siempre amarilla (#FFD400); su color no se edita (F-10).
- **Ajustes:** `markColor` (`yellow`, `green`, `blue`, `pink` o `red`) entra en los ajustes v1 (ADR-004). Sin el campo, o con un valor desconocido, amarillo. La versión sigue en 1: es un campo nuevo con valor por defecto y no cambia los demás.
- **Páginas invertidas:** el Worker invierte la página entera, anotaciones incluidas (001, «Invertir páginas»): un resaltado amarillo se ve azul oscuro, como todo lo que pinta el motor. La pastilla y la vista Anotaciones siguen mostrando el color real. Los resaltados de la búsqueda, que son del DOM, no se invierten.
- **Test de contraste** (vitest, junto a `tokens.test.ts`, con la razón de luminancia de `contrast.ts`):
  - páginas normales: cada pareja de los cinco colores, y cada uno frente a #FFE896 y #FFAE3D, da una razón de al menos 1,12;
  - páginas invertidas: cada color invertido (255 − c por canal, como el Worker) frente a los demás invertidos y frente a los dos de la búsqueda, que no se invierten, da al menos 1,12; y frente a la página invertida (negro), al menos 2:1, para que se vea.
  - Con estos colores, la razón más baja es 1,13: verde frente a #FFAE3D (unos 4 puntos de L\*) y, con las páginas invertidas, azul frente a rosa. Frente al negro, la más baja es 2,35 (verde invertido).

### Anotaciones en el motor
- **Tipos editables:** `Highlight`, `Underline`, `StrikeOut` y `Text`, con el `Popup` enlazado (que no se lista aparte). Los demás se pintan (como hoy), pero el motor los da como no editables, y la interfaz no los selecciona ni los lista. Tampoco una anotación con la marca `Hidden` o `NoView` en el fichero.
- **Identidad**, para la vista, el historial y D-02:
  - su `/NM`, si es único en su página;
  - si no, su número de objeto (`EPDFAnnot_GetObjectNumber`). Es el mismo en el documento de la vista y en el de guardado, que abren los mismos bytes, y el guardado incremental lo conserva;
  - las que crea la app llevan un `/NM` propio (`pdefinitive-` y un UUID de `crypto.randomUUID`);
  - una sin `/NM` único ni número de objeto (un diccionario directo en `/Annots`, raro) se ve, pero no se edita.
- **El documento de la vista no borra nunca:** borrar oculta (marca `Hidden`) la anotación y su `Popup`, y deshacer la vuelve a mostrar. Así los números de objeto no cambian, y deshacer un borrado no necesita volver a crear nada. Ese documento no se guarda nunca (D-02).
- **Cuadriláteros:** cada `TextRun` lleva el índice de su primer carácter en PDFium. La selección se traduce a un rango de caracteres por página, y el motor saca un cuadrilátero por tramo de línea con `FPDFText_CountRects` y `FPDFText_GetRect`, como la búsqueda. Se guardan en el cambio, para rehacer y para D-02.
- **Nota de un resaltado:** el texto, en `/Contents`; un `Popup` enlazado en los dos sentidos (`/Popup` y `/Parent`, con `EPDFAnnot_SetLinkedAnnot`), cerrado y a la derecha de la anotación, dentro de la página. Borrar la nota vacía `/Contents` y quita el `Popup`.
- **Nota suelta:** `Text` de 20 × 20 pt (unos 26 px a 100 %) con su esquina superior izquierda en el punto, `/Name /Comment`, `/C` amarillo y su `Popup`. Si la `/AP` que genera PDFium no es un bocadillo, el motor escribe la suya (`FPDFAnnot_SetAP`).
- **Comunes:** `/M` al crear y en cada edición; marca `Print`, como en H0; sin `/T` (autor): la app no sabe ni guarda quién es el usuario (constitución §1). Cambiar el color o el texto genera de nuevo la `/AP`.
- **Operaciones nuevas** (el contrato de ADR-002 ya prevé leer, crear, editar y borrar anotaciones):
  - `annotations({ id, page })`: las anotaciones de una página del documento de la vista, con identidad, tipo, color, cajas en la página mostrada (para seleccionar y dibujar el contorno), `/Contents` y si es editable;
  - `createAnnotation({ id, page, ... })`: una marca (tipo, rango de caracteres o cuadriláteros, color, `/NM`, `/Contents` opcional) o una nota suelta (punto, `/NM`, `/Contents`). Devuelve la identidad y los cuadriláteros;
  - `updateAnnotation({ id, page, key, color?, contents? })`;
  - `setAnnotationHidden({ id, page, key, hidden })`;
  - `annotationList({ id, from, to })`: las entradas de la vista Anotaciones de las páginas `[from, to)`, leídas del fichero tal como está guardado (ver «Vista Anotaciones»);
  - `saveChanges({ id, changes })` y `markSaved({ id, data })` (ver «Lista de cambios»). Sustituyen al `save` de H0.

### Vista Anotaciones
- Se lee como la búsqueda: tramos de 25 páginas, desde la primera, en un documento aparte sobre los bytes del fichero tal como está guardado, cerrado al acabar cada tramo (001, «Búsqueda sin acentos», punto 8). Así no se cargan las 1.000 páginas en el documento de la vista.
- El motor da de cada anotación su identidad, tipo, color, página, posición (para ordenar), el texto marcado (`FPDFText_GetBoundedText` sobre sus cuadriláteros) y el comienzo de su nota, recortados a 200 caracteres.
- La interfaz pone encima los cambios de la sesión, que ya conoce: quita lo borrado, cambia lo editado y añade lo creado, con el texto que tenía la selección. Así la lista refleja lo que se ve sin leer el documento de la vista.
- Virtualizada como las miniaturas: nunca más de 30 entradas en el DOM.
- Un clic o Intro en una entrada lleva su página a la vista, deja la anotación a la vista y la selecciona. El foco se queda en la lista; N, 1 a 5 y Supr actúan desde ahí.

### Lista de cambios, deshacer y D-02
- **Historial por pestaña:** una pila de hechos y otra de deshechos. Cada cambio sabe aplicarse y deshacerse en el documento de la vista:

  | Cambio | Aplicar | Deshacer |
  |---|---|---|
  | Crear | crear con su `/NM` | ocultar |
  | Color | color nuevo | color anterior |
  | Texto de nota | texto nuevo (y `Popup` si hace falta) | texto anterior |
  | Borrar | ocultar | mostrar |

- «Nota» desde la pastilla de selección y el texto que se aplica al cerrar ese editor son un solo paso: deshacer quita el resaltado con su nota.
- Un cambio nuevo vacía la pila de deshechos.
- Deshacer o rehacer lleva a la vista la página del cambio si no se ve.
- **Cambios netos** (para guardar y para la caída del Worker): los hechos, compactados. Crear y luego editar es crear con lo último; crear y borrar no es nada; varias ediciones son la última; borrar lo que traía el fichero es borrar.
- **Cambios sin guardar** = hay cambios netos. Si se deshace todo lo hecho desde el último guardado, el indicador desaparece y cerrar no pregunta.
- **Guardar (D-02):** `saveChanges` abre los bytes del fichero tal como está guardado (con la contraseña, si la tiene), aplica los cambios netos de verdad (crear, editar y borrar, con su `Popup`), guarda incremental (`FPDF_INCREMENTAL`), comprueba el resultado y cierra ese documento.
  - Anexo (`src/engine/annex.ts`): PDFium escribe en él todo objeto que ha leído, aunque no cambie. Se rehace con solo lo que tocaron los cambios: las anotaciones nuevas o editadas, sus apariencias, sus `Popup`, y la página (o la lista con objeto propio) cuyo `/Annots` cambia. Empieza en una línea nueva, y la página conserva sus demás valores tal como estaban. Excepciones: el diccionario de cifrado, si iba dentro del trailer, pasa a ser un objeto del anexo; y si la tabla de referencias del fichero está dañada, va todo lo que escriba PDFium, o no se guarda (`not_a_pdf`) si además tiene objetos comprimidos.
  - Quién escribe el anexo: los dos. PDFium hace su guardado incremental en memoria, y `annex.ts` lo toma como fuente: elige objetos, los copia y escribe él la tabla y el trailer. No crea ningún objeto por su cuenta. De lo copiado solo cambia los reales (los deja sin el redondeo a float) y la página, que sale de sus bytes originales con otro `/Annots`.
  - Tabla de referencias: del mismo tipo que la del original. Clásica (`xref` y `trailer`) o en un flujo sin comprimir (`/Type /XRef`, `/W [1 4 2]`, con `/Index` y su propia entrada). Solo lleva los objetos del anexo. `/Prev` es el sitio de la última tabla del original, así que cada guardado enlaza con el anterior. `/Root`, `/Info`, `/ID` y `/Encrypt` se copian del trailer de PDFium.
  - Cifrado (CA14): `annex.ts` no cifra. PDFium cifra al guardar las cadenas y los flujos nuevos, con el algoritmo y la clave que ya tiene el fichero: la clave sale de la contraseña con la que se abrió y del `/Encrypt` original, que no cambia. `annex.ts` copia esos bytes ya cifrados y conserva el número de cada objeto, del que en AES-128 depende su clave.
    - AES-128 (V4/R4, `contrasena.pdf`): AES-128-CBC, con la clave de cada objeto (MD5 de la clave del fichero, el número y la generación del objeto, y «sAlT») y 16 bytes de IV delante. Comprobado descifrando la nota del anexo con `node:crypto`, sin PDFium.
    - AES-256 (V5/R6): AES-256-CBC con la clave del fichero.
    - RC4 de 40 bits (V1/R2) y de 128 bits (V2/R3), en PDF antiguos: RC4 con la clave de cada objeto (MD5 de la clave del fichero, el número y la generación), sin IV.
    - Probado con los 8 fixtures cifrados (los cuatro, cada uno con contraseña de usuario y solo con la de propietario, que abre sin pedirla pero va cifrado): subrayado con la nota «Año ñandú, prueba», guardado, cerrado y reabierto. El original queda intacto byte a byte, el `/Encrypt` (con su `/P`) es el mismo, la nota no va en claro, y la leen la app al reabrir y un documento de PDFium nuevo. Lo ejercen `annex.test.ts`, `guardar.spec.ts` (Chromium, Firefox y, en la CI, WebKit) y `desktop-save-checks.mjs` (`cifrados`). En la CI, qpdf los descifra: `--check` sin errores ni avisos, la nota tal cual y el mismo cifrado (trabajos `rapida` y `qpdf` de `ci.yml`).
  - Objeto que no está entre los permitidos:
    - si ya existía, no se escribe y vale el del original;
    - si es nuevo y lo escrito apunta a él, o si PDFium no escribió uno que hace falta, da `operation`: no hay bytes, la app avisa y el fichero queda como estaba.
  - Comprobación: el resultado abre, con su tabla de referencias válida si la del original lo era, y con las anotaciones de las páginas tocadas; y, si el original estaba cifrado, sigue cifrado (`EPDF_IsEncrypted`), sin contraseña da `password` si antes la pedía, y con ella abre. Si no, da `encryption`, no devuelve bytes y la app no escribe nada (CA14).
  - Solo cuando la plataforma confirma la escritura: `markSaved` pasa al motor los bytes nuevos (para la búsqueda, la vista Anotaciones y el siguiente guardado), se vacía el historial y se quita el indicador. Si la escritura falla, no cambia nada de eso.
- **Caída del Worker con cambios (CA17):** la reapertura lee el fichero como en H1 y comprueba tamaño y fecha con los del último guardado o apertura. Si coinciden, aplica al documento nuevo los hechos del historial, en orden, y el historial sigue valiendo. Si no, abre lo que hay y avisa de que los cambios sin guardar no se han podido aplicar porque el fichero cambió fuera.

### Guardar
- **Marca del fichero:** tamaño y fecha de modificación, tomados al abrir y tras cada guardado. Guardar los compara antes de escribir; si no coinciden, da `changed` y no escribe (CA12, CA13).
- **Web con File System Access (Chromium):**
  - abrir con `showOpenFilePicker`, y soltar con `DataTransferItem.getAsFileSystemHandle()`; el handle va en la pestaña, solo en memoria (P3);
  - Guardar: `queryPermission` y, si hace falta, `requestPermission` en modo `readwrite` (Ctrl+S y el menú son activación del usuario); la marca con `getFile()`; `createWritable()`, `write()` y `close()`. Si algo falla, `abort()`: el fichero queda como estaba, sale el aviso y se ofrece descargar una copia;
  - Guardar como: `showSaveFilePicker` con el nombre del documento, y el mismo camino.
- **Web sin File System Access (Firefox, Safari):** Guardar y Guardar como descargan una copia con el nombre del documento y lo avisan. La copia cuenta como guardado: `markSaved` con esos bytes y sin indicador, y el siguiente Guardar descarga otra copia con un anexo más.
- **Escritorio:**
  - Guardar: la comprobación de D-04 (el motor abre los bytes y calcula su SHA-256) y `write_atomic` sobre la ruta abierta, que D-01 ya permite, con la marca esperada.
  - Temporal: `.<nombre>.pdefinitive-<aleatorio>.tmp` junto al destino; se vuelca a disco, se relee, se compara el hash y se renombra sobre el destino.
  - Códigos de error nuevos: `locked` (otro proceso lo tiene abierto sin compartir), `read_only`, `disk_full` y `changed`. Con cualquier error, el temporal se borra.
  - Temporales que quedan de un cierre a mitad: se borran los que siguen ese patrón en la carpeta antes de cada guardado y, al arrancar, en las carpetas de los recientes. Nunca otro fichero.
  - Gancho de pausa: con `PDEFINITIVE_SAVE_PAUSE=after-temp` o `after-rename`, Rust se detiene en ese paso para que la comprobación mate la app. Como `PDEFINITIVE_DATA_DIR`, entra en D-03 (fuera del binario publicado, antes de H5).
  - Guardar como: `save_dialog`, como en H1, y la pestaña pasa a la ruta nueva, que Rust registra en recientes.
- **Cerrar con cambios:** el diálogo de la maqueta para la ×, Ctrl+W (web: Alt+W) y el clic central. En el escritorio, al cerrar la ventana (`onCloseRequested`), un diálogo por cada pestaña con cambios, uno tras otro; Cancelar en cualquiera deja la app abierta, y si no, se guardan las posiciones (F-07) y se cierra. En la web, `beforeunload` solo mientras alguna pestaña tenga cambios.

### Gancho de pruebas
Se amplía con:
- `annotations()`: las de la pestaña activa, como las ve la interfaz (identidad, tipo, color, página, nota, texto);
- `history()`: cuántos cambios hay para deshacer y para rehacer; y `dirty()`;
- en Chromium, `useOpfs(nombre)`: pone los bytes de la pestaña activa en un fichero del OPFS y lo hace su handle; `saveAsTarget(nombre)`: el siguiente Guardar como escribe en un handle del OPFS con ese nombre; y `opfsBytes(nombre)`;
- `failNextWrite('permission' | 'quota')`: el siguiente `createWritable` o `write` falla así;
- `breakEncryption()`: el siguiente guardado quita el cifrado antes de comprobar, para ejercer el fallo de CA14;
- `pageAnnotations(página)`: las anotaciones de una página tal como las usa el clic para seleccionar. Las pruebas esperan a que estén antes de hacer clic, en vez de reintentarlo;
- la traza de montajes:
  - `mounts()` da, en orden, los montajes del visor, de cada página y de su capa de texto, y los repintados a resolución completa con su revisión;
  - `textLayers()` da cada montaje de una capa de texto con su motivo;
  - `traceNote(etiqueta)` deja una marca en la traza;
  - `pageRevision(página)` da la revisión de una página de la pestaña activa.

  Con ella se sabe si la capa de texto de una página que se ve se rehace sin que el usuario desplace, haga zum, gire o cambie de pestaña, y cuándo una página queda en reposo tras marcar o guardar;
- en el escritorio, `PDEFINITIVE_SAVE_PAUSE` (ver «Guardar»).

D-03 sigue en pie: nada de esto puede llegar al binario que se publique (antes de H5).

### Fixtures nuevos
Los genera `tools/generate-fixtures.mjs`, de forma determinista y con un `/ID` fijo, como los de la 001.
- **`fixtures/anotado.pdf`** (T-01), con pdf-lib: dos páginas de texto en Helvetica con líneas conocidas y anotaciones «de otro lector», cada una con su `/AP`, un `/T` («Otro lector») y un `/M` fijos:
  - un `Highlight` (#FFFF00), un `Underline` y un `StrikeOut`, cada uno sobre una línea conocida, y una nota `Text` con su `Popup` y su `/Contents`;
  - una sin `/NM`, para ejercer la identidad por número de objeto;
  - además, un `FreeText` y un enlace, que se ven pero no se seleccionan ni se listan.
- **`fixtures/firmado.pdf`**, con `fixtures/firma-prueba.crt.pem` (T-16), como dice la spec. La clave privada no se versiona:
  - `generate-fixtures.mjs` la genera en memoria, RSA 2.048, con `node-forge` y un generador de aleatorios con semilla fija (`forge.random.createInstance` con su `seedFileSync`), y nunca la escribe en disco;
  - si con esa semilla la clave no saliera igual en cada generación, se genera una vez, se firma, y se descarta: se versionan solo el certificado y `firmado.pdf`, y el generador deja de regenerar ese fichero y solo comprueba que el certificado y la firma verifican;
  - termina en «%%EOF» con su salto de línea, dentro del `ByteRange`, como los firmadores habituales;
  - el verificador comprueba además que cada `%%EOF` ocupa su línea, que el `ByteRange` acaba justo al final de su revisión y que los anexos solo llevan objetos permitidos (D-02);
  - el certificado, con fechas de validez y número de serie fijos. La firma RSA PKCS#1 v1.5 es determinista, así que con la clave y la fecha fijas el PDF sale igual cada vez.
- **Copia anotada del PDF de 1.000 páginas** (no es un fixture: sale de `corpus/`): `tools/annotated-copy.mjs`, con pdf-lib, escribe en un temporal una copia con un resaltado con nota en cada página. La usan CA7 (E2E-web) y CA16 (`measure-desktop.mjs`). Sin `corpus/`, se saltan.
- `contrasena.pdf` (CA14), `texto.pdf` (CA1, CA2 y CA20) y `varias-paginas.pdf` ya existen.
- **Cifrados de CA14** (tramo 3, constitución §3): `cifrado-rc4-40.pdf`, `cifrado-rc4-128.pdf` y `cifrado-aes-256.pdf`, con la contraseña de usuario de `contrasena.pdf` (AES-128), y `cifrado-<esquema>-propietario.pdf` de los cuatro, solo con la de propietario. Los escribe `generate-fixtures.mjs` con `node:crypto` (RC4 sale de MD5 y de su propio bucle; AES-256 R6, con el hash 2.B de ISO 32000-2), con sales y clave deterministas, sin dependencias nuevas. Llevan la línea `PROTECTED_LINE` en claro solo tras descifrar; pdf.js los abre con cada contraseña.

### Dependencias previstas (no se instalan hasta su tarea)

| Dependencia | Para qué | Versión | Licencia (ADR-005) | Tarea |
|---|---|---|---|---|
| `node-forge` (npm, solo desarrollo) | Firmar el fixture y verificar firmas | 1.4.x (hoy 1.4.4, sin dependencias) | `BSD-3-Clause OR GPL-2.0`: se toma BSD-3-Clause, admitida (el `OR`, según ADR-006) | T-16 |

- `tools/licenses.mjs` solo lista las dependencias de producción: `node-forge` no entra. Se comprueba a mano al instalarla y va en el reporte. No se distribuye.
- Sin tipos aparte (`@types/node-forge`): los scripts que la usan son `.mjs`.
- Sin dependencias de producción nuevas, ni npm ni crates: File System Access y OPFS son del navegador; en Rust bastan `std::fs` y los códigos de error del sistema (`raw_os_error`).

### Reparto en Playwright
- Cada criterio, al menos una vez en Chromium, Firefox y WebKit (en la CI). Guardar: Chromium por OPFS; Firefox y WebKit, por descarga.
- Lo del PDF de 1.000 páginas (CA7 y CA10), solo en local, donde está `corpus/`: CA7 en Chromium y Firefox; CA10 en Chromium y en el escritorio.
- La suite tiene que seguir por debajo de 10 min (CA21). Cada cierre de tramo anota cuánto suman sus tests; si la suite se acerca al límite, se recorta antes de seguir (constitución §7).

### Cambios posteriores a la aprobación
Del 2026-12-11, antes del tramo 1, decididos por el arquitecto con el mantenedor (también en la spec, «Cambios posteriores a la aprobación»):
- Sin `/T` en lo que crea la app, tampoco en su `Popup` (F-10); CA4 y CA5 lo comprueban con pdf.js (T-11, T-12, T-13).
- Firefox y Safari: la copia descargada cuenta como guardado y el aviso dice que el original no cambia (F-11; T-19, T-20).
- T-16: la clave privada de prueba no se versiona (ver «Fixtures nuevos»).
- T-26: la medida de CA16 la lanza Claude Code al cerrar el tramo 4, con la GPU integrada.

Del 2026-12-11, al cerrar el tramo 1:
- CA8: lo creado y borrado sin guardar entre medias no llega nunca al fichero guardado, ni oculto; lo comprueban T-17 (motor) y T-20 (interfaz), con pdf.js y buscando el texto de la nota en los bytes.

## Tramo 1 — Marcar, vista Anotaciones y deshacer (F-09, vista Anotaciones, P1)

**T-01 · Fixtures del tramo 1.** Criterios: CA6, CA7.
- Qué: `anotado.pdf` y `tools/annotated-copy.mjs`.
- Test primero (vitest):
  - el generador es determinista;
  - PDFium da en `anotado.pdf` cuatro anotaciones editables, una de ellas sin `/NM`, y el `FreeText` y el enlace como no editables;
  - pdf.js lee las cuatro con su `/AP`;
  - `annotated-copy.mjs`, sobre `varias-paginas.pdf`, deja un resaltado con nota en cada página.

**T-02 · Atajos de H2.** Criterios: CA19 (base).
- Qué: las acciones nuevas en `shortcuts.ts`, sus ámbitos (texto seleccionado, anotación seleccionada, fuera de un campo de texto), la lista de reservados y los nombres de tecla (ver «Atajos»).
- Test primero: el test de choques ampliado y las etiquetas en español e inglés («Ctrl+Mayús+S», «Mayús+N», «Supr»).

**T-03 · Colores (P2).** Criterios: CA3 (base).
- Qué: `MARK_COLORS` en los tokens y `markColor` en los ajustes v1.
- Test primero (vitest): el test de contraste (ver «Colores»), y en `appdata.test.ts`, que sin el campo o con un valor desconocido sale amarillo.

**T-04 · Motor: marcas.** Criterios: CA1, CA3, CA6.
- Qué: `annotations`, `createAnnotation` (marcas), `updateAnnotation` (color) y `setAnnotationHidden`; la identidad; el índice de carácter en `TextRun`; la `/AP` del resaltado con «multiplicar».
- Test primero (`core.test.ts`, leyendo con pdf.js lo que guarda el `save` de H0, que sigue hasta T-17):
  - cada tipo, con `QuadPoints` sobre las cajas de la línea conocida de `texto.pdf` (± 1 pt), un cuadrilátero por línea;
  - `/C` con los bytes exactos de cada color, `/CA` 1, `/NM` único, `/M` y `/AP`, y sin `/T`; en el resaltado, `/BM /Multiply`;
  - cambiar el color cambia `/C` y la `/AP`;
  - ocultar quita la anotación del pintado (un píxel vuelve al blanco) y mostrar la devuelve, con la misma identidad;
  - en `anotado.pdf`, la identidad por `/NM` y, en la que no lo tiene, por número de objeto, la misma al abrir dos veces los mismos bytes.

**T-05 · Motor: lista de anotaciones.** Criterios: CA7, CA6.
- Qué: `annotationList` por tramos, en un documento aparte (ver «Vista Anotaciones»).
- Test primero (`core.test.ts`):
  - `anotado.pdf` da las cuatro entradas, en orden de página y de posición, con su texto marcado y su nota;
  - un tramo se puede cancelar;
  - el documento aparte queda cerrado al acabar el tramo.

**T-06 · Pastilla de selección y crear marcas.** Criterios: CA1, CA2, CA3.
- Qué:
  - la pastilla de la maqueta, de momento sin «Nota» (llega en T-12): Resaltar, Subrayar, Tachar | los cinco colores | Copiar, con H, U, X y 1 a 5;
  - el color elegido se guarda en los ajustes;
  - tras cada cambio se vuelven a pintar la página, sus teselas y su miniatura;
  - una selección que cruza dos páginas crea una anotación en cada una.
- Test primero (E2E-web):
  - CA1, con el píxel de muestra y lo guardado leído con pdf.js (por el gancho, con el `save` de H0);
  - CA2: dos páginas, giro de 90°, 300 % y páginas invertidas;
  - CA3: el `/C` de cada color, y el color elegido tras recargar.

**T-07 · Seleccionar una anotación y su pastilla.** Criterios: CA3 (cambiar color), CA4 (Supr), CA6 (en la vista).
- Qué:
  - clic sobre una anotación editable de una página montada: la selecciona, con el contorno de acento (un solo elemento, del tamaño de la anotación, para no sumar capas: 001, «Pintado a zum alto») y su pastilla: colores | Borrar; «Nota» llega en T-12;
  - Esc o un clic fuera la deseleccionan; Supr la borra; 1 a 5 cambian su color;
  - el `FreeText` y el enlace de `anotado.pdf` no se seleccionan (el enlace sigue funcionando).
- Test primero (E2E-web): CA3 (cambiar el color en la página y en lo guardado), Supr, y `anotado.pdf` en la vista.

**T-08 · Vista Anotaciones.** Criterios: CA7, CA6 (la lista).
- Qué: la tercera vista del panel, con las entradas de la maqueta, la lista virtualizada, la entrada seleccionada resaltada, ir a la anotación, el mensaje sin anotaciones y la actualización al crear, editar, borrar, deshacer y rehacer.
- Test primero (E2E-web):
  - CA7 con `texto.pdf` anotado en la sesión y con `anotado.pdf`;
  - con la copia anotada del PDF de 1.000 páginas: ningún hueco entre fotogramas de más de 200 ms y nunca más de 30 entradas en el DOM.

**T-09 · Deshacer y rehacer.** Criterios: CA22 (crear, color y borrar).
- Qué: el historial por pestaña y los cambios netos (ver «Lista de cambios»), Ctrl+Z, Ctrl+Y y Ctrl+Shift+Z, y en el menú Deshacer y Rehacer, desactivados cuando no hay nada que hacer. Añadir nota entra en ese grupo en T-13.
- Test primero:
  - vitest del historial y de la compactación en cambios netos;
  - E2E-web: crear, cambiar de color y borrar, y deshacer y rehacer cada uno, por atajo y por menú, viendo la página y la vista Anotaciones; en el campo de búsqueda, Ctrl+Z es el del campo.

**T-10 · Cierre del tramo 1.** Criterios: CA1, CA2, CA3 y CA7, más CA6, CA19 y CA22 en lo que toca a este tramo.
- Qué:
  - recorrido E2E-web: abrir `texto.pdf` → resaltar, subrayar y tachar, con la pastilla y con los atajos → cambiar un color → vista Anotaciones e ir a una → borrar → deshacer y rehacer → leer lo guardado con pdf.js (por el gancho);
  - el test de red, sobre ese recorrido;
  - REPORTE, y parada.
- Test primero: el recorrido.

## Tramo 2 — Notas (F-10)

**T-11 · Motor: notas.** Criterios: CA4, CA5, CA6.
- Qué: `/Contents` y `Popup` en las marcas; la nota suelta `Text` con su icono; editar el texto y borrar la nota (ver «Anotaciones en el motor»).
- Test primero (`core.test.ts`, con pdf.js):
  - un resaltado con nota tiene su `/Contents` y un `Popup` enlazado en los dos sentidos;
  - borrar la nota deja el resaltado sin `/Contents` ni `Popup`; borrar el resaltado quita también su `Popup`;
  - la nota suelta queda en el punto (± 2 pt), con `/Name /Comment`, `/C` amarillo y una `/AP` que se pinta;
  - cambiar el texto genera de nuevo la `/AP`; ninguna lleva `/T`, tampoco su `Popup`.

**T-12 · Editor de nota.** Criterios: CA4, CA22 (editar una nota).
- Qué:
  - la tarjeta de la maqueta, junto a la anotación;
  - se abre con «Nota» o N desde la pastilla de selección (crea el resaltado y abre su nota, en un solo paso del historial) y desde la de una anotación;
  - se aplica con un clic fuera, Ctrl+Intro o «Listo»; Esc descarta; en el campo, Ctrl+Z es el del campo;
  - «Nota» entra en las dos pastillas.
- Test primero (E2E-web): CA4 (lo escrito en `/Contents`, editarlo, borrar la nota y borrar el resaltado, leído por el gancho); deshacer y rehacer una edición; Ctrl+Z dentro del editor no toca las anotaciones.

**T-13 · Nota suelta.** Criterios: CA5.
- Qué: «Añadir nota» en el menú y con Shift+N; mientras está activo, el cursor en cruz y un aviso para el lector de pantalla; un clic coloca la nota y abre su editor, Intro la coloca en el centro de la zona visible, Esc cancela; el icono se selecciona, con la pastilla Nota | Borrar.
- Test primero (E2E-web): CA5, también por Intro y sin ratón.

**T-14 · Anotaciones de otro lector.** Criterios: CA6 (en la vista).
- Qué: en `anotado.pdf`, las cuatro se seleccionan, se editan y se borran como las propias, y la nota del otro lector se edita en el editor.
- Test primero (E2E-web): las cuatro en la vista Anotaciones; cambiar el color de una y borrar otra se ve en la página y en la lista. Lo guardado, con «las demás no cambian», se cierra en T-17 y T-20.

**T-15 · Cierre del tramo 2.** Criterios: CA4 y CA5, más CA6, CA19 y CA22 en lo que toca a este tramo.
- Qué: recorrido E2E-web: nota de un resaltado, nota suelta (con clic y con Intro), editar una nota, borrar la nota y luego el resaltado, deshacer y rehacer, y `anotado.pdf`; el test de red sobre él; REPORTE, y parada.
- Test primero: el recorrido.

## Tramo 3 — Guardar (F-11, D-02, fallos de la constitución §3, CA14, CA17)

**T-16 · Fixture firmado y verificador.** Criterios: CA11 (base).
- Qué: se instala `node-forge` como dependencia de desarrollo, con su licencia comprobada a mano; `firmado.pdf` y su certificado, sin versionar la clave privada; el verificador `tools/verify-signature.mjs` (ver «Fixtures nuevos»).
- Test primero (vitest):
  - el generador da el mismo `firmado.pdf` cada vez, y en `fixtures/` no hay ninguna clave privada (ningún `PRIVATE KEY`);
  - el verificador da la firma por válida, y por no válida si cambia un byte dentro del `ByteRange`;
  - sigue válida tras añadir una revisión incremental al final.

**T-17 · Motor: guardar desde un documento aparte (D-02).** Criterios: CA10, CA11, CA14, CA6 (lo guardado).
- Qué: `saveChanges` y `markSaved`, con la comprobación del cifrado (ver «Lista de cambios»); se retira el `save` de H0 y su test pasa a este camino.
- Test primero (`core.test.ts`):
  - con el fixture, pintadas todas las páginas y hecha una búsqueda, el anexo de un resaltado ocupa menos de 16 KB;
  - en `firmado.pdf`, con un resaltado y una nota, el verificador da la firma por válida y pdf.js lee las anotaciones;
  - en `contrasena.pdf`, el resultado sin contraseña da `password`, con ella abre y tiene la anotación; con el cifrado quitado a propósito, da `encryption` y no devuelve bytes;
  - en `anotado.pdf`, el color y el borrado quedan en lo guardado, y las demás anotaciones no se reescriben: sus objetos no están en el anexo;
  - CA8: un resaltado con nota y una nota suelta, creados y borrados sin guardar entre medias, no están en lo que devuelve `saveChanges`: pdf.js no encuentra su `/NM` (tampoco oculta) y el texto de sus notas no está en los bytes (cadena literal, UTF-16BE y hexadecimal). Con otra marca que sí se guarda, para que el anexo no esté vacío.

**T-18 · Rust: guardar en la ruta abierta y sus fallos.** Criterios: CA12, CA8 (escritorio).
- Qué: `write_atomic` con la marca esperada, los códigos nuevos, el temporal con su patrón, su limpieza y el gancho de pausa (ver «Guardar»).
- Test primero (`cargo test`): en cada fallo (bloqueado, solo lectura, disco lleno con un escritor que falla a mitad, marca distinta), el destino queda igual y no queda temporal; la limpieza borra solo los temporales del patrón.

**T-19 · `Platform`: guardar y guardar como.** Criterios: CA8, CA9, CA13.
- Qué: `save` y `saveAs` con la marca, en `web.ts` (File System Access y descarga) y en `tauri.ts`; abrir y soltar con handle en Chromium; los añadidos del gancho para OPFS y fallos.
- Test primero:
  - vitest de la web con handles falsos: permiso, marca distinta, `abort()` tras un fallo y el nombre de la descarga;
  - E2E-web: Guardar por OPFS en Chromium y por descarga en Firefox.

**T-20 · Guardar en la interfaz.** Criterios: CA8, CA9, CA10, CA11, CA13, CA15 (indicador), CA22 (tras guardar), CA6 (lo guardado), CA1 y CA4 (por Ctrl+S).
- Qué: Ctrl+S, Ctrl+Shift+S y su grupo del menú; el indicador; los avisos de la maqueta (error, fichero cambiado fuera, copia descargada); tras guardar, `markSaved`, el historial vacío y sin indicador; Guardar como cambia el nombre, el fichero y el reciente de la pestaña.
- Test primero (E2E-web):
  - CA8, por OPFS y por descarga, con un segundo guardado que añade otro anexo y deja intacto el primero;
  - CA8, lo creado y borrado en la sesión: un resaltado con nota, creado y borrado con la interfaz antes de Ctrl+S, no está en el fichero guardado (pdf.js, y el texto de la nota buscado en sus bytes como en T-17);
  - CA9; CA13, con los fallos simulados y el fichero cambiado;
  - CA10 en Chromium: el PDF de 1.000 páginas recorrido entero, una búsqueda y un resaltado dan un anexo de menos de 64 KB; con el fixture, de menos de 16 KB;
  - CA11: `firmado.pdf` con un resaltado y una nota, guardado por OPFS, y el verificador da la firma por válida;
  - el indicador de CA15; tras guardar, Deshacer desactivado;
  - CA1, CA4 y CA6, ya por Ctrl+S.

**T-21 · Cerrar con cambios.** Criterios: CA15.
- Qué: el diálogo de la maqueta al cerrar una pestaña, el cierre de la ventana en el escritorio y `beforeunload` en la web (ver «Guardar»).
- Test primero:
  - E2E-web: Cancelar, No guardar (el fichero no cambia) y Guardar; sin cambios no hay diálogo; `beforeunload` con cambios sí y sin cambios no;
  - E2E-escritorio: dos pestañas con cambios, cerrar la ventana, dos diálogos, y Cancelar deja la app abierta.

**T-22 · Fallos del escritorio y PDF con contraseña.** Criterios: CA12, CA14.
- Qué: las comprobaciones de CA12 en `desktop-checks.mjs` (bloqueado por otro proceso que lo abre sin compartir, solo lectura, cambiado fuera, y la app matada en cada pausa, con el temporal borrado en el arranque siguiente) y CA14 en la web y en el escritorio.
- Test primero: E2E-escritorio de CA12 y CA14, y E2E-web de CA14 (reabrir pide la contraseña y muestra la anotación; pdf.js la lee; con `breakEncryption()` no se escribe nada y sale el aviso).
- Paso humano: el disco lleno en una unidad casi llena (VHD o pendrive), una vez.

**T-23 · Caída del Worker con cambios.** Criterios: CA17.
- Qué: la reapertura aplica los cambios de la sesión y conserva el historial y el indicador; con el fichero cambiado fuera, el aviso (ver «Lista de cambios»).
- Test primero: E2E-web y E2E-escritorio de CA17.

**T-24 · Cierre del tramo 3.** Criterios: CA8 a CA15 y CA17, y lo guardado de CA1, CA4, CA6 y CA22.
- Qué:
  - recorrido E2E-web (Chromium por OPFS, Firefox por descarga) y E2E-escritorio: anotar → Guardar → otro cambio → Guardar → Guardar como → cerrar con cambios → reabrir;
  - en el escritorio, además, CA10 con el PDF de 1.000 páginas (anexo de menos de 64 KB);
  - el test de red, sobre el recorrido web;
  - REPORTE, y parada.
- Test primero: los recorridos.

## Tramo 4 — Cierre de H2 (CA16, CA18, CA19, CA20, CA21)

**T-25 · Edge (CA18, automático).** Criterios: CA18.
- Qué: `measure-edge.mjs` gana un modo que abre un PDF en el visor de Edge (perfil propio en un temporal, por CDP), hace la captura y comprueba el color de cada anotación en su sitio y el icono de la nota. El PDF es el fixture guardado por la app en el recorrido de CA20, en `.arnes\`.
- Test primero: la comprobación misma.

**T-26 · Memoria con anotaciones (CA16).** Criterios: CA16.
- Qué: `measure-desktop.mjs --annotated` abre la copia anotada (T-01); tres pasadas de CA5 con y sin anotaciones, y una con la vista Anotaciones en lugar de Miniaturas. La lanza Claude Code una vez, al cerrar el tramo 4, con la build de release y la GPU integrada (`--gpu low-power`), con plazo y fuera de la suite; las cifras van a `changelog.md` y al REPORTE.
- Test primero: la medida (mediana de los picos con anotaciones ≤ la de sin anotaciones + 15 MB; ninguna pasada con pico ≥ 700 MB ni reposo a 60 s ≥ 400 MB).

**T-27 · Recorrido CA20 y atajos (CA19).** Criterios: CA20, CA19.
- Qué:
  - el recorrido de CA20, un solo test en Chromium, Firefox y WebKit;
  - el mismo en el escritorio por CDP, guardando en la misma ruta;
  - en Linux (WSLg), `linux-check.mjs`: anotar con los atajos, guardar y reabrir;
  - el test de atajos ejecuta cada acción nueva con el suyo;
  - el test de red, sobre CA20; `i18n.test.ts`; la CSP, igual (`csp.test.ts`).
- Test primero: el recorrido y el test de atajos.

**T-28 · Comprobaciones a mano del mantenedor.** Criterios: CA11, CA18 y CA12 (disco lleno, si no se hizo en T-22).
- Qué, una vez cada una:
  - Adobe Acrobat Reader: el fixture guardado de CA18 (marcas, colores y las dos notas en la lista de comentarios) y el firmado de CA11 (firma intacta, con cambios permitidos posteriores);
  - la web en Edge: Ctrl+Shift+S abre Guardar como… y no la captura web.

**T-29 · Suite y cierre de H2.** Criterios: CA21.
- Qué: `pnpm test` completo (lo lanza el mantenedor), por debajo de 10 min; la CI en verde; nota en `changelog.md`; REPORTE, y parada.
