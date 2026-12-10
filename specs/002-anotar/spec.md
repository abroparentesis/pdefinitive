# 002 — Anotar y guardar (H2)

> **Estado:** BORRADOR (2026-12-10), pendiente de aprobación del mantenedor.
> **Hito:** H2 (brief §6): F-09 a F-11, más la deuda D-02 de `specs/000-viabilidad/tasks.md`. Criterio clave del brief: lo guardado se ve en Edge y en Adobe. Plan mínimo del mantenedor: lo que el brief asigna a H2, sin añadidos.
> **Sin decidir:** P1 a P4 («Preguntas abiertas»).

## Objetivo
Marcar y comentar un PDF y guardarlo en el propio fichero, igual en la web y en el escritorio:
- resaltar, subrayar y tachar texto, y añadir notas;
- revisar, editar y borrar lo anotado;
- guardar sin poner nunca en riesgo el fichero del usuario (constitución §3), y que lo guardado se vea bien en Edge y en Adobe.

A primera vista no cambia nada: las herramientas aparecen con la selección o con la anotación, y se recogen después.

## Requisitos

### F-09 Subrayar
- Al seleccionar texto, la pastilla flotante (F-05) suma Resaltar, Subrayar y Tachar, además de Nota (F-10) y Copiar (brief §5).
- Colores: unos pocos fijos (P2). La pastilla deja elegirlo antes de crear.
- Lo creado es una anotación PDF estándar (ADR-003):
  - `Highlight`, `Underline` o `StrikeOut`;
  - con `QuadPoints` que cubren el texto seleccionado, un cuadrilátero por línea;
  - con color (`/C`) y, en el resaltado, opacidad;
  - con apariencia generada (`/AP`), para que se vea en cualquier lector;
  - con nombre propio (`/NM`) y fecha de modificación (`/M`).
- Una selección que cruza dos páginas crea una anotación en cada una.
- La anotación se ve en cuanto se crea, sin esperar a guardar:
  - en la página y en sus teselas de detalle (zum alto);
  - con las páginas invertidas (F-08);
  - con la vista girada, sobre el texto que se seleccionó.
- Los atajos de las acciones nuevas los fija `tasks.md`, sin chocar con los que se reservan los navegadores o el sistema (constitución §4).

### F-10 Notas
- **Nota de un resaltado:**
  - «Nota» en la pastilla de selección crea el resaltado y abre su nota;
  - en un resaltado que ya existe, se añade desde su pastilla (abajo);
  - el texto va en el `/Contents` del resaltado, con su `Popup` (ADR-003). Así Edge y Adobe la muestran como comentario del resaltado.
- **Nota suelta en la página:**
  - «Añadir nota», desde el menú o con su atajo; un clic en la página la coloca y abre su editor; Esc cancela;
  - es una anotación `Text` con su icono y su `Popup` (ADR-003).
- **Pastilla de la anotación:**
  - un clic en un resaltado, subrayado, tachado o en el icono de una nota la selecciona y saca su pastilla: color, nota y borrar;
  - Esc o un clic fuera la deselecciona.
- **Editar:**
  - el color de un resaltado, subrayado o tachado, entre los fijos;
  - el texto de cualquier nota, en texto plano, en su editor. Lo escrito se aplica al salir del editor (clic fuera o Ctrl+Enter); Esc descarta lo escrito desde que se abrió.
- **Borrar:**
  - desde la pastilla, o con Supr con la anotación seleccionada;
  - borrar un resaltado borra también su nota y su `Popup`;
  - borrar la nota de un resaltado deja el resaltado;
  - borrar una nota suelta la quita de la página.
- Las anotaciones de estos tipos que ya traía el PDF se editan y se borran igual. Al cambiar el color o el texto de una, su apariencia se genera de nuevo.
- Las de otros tipos (`FreeText`, `Ink`, `Stamp`, enlaces, campos de formulario…) se siguen viendo, pero no se seleccionan, no se editan y no salen en la vista Anotaciones.

### Vista Anotaciones del panel lateral
- Es la tercera vista del panel: Miniaturas | Índice | Anotaciones (spec 001, F-03, la anunciaba). Se abre con F4 o desde el menú, como el panel. Sin botón fijo.
- Lista las anotaciones de F-09 y F-10 del documento, en orden de página y de posición. De cada una muestra:
  - el tipo y el color;
  - la página;
  - el principio de su nota o del texto marcado.
