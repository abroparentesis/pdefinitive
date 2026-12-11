# 002 — Anotar y guardar (H2)

> **Estado:** APROBADA (2026-12-10).
> **Hito:** H2 (brief §6): F-09 a F-11, más la deuda D-02 de `specs/000-viabilidad/tasks.md`. Criterio clave del brief: lo guardado se ve en Edge y en Adobe. Plan mínimo del mantenedor: lo que el brief asigna a H2, más deshacer y rehacer (P1).
> **Decisiones del mantenedor (2026-12-10):** las preguntas P1 a P4 del borrador están resueltas y recogidas donde tocan: deshacer y rehacer (P1), los colores (P2), los handles de File System Access (P3, en F-11) y ADR-003 (P4, abajo). La maqueta de «Aspecto» se aprobó el mismo día.
> **ADR-003 (P4):** no se divide. H2 confirma sobre la app que corre lo que le toca: las anotaciones de marcado y las notas con apariencia generada, el guardado incremental, la escritura atómica con comprobación, y File System Access o descarga en la web. Sigue PROPUESTA y pasa a ACEPTADA al cerrar H3, cuando también estén confirmados los formularios y la firma visual. Organizar páginas (guardado completo, con aviso si hay firmas) queda como decisión de principio para después de la v1.0 (H4).

## Objetivo
Marcar y comentar un PDF y guardarlo en el propio fichero, igual en la web y en el escritorio:
- resaltar, subrayar y tachar texto, y añadir notas;
- revisar, editar y borrar lo anotado, y deshacer y rehacer lo hecho desde el último guardado;
- guardar sin poner nunca en riesgo el fichero del usuario (constitución §3), y que lo guardado se vea bien en Edge y en Adobe.

A primera vista no cambia nada: las herramientas aparecen con la selección o con la anotación, y se recogen después.

## Requisitos