- Un clic lleva a la anotación (la deja a la vista) y la selecciona.
- Se actualiza al crear, editar o borrar.
- Si no hay ninguna, la vista lo dice.
- La lista se lee en el Worker y por partes, como la búsqueda (F-04): la interfaz no se congela con el PDF de 1.000 páginas. Está virtualizada: nunca más de 30 elementos en el DOM.

### F-11 Guardar
- **Guardar** (Ctrl+S, y en el menú) escribe en el mismo fichero, siempre de forma incremental (constitución §3). Los bytes del fichero tal como estaba quedan al principio del resultado, sin cambiar ninguno.
- **Guardar como…** (Ctrl+Shift+S, y en el menú):
  - pide un destino y escribe ahí el documento, también incremental;
  - el original no se toca;
  - la pestaña pasa a ser el fichero nuevo: su nombre, su ruta y su entrada de recientes.
- **Escritorio:**
  - Guardar escribe en la ruta abierta, con la escritura atómica de H1 (spec 001, D-04): el motor comprueba que los bytes abren; Rust escribe un temporal junto al destino, lo vuelca a disco, comprueba su hash y renombra.
  - Guardar como usa el diálogo del sistema.
- **Web** (ADR-003):
  - Con File System Access (Chromium): abrir usa su selector y soltar obtiene el handle del fichero, para poder escribir en él. Guardar pide permiso de escritura la primera vez y escribe con `createWritable`, que escribe aparte y sustituye el fichero al cerrar. Guardar como usa `showSaveFilePicker`.
  - Sin esa API (Firefox, Safari), abrir sigue como en H1, y Guardar y Guardar como descargan una copia con el nombre del documento. La app dice que se ha descargado una copia y no ha cambiado el original. Es una diferencia declarada (constitución §6).
  - Qué se guarda de los handles para los recientes es P3.
- **D-02, guardar desde un documento abierto aparte:**
  - El guardado no sale del documento que se está viendo. Sale de otro documento del motor, abierto con los bytes del fichero tal como está guardado, al que se aplican los cambios de la sesión (crear, editar y borrar anotaciones). Ese documento se cierra al terminar.
  - Así, el anexo incremental solo lleva lo que cambió, y no crece por haber recorrido, buscado o pintado el documento. En H0, el anexo ocupaba el 97 % del original con el PDF de 1.005 páginas y el 101 % con el fixture.
  - Un PDF firmado conserva su firma válida tras anotarlo y guardarlo: la revisión firmada queda intacta, y lo nuevo va en una revisión posterior.
- **El PDF del usuario nunca queda en riesgo** (constitución §3):
  - Nada se escribe sin un Guardar o un Guardar como explícito. No hay guardado automático.
  - Si el guardado falla, el destino queda byte a byte como estaba, no queda ningún fichero a medias, la app dice qué ha pasado, y el documento sigue abierto con sus cambios sin guardar. Se ejercen estos fallos:
    - disco lleno;
    - fichero bloqueado por otra app, o de solo lectura;
    - la app se cierra o muere a mitad de guardar. El destino queda entero, el antiguo o el nuevo, nunca a medias, y el temporal que quede se borra en el siguiente guardado de esa carpeta o en el siguiente arranque;
    - fichero cambiado por otra app desde que se abrió o se guardó por última vez (tamaño o fecha distintos). La app lo dice, no escribe nada y ofrece Guardar como…. No hay «sobrescribir»: si se quiere, se elige el mismo fichero en Guardar como, y el sistema pide confirmación.
  - Un PDF con contraseña se guarda cifrado igual que estaba: al reabrirlo pide la misma contraseña.
- **Aviso de cambios sin guardar:**
  - al cerrar una pestaña con cambios (la ×, Ctrl+W o clic central), un diálogo propio: Guardar, No guardar o Cancelar;
  - al cerrar la ventana o la app (escritorio), el mismo diálogo por cada pestaña con cambios, antes de guardar la posición (F-07) y cerrar;
  - en la web, al cerrar o recargar la pestaña del navegador, el aviso del propio navegador (`beforeunload`). Solo mientras haya cambios sin guardar.
- **Indicador de cambios sin guardar:** un punto en la pestaña del documento, con el texto de ayuda «Cambios sin guardar». Aparece con el primer cambio y desaparece al guardar.
- **Caída del Worker** (spec 001, F-06; ADR-002 no cambia): los documentos que se reabren solos recuperan sus cambios sin guardar. La interfaz guarda la lista de cambios de la sesión, la misma que usa D-02.

### Común
- Todo texto nuevo pasa por i18n, en español y en inglés.
- Toda acción nueva tiene atajo y se puede hacer sin ratón: crear (sobre la selección), seleccionar una anotación, editarla y borrarla. El menú muestra el atajo junto a cada acción.
- RNF-02: anotar no congela la interfaz. Crear, editar y borrar corren en el Worker.
- RNF-03: anotar no sube la memoria (CA16).
- RNF-04: la CSP no cambia y la app no hace ninguna petición de red, tampoco al guardar.
- El gancho de pruebas (`?harness`) sigue para los criterios que lo usan. D-03, antes de H5.

## Aspecto
Sin maqueta propia: el estilo de la 001.
- Los botones nuevos de la pastilla van con icono y texto de ayuda, como «Copiar».
- La paleta va en la misma pastilla.
- El editor de nota es una tarjeta pequeña junto a la anotación, con el estilo del diálogo de contraseña.
- Los colores fijos se deciden en P2. Cada uno se distingue también por luminosidad de los demás, y del amarillo y el naranja de la búsqueda.

## Interfaz nueva (constitución §4)
La barra no cambia: ningún botón fijo nuevo.

| Elemento | Cuándo se ve | Por qué tiene que estar a la vista |
|---|---|---|
| Resaltar, Subrayar, Tachar y Nota en la pastilla, con la paleta | Con texto seleccionado | Brief §5. Aparecen con la selección y se recogen con ella. |
| Pastilla de la anotación (color, nota, borrar) | Con una anotación seleccionada | Para editar y borrar donde está la anotación, sin menú. Se recoge al deseleccionarla. |
| Editor de nota | Al crear una nota o al abrir la de una anotación | F-10: sin él no se escribe la nota. |
| Icono de nota suelta | En la página que tiene notas sueltas | Es la propia anotación `Text`, como en cualquier lector. |
| Vista Anotaciones | En el panel lateral (F4 o menú) | Brief §5. Para revisar lo anotado en un documento largo. |
| Indicador de cambios sin guardar | En la pestaña, con cambios sin guardar | Constitución §3: hay que saber que algo no está en el fichero. |
| Diálogo de cambios sin guardar | Al cerrar con cambios | F-11. |
| Avisos de guardado: error, fichero cambiado fuera, copia descargada | Al guardar, si pasa | Constitución §3: nunca un guardado que falla o que no escribe donde se cree sin decirlo. |
| Menú: Guardar (Ctrl+S), Guardar como… (Ctrl+Shift+S) y Añadir nota | Dentro del menú | No se usan en casi todas las sesiones como para un botón fijo. Van con su atajo. |

## Criterios de aceptación

**Cómo se comprueban, salvo que el criterio diga otra cosa:**
- Con Playwright sobre el build web: en Chromium y Firefox, en local y en la CI; en WebKit, en la CI de Linux.
- Lo guardado se comprueba leyendo el fichero:
  - con `pdfjs-dist` (tipo, color, `QuadPoints`, `/Contents` y `/AP` de cada anotación);
  - comparando bytes con el original.
- En la web, Guardar en Chromium usa un handle del sistema de ficheros privado del origen (OPFS) en lugar del selector, que Playwright no puede manejar. Así se ejerce el mismo camino de `createWritable`. En Firefox y WebKit, la descarga (evento `download` de Playwright).
- Lo que depende de la plataforma (guardar, sus fallos, cerrar con cambios, caída del Worker) se ejerce también en la app de escritorio de Windows, por CDP como `tools/desktop-checks.mjs`, o a mano donde se indica.
- Fixtures nuevos, generados por `tools/generate-fixtures.mjs`. Nunca se modifican: los tests trabajan sobre copias en un temporal.
  - **Uno con anotaciones de otro lector** (los tres tipos y una nota). Se generan con pdf-lib, que ya es dependencia de desarrollo, con su `/AP`.
  - **Uno firmado.** Propuesta:
    - una página de texto, firmada con un certificado de prueba autofirmado (RSA 2.048, SHA-256, `adbe.pkcs7.detached`), sin restricciones de cambios (`DocMDP`);
    - la firma la hace el script con `node-forge`, como dependencia solo de desarrollo. Su licencia es `BSD-3-Clause OR GPL-2.0`; se toma BSD-3-Clause, admitida por ADR-005, y el script de licencias evalúa el `OR` (ADR-006);
    - la clave y el certificado de prueba («Pdefinitive, solo pruebas») se generan una vez y se versionan en `fixtures/`; la fecha de firma es fija, para que el PDF salga igual en cada generación;
    - el fixture y su certificado son obra del proyecto, con su licencia (MIT);
    - la validez se comprueba con un verificador de desarrollo: el `ByteRange` cubre la revisión firmada, su resumen coincide con el firmado y la firma CMS verifica con el certificado. Va con `node-forge` y `node:crypto`, sin otra dependencia.