### F-09 Subrayar
- Al seleccionar texto, la pastilla flotante (F-05) suma Resaltar, Subrayar y Tachar, además de Nota (F-10), la paleta y Copiar (brief §5).
- **Colores (P2):** cinco fijos, los mismos para las tres marcas: amarillo #FFD400, verde #8EDE6B, azul #5CACFF, rosa #FF8FCA y rojo #E5484D.
  - Verde, azul y rosa los ajustó el mantenedor el mismo día. Con los primeros que eligió (#7ED957, #6CB4FF y #FF8AC8), azul y rosa tenían la misma luminancia, y el verde casi la del naranja de la búsqueda.
  - El color elegido en la pastilla vale para la siguiente marca, sea cual sea, y se recuerda en los ajustes (ADR-004). Al empezar, amarillo.
  - El resaltado se ve con fusión «multiplicar», para que el texto se lea.
  - `tasks.md` fija el `/C` exacto de cada color y el test de contraste (ver «Aspecto»).
- Lo creado es una anotación PDF estándar (ADR-003):
  - `Highlight`, `Underline` o `StrikeOut`;
  - con `QuadPoints` que cubren el texto seleccionado, un cuadrilátero por línea;
  - con color (`/C`) y opacidad (`/CA`);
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
  - un clic en un resaltado, subrayado, tachado o en el icono de una nota la selecciona y saca su pastilla: color (salvo en una nota suelta), nota y borrar;
  - Esc o un clic fuera la deselecciona.
- **Editar:**
  - el color de un resaltado, subrayado o tachado, entre los fijos;
  - el texto de cualquier nota, en texto plano, en su editor. Lo escrito se aplica al salir del editor (clic fuera, Ctrl+Enter o «Listo»); Esc descarta lo escrito desde que se abrió.
- **Borrar:**
  - desde la pastilla, o con Supr con la anotación seleccionada;
  - borrar un resaltado borra también su nota y su `Popup`;
  - borrar la nota de un resaltado deja el resaltado;
  - borrar una nota suelta la quita de la página.
- **Sin autor:** las anotaciones que crea la app no llevan `/T`. La app no escribe en el PDF el nombre de usuario del sistema ni ningún otro (constitución §1).
- Las anotaciones de estos tipos que ya traía el PDF se editan y se borran igual. Al cambiar el color o el texto de una, su apariencia se genera de nuevo.
- Las de otros tipos (`FreeText`, `Ink`, `Stamp`, enlaces, campos de formulario…) se siguen viendo, pero no se seleccionan, no se editan y no salen en la vista Anotaciones.

### Vista Anotaciones del panel lateral
- Es la tercera vista del panel: Miniaturas | Índice | Anotaciones (spec 001, F-03, la anunciaba). Se abre con F4 o desde el menú, como el panel. Sin botón fijo.
- Lista las anotaciones de F-09 y F-10 del documento, en orden de página y de posición. De cada una muestra:
  - una barra de su color;
  - «Tipo · pág. n», y «· con nota» si la tiene;
  - el texto marcado, entre comillas;
  - el comienzo de su nota.
- Un clic lleva a la anotación (la deja a la vista) y la selecciona. La entrada de la anotación seleccionada va resaltada.
- Se actualiza al crear, editar o borrar, y al deshacer y rehacer.
- Si no hay ninguna, la vista lo dice.
- La lista se lee en el Worker y por partes, como la búsqueda (F-04): la interfaz no se congela con el PDF de 1.000 páginas. Está virtualizada: nunca más de 30 elementos en el DOM.

### Deshacer y rehacer (P1)
- **Deshacer** (Ctrl+Z) y **Rehacer** (Ctrl+Y o Ctrl+Shift+Z), también en el menú. Dentro de un campo de texto (el editor de nota, la búsqueda) mandan los del campo.
- Se deshacen y se rehacen crear, cambiar de color, editar una nota y borrar.
- Solo los cambios desde el último guardado: guardar vacía el historial. Cada pestaña tiene el suyo.
- El historial es la lista de cambios de la sesión que usan D-02 y la caída del Worker (F-11).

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
  - Sin esa API (Firefox, Safari), abrir sigue como en H1, y Guardar y Guardar como descargan una copia con el nombre del documento. La copia descargada cuenta como guardado: el indicador de cambios sin guardar desaparece. El aviso dice que se ha descargado una copia y que el original no cambia. Es una diferencia declarada (constitución §6).
  - No se guarda ningún handle (P3). ADR-004 no cambia: Guardar usa el handle de la sesión, y un reciente de la web sigue abriendo el diálogo, como en H1.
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
  - Un PDF con contraseña se guarda cifrado igual que estaba: al reabrirlo pide la misma contraseña. Si en algún caso no se puede conservar el cifrado, la app no guarda y lo dice: nunca escribe una copia descifrada.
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
Maqueta aprobada por el mantenedor el 2026-12-10. Lo que no dibuja sigue el estilo de la 001.
- **Pastilla de selección**, oscura, como la de «Copiar», en tres grupos:
  - los iconos Resaltar, Subrayar, Tachar y Nota, cada uno con su texto de ayuda;
  - los cinco colores, en círculo; el elegido, con un anillo;
  - «Copiar», con texto.
- **Pastilla de una anotación seleccionada:** colores | Nota | Borrar (Supr). En una nota suelta, sin colores (F-10). La anotación seleccionada lleva un contorno de acento.
- **Editor de nota:** una tarjeta de unos 280 px junto a la anotación, con un punto de su color, «Nota · pág. n», el texto, la ayuda «Ctrl+Intro cierra · Esc descarta» y un botón «Listo», que también cierra y aplica.
- **Nota suelta:** un icono de bocadillo amarillo, de unos 26 px.
- **Vista Anotaciones:** la tercera pestaña del panel. Cada entrada lleva una barra de su color, «Tipo · pág. n» (y «· con nota» si la tiene), el texto marcado entre comillas y el comienzo de la nota. La entrada de la anotación seleccionada, resaltada.
- **Cambios sin guardar:** un punto de acento de 8 px delante del nombre de la pestaña, con la ayuda «Cambios sin guardar».
- **Menú:** Guardar (Ctrl+S) y Guardar como… (Ctrl+Mayús+S) en un grupo; Añadir nota, Deshacer (Ctrl+Z) y Rehacer (Ctrl+Y) en otro.
- **Diálogo al cerrar con cambios:** «¿Guardar los cambios de <nombre>?», con el texto «Tienes anotaciones sin guardar. Si cierras sin guardar, se perderán.» y los botones Guardar (principal), No guardar y Cancelar.
- **Avisos de guardado:** el de error lleva título, explicación y la acción «Guardar como…» cuando aplica. La copia descargada se avisa con «Se ha descargado una copia con tus anotaciones: <nombre>. El original no cambia.»
- **Colores (P2):** cada uno se distingue por luminancia de los demás y de los de la búsqueda (#FFE896 y #FFAE3D), y se ve con las páginas invertidas. El test, con sus umbrales, en `tasks.md`.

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
| Menú: Guardar (Ctrl+S) y Guardar como… (Ctrl+Shift+S); Añadir nota, Deshacer (Ctrl+Z) y Rehacer (Ctrl+Y) | Dentro del menú | No se usan en casi todas las sesiones como para un botón fijo. Van con su atajo. |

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
  - **Uno firmado:**
    - una página de texto, firmada con un certificado de prueba autofirmado (RSA 2.048, SHA-256, `adbe.pkcs7.detached`), sin restricciones de cambios (`DocMDP`);
    - la firma la hace el script con `node-forge`, como dependencia solo de desarrollo. Su licencia es `BSD-3-Clause OR GPL-2.0`; se toma BSD-3-Clause, admitida por ADR-005 (el `OR`, según ADR-006). El script de licencias solo lista las dependencias de producción, así que esta se comprueba a mano al instalarla y va en el reporte;
    - la clave privada de prueba no se versiona: el script la genera en memoria con una semilla fija (o, si eso no fuera determinista, se usa una vez y se descarta). En `fixtures/` van solo el certificado de prueba («Pdefinitive, solo pruebas») y el PDF firmado; la fecha de firma es fija, para que el PDF salga igual en cada generación;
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
  - Al empezar, el color elegido es el amarillo. El que se elige vale para la siguiente marca, sea cual sea, y sigue elegido tras recargar.
  - Los cinco colores pasan el test de contraste de `tasks.md`, sobre los mismos valores que usa la app.
- **CA4 (F-10, nota de un resaltado):**
  - «Nota» en la pastilla de selección crea el resaltado con el texto escrito en su `/Contents`.
  - La nota se edita y se guarda el texto nuevo.
  - Borrar la nota deja el resaltado. Borrar el resaltado quita también su nota y su `Popup`.
  - Supr sobre una anotación seleccionada la borra.
  - pdf.js no encuentra `/T` en el resaltado ni en su `Popup`.
- **CA5 (F-10, nota suelta):**
  - «Añadir nota» y un clic crean una anotación `Text` en ese punto (± 2 pt), con su icono a la vista.
  - Se edita y se borra.
  - Esc antes del clic no crea nada.
  - pdf.js no encuentra `/T` en la nota ni en su `Popup`.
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
  - el indicador desaparece;
  - lo que se creó y se borró sin guardar entre medias no llega al fichero, ni oculto: pdf.js no encuentra esa anotación (ni su `/NM`) en lo guardado, y el texto de su nota no está en los bytes del fichero, ni como cadena literal, ni en UTF-16BE, ni en hexadecimal.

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
- **CA14 (F-11, PDF con contraseña):**
  - Anotar y guardar el fixture con contraseña. Al reabrirlo, la app pide la misma contraseña y muestra la anotación, y pdf.js la lee con esa contraseña.
  - Si el cifrado no se puede conservar (simulado con el gancho de pruebas), la app no escribe nada y lo dice: el fichero queda con el mismo hash y no aparece ninguna copia descifrada.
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
- **CA22 (P1, deshacer y rehacer):**
  - Se deshacen y se rehacen crear, cambiar de color, editar una nota y borrar, con los atajos y desde el menú. Lo deshecho se ve en la página y en la vista Anotaciones.
  - En el editor de nota, Ctrl+Z deshace lo escrito en el campo y no toca las anotaciones.
  - Tras guardar no queda nada que deshacer.

## Cambios posteriores a la aprobación
Decididos por el arquitecto con el mantenedor el 2026-12-11, antes de implementar el tramo 1:
- **F-10, CA4 y CA5:** las anotaciones que crea la app no llevan autor (`/T`), para no escribir dentro del PDF el nombre de usuario del sistema. CA4 y CA5 comprueban con pdf.js que lo creado no tiene `/T`.
- **F-11:** en Firefox y Safari, la copia descargada cuenta como guardado (el indicador desaparece), y el aviso dice que el original no cambia.
- **Fixture firmado:** la clave privada de prueba no se versiona. Se genera con una semilla fija en `generate-fixtures.mjs` o se usa una vez y se descarta; se versionan solo el certificado y el PDF firmado, y el fixture sigue siendo determinista (`tasks.md`, T-16).
- **CA16:** la medida la lanza Claude Code al cerrar el tramo 4, con la GPU integrada (`tasks.md`, T-26).

Decidido por el arquitecto con el mantenedor el 2026-12-11, al cerrar el tramo 1:
- **CA8:** lo que se crea y se borra en la misma sesión, sin guardar entre medias, no llega nunca al fichero guardado, ni oculto. Se comprueba con pdf.js en el fichero guardado y buscando en sus bytes el texto de la nota borrada (`tasks.md`, T-17 y T-20). Lo que ya se guardó y se borra después sí queda en la revisión anterior: el guardado es incremental y el anexo anterior sigue intacto (CA8).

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
- Deshacer lo ya guardado: guardar vacía el historial (P1).
- Recientes de la web sin diálogo: no se guardan handles (P3).
- D-03 (antes de H5).

## Preguntas abiertas
Ninguna: P1 a P4 las resolvió el mantenedor el 2026-12-10 (ver la cabecera).