- El PDF de 1.000 páginas se usa donde se dice; esos criterios se saltan sin `corpus/`.

**Criterios:**
- **CA1 (F-09):** con una línea conocida del fixture seleccionada:
  - Resaltar, Subrayar y Tachar crean cada uno su anotación;
  - se ve al momento: un píxel de muestra sobre el texto toma el color;
  - guardada y leída con pdf.js, tiene el tipo correcto, `QuadPoints` sobre las cajas del texto (± 1 pt), el color elegido y `/AP`.
- **CA2 (F-09):**
  - Una selección que cruza dos páginas crea una anotación en cada una.
  - Con la vista girada 90°, el resaltado cae sobre el texto seleccionado.
  - A 300 % (con teselas) y con las páginas invertidas, el resaltado se ve en la zona visible.
- **CA3 (F-09, F-10, colores):**
  - Cada color fijo da su `/C` exacto.
  - Cambiar el color de una anotación existente cambia su `/C` y su aspecto en la página.
- **CA4 (F-10, nota de un resaltado):**
  - «Nota» en la pastilla de selección crea el resaltado con el texto escrito en su `/Contents`.
  - La nota se edita y se guarda el texto nuevo.
  - Borrar la nota deja el resaltado. Borrar el resaltado quita también su nota y su `Popup`.
  - Supr sobre una anotación seleccionada la borra.
- **CA5 (F-10, nota suelta):**
  - «Añadir nota» y un clic crean una anotación `Text` en ese punto (± 2 pt), con su icono a la vista.
  - Se edita y se borra.
  - Esc antes del clic no crea nada.
- **CA6 (F-10, anotaciones de otro lector):** en el fixture con anotaciones de otro lector:
  - las cuatro salen en la vista Anotaciones;
  - cambiar el color de una y borrar otra queda así en lo guardado, y las demás no cambian.
- **CA7 (vista Anotaciones):**
  - La vista lista las anotaciones en orden de página, con tipo, página y texto. Un clic lleva a la página de la anotación y la selecciona.
  - Crear, editar y borrar la actualizan. Un documento sin anotaciones lo dice.
  - Con el PDF de 1.000 páginas con una anotación en cada una:
    - la lista se completa sin que ningún hueco entre fotogramas pase de 200 ms;
    - nunca hay más de 30 elementos en el DOM.
- **CA8 (F-11, Guardar):** tras anotar, Ctrl+S:
  - el fichero empieza por los bytes originales, idénticos;
  - se reabre en la app con las anotaciones;
  - pdf.js las lee como en CA1;
  - el indicador desaparece.

  Chromium por OPFS; Firefox y WebKit por descarga. En el escritorio, por CDP, en la misma ruta. Guardar otra vez tras un cambio nuevo añade otro anexo, y el anterior sigue intacto.
- **CA9 (F-11, Guardar como):** Ctrl+Shift+S escribe el documento en el destino nuevo:
  - el original queda con el mismo hash;
  - la pestaña lleva el nombre nuevo;
  - el reciente apunta al fichero nuevo.

  Escritorio por CDP, con la respuesta del diálogo nativo sustituida (la orden `save_dialog`, como en H1). Web con `showSaveFilePicker` sustituido por OPFS en Chromium, y descarga en Firefox y WebKit.
- **CA10 (D-02, tamaño del anexo):** se abre el PDF de 1.000 páginas, se recorre entero, se busca una palabra, se añade un resaltado y se guarda.
  - El anexo ocupa menos de 64 KB (en H0, el 97 % del original).
  - Con el fixture, menos de 16 KB.
  - En la web y en el escritorio.
- **CA11 (D-02, firma):** en el fixture firmado, se anota (un resaltado y una nota) y se guarda.
  - El verificador da la firma por válida: la revisión firmada es un prefijo intacto del fichero, y la firma CMS verifica.
  - pdf.js lee las anotaciones nuevas.
  - En Adobe Acrobat Reader, a mano, una vez: la firma figura como intacta, con cambios permitidos posteriores (comentarios). Que la identidad aparezca como desconocida es lo esperado con un certificado de prueba.
- **CA12 (constitución §3, fallos en el escritorio):** en la app de escritorio, por CDP. En cada caso, el destino queda con el mismo hash, no queda ningún fichero a medias en la carpeta, sale el aviso, y el documento sigue abierto con sus cambios y el indicador.
  - Fichero bloqueado: otro proceso lo tiene abierto sin compartir.
  - Fichero de solo lectura.
  - Disco lleno: en `cargo test`, con un escritor que falla a mitad. Y una vez, a mano, en una unidad casi llena (un VHD o un pendrive pequeño).
  - Cierre a mitad de guardar, con un gancho de pruebas nuevo que detiene el guardado en cada paso. Va fuera del binario publicado, como el resto (D-03):
    - se mata la app tras escribir el temporal y antes de renombrar: el destino es el original intacto, y el temporal desaparece en el siguiente arranque;
    - se mata justo después de renombrar: el destino es el fichero nuevo, completo, y se reabre con la anotación.
  - Fichero cambiado por otra app tras abrirlo (otro tamaño y otra fecha): Guardar avisa y no escribe. Guardar como… escribe en otro destino.
- **CA13 (constitución §3, fallos en la web):** en Chromium, con OPFS:
  - Si `createWritable` o la escritura fallan (permiso denegado, cuota agotada, simulados en el test), el fichero queda como estaba, sale el aviso y se ofrece descargar una copia.
  - Si el fichero cambió desde que se abrió (otro tamaño o fecha en `getFile()`), Guardar avisa y no escribe.
- **CA14 (F-11, PDF con contraseña):** anotar y guardar el fixture con contraseña. Al reabrirlo, la app pide la misma contraseña y muestra la anotación, y pdf.js la lee con esa contraseña.
- **CA15 (F-11, cambios sin guardar):**
  - Indicador: aparece con el primer cambio, desaparece al guardar y vuelve con el siguiente.
  - Cerrar una pestaña con cambios saca el diálogo:
    - Cancelar no cierra;
    - No guardar cierra y el fichero no cambia;
    - Guardar escribe y cierra.
  - Sin cambios, no hay diálogo.
  - Escritorio, por CDP: cerrar la ventana con dos pestañas con cambios saca el diálogo de cada una, y Cancelar deja la app abierta.
  - Web: con cambios, cerrar la página dispara `beforeunload`. Sin cambios, no.
- **CA16 (RNF-03, memoria):** el pico de CA5 de la 001 en alta-densidad ya está en 674 MB, con un límite de 700. Anotar no puede subirlo. En la app de escritorio, con la GPU integrada y la build de release, una vez, como medida puntual:
  - Con el PDF de 1.000 páginas con un resaltado con nota en cada página recorrida, el pico de CA5 no supera en más de 15 MB al de la misma build sin anotaciones, tomando la mediana de tres pasadas de cada.
  - Ninguna pasada llega a 700 MB de pico ni a 400 MB de reposo a 60 s.
  - Una pasada más, con la vista Anotaciones abierta en lugar de Miniaturas: pico < 700 MB y reposo < 400 MB.
- **CA17 (F-06 con cambios):** con dos pestañas con cambios sin guardar, se mata el Worker con el gancho de pruebas. Las dos se reabren con sus anotaciones sin guardar y con el indicador, y Guardar las escribe. En la web y en el escritorio (CDP).
- **CA18 (brief §6, Edge y Adobe):** el fixture guardado, con resaltado, subrayado y tachado de dos colores, nota de un resaltado y nota suelta:
  - **Edge, automático en Windows:** se abre en el visor de PDF de Edge, lanzado como `tools/measure-edge.mjs` (perfil propio en un temporal, por CDP). La captura de la página muestra el color de cada anotación en su sitio y el icono de la nota.
  - **Adobe Acrobat Reader, a mano, una vez:** las mismas marcas, con sus colores, y las dos notas en la lista de comentarios con su texto. Además, el fixture firmado de CA11.
- **CA19 (común):**
  - El test de atajos (CA14 de la 001) recorre también las acciones nuevas, y cada una se ejecuta con el suyo.
  - Todo texto nuevo está en español y en inglés (`i18n.test.ts`).
  - El test de red cubre el recorrido de CA20, y toda petición es del mismo origen. La CSP no cambia.
- **CA20 (recorrido de extremo a extremo, brief §6):** un solo test, en Chromium, Firefox y WebKit, con estos pasos:
  1. abrir el fixture;
  2. resaltar, subrayar y tachar;
  3. nota de un resaltado y nota suelta;
  4. vista Anotaciones e ir a una;
  5. cambiar un color y borrar una;
  6. el indicador;
  7. cerrar con cambios y cancelar;
  8. guardar;
  9. cerrar la pestaña, reabrir lo guardado y ver las anotaciones.

  En la app de escritorio, el mismo recorrido por CDP, guardando en la misma ruta. Una vez en Linux (WSLg, WebKitGTK), con `tools/linux-check.mjs`: anotar con las herramientas, guardar y reabrir.
- **CA21 (suite):** `pnpm test` completo sigue por debajo de 10 min (constitución §7), y la CI sigue en verde.

## Fuera de alcance
- Guardado automático: nada se escribe sin Guardar (constitución §3).
- Organizar páginas (F-14, H4, después de la v1.0). Es lo único que reescribiría el fichero entero (ADR-003).
- Todo lo de H3: formularios (F-12) y firma visual (F-13), con su `Stamp` y su aplanado.
- Todo lo de H5: imprimir (F-15), F-16 y F-17 completos, instaladores y la web en GitHub Pages.
- Fase 3: firmar con certificado, y mostrar o validar firmas en la app. H2 solo conserva las que ya tiene el PDF.
- Fase 2: exportar las notas a apuntes.
- Otros tipos de anotación (`FreeText`, `Ink`, formas, sellos), y editar los que ya traiga el PDF.
- Notas con formato (texto enriquecido) o respuestas a notas.
- Guardado completo u «optimizar» el fichero.
- Deshacer y rehacer, mientras no se decida P1.
- Recientes de la web sin diálogo, mientras no se decida P3.
- D-03 (antes de H5).

## Preguntas abiertas
- **P1 — Deshacer y rehacer.** No está en el brief, y hoy queda fuera de alcance.
  - **Coste estimado: bajo-medio.**
    - La lista de cambios de la sesión ya hace falta para D-02 y para CA17, así que hace casi de historial.
    - Deshacer aplica la operación inversa al documento que se ve: borrar lo creado, volver a crear lo borrado con el mismo `/NM` y propiedades, o restaurar el color o el texto. Rehacer vuelve a aplicarla.
    - Hace falta: dos atajos (Ctrl+Z y Ctrl+Y o Ctrl+Shift+Z, que en un campo de texto deben seguir siendo los del campo), dos entradas de menú y el caso de deshacer algo ya guardado, que pasa a ser un cambio del siguiente anexo.
    - En tareas: una de implementación y dos tests de extremo a extremo (crear, deshacer y rehacer; borrar, deshacer y guardar), sin tocar el motor.
  - Sin deshacer, un borrado por error solo se recupera cerrando sin guardar.
- **P2 — Los colores exactos.** Cuántos (propuesta: cuatro o cinco) y cuáles; el color y la opacidad del resaltado, y el color de subrayado y tachado. Tienen que distinguirse por luminosidad entre sí y de la búsqueda (#FFE896 y #FFAE3D), y verse sobre fondo blanco y con las páginas invertidas.
- **P3 — Handles de File System Access** (P4 de H1, pospuesta a H2). Las opciones:
  - no guardar ninguno: el reciente de la web sigue abriendo el diálogo, y Guardar funciona con el handle de la sesión;
  - guardarlos en IndexedDB: un reciente se reabre sin diálogo tras conceder el permiso, solo en Chromium. Son datos propios nuevos, y ADR-004 solo admite tres; haría falta cambiarla.
- **P4 — Qué partes de ADR-003 se confirman en H2.** Sobre la app que corre se pueden confirmar:
  - las anotaciones de marcado y notas con apariencia generada;
  - el guardado incremental;
  - la escritura atómica con comprobación;
  - File System Access o descarga en la web.

  Formularios y firma visual (aplanado del `Stamp`) son de H3, y el guardado completo al organizar páginas, de H4. Falta decidir si ADR-003 pasa a ACEPTADA con esas partes pendientes anotadas, o si se divide.
