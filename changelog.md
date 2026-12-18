# Changelog

## 2026-12-18 — H2, tramo 3: la intermitencia de escritorio-guardar

**Hecho.**
- Gancho de pruebas (D-03), solo con `?harness`. La app no cambia de comportamiento. El gancho ahora da:
  - una traza de montajes: del visor, de cada página y de su capa de texto, con el motivo de cada montaje de capa;
  - los repintados a resolución completa, con su revisión;
  - `pageAnnotations(página)` y `pageRevision(página)`.
- Prueba nueva en Playwright y en el escritorio, en `guardar`. Marca los nodos de la capa de texto que se ve, crea una marca, guarda, espera al repintado en reposo y comprueba que siguen siendo los mismos nodos.
  - Se ha comprobado que detecta el fallo: con la app rota a propósito, para que rehaga la capa en cada revisión, falla con los 10 nodos desconectados.
- `desktop-save-checks` sin reintentos:
  - `mark()` arrastra una sola vez y no evalúa nada en la página antes. Si falla, deja una captura y la traza desde que se abrió el fichero.
  - El clic en un subrayado ya no se reintenta: espera a que la página tenga el subrayado entre sus anotaciones. Vale para `cifrados` en el escritorio y para `selectMark` en la web.
- Cada comprobación cuenta los montajes de las capas de texto. Una capa rehecha sin cambiar de pestaña hace fallar la comprobación.
- `bloqueado` espera a que el bloqueo se suelte de verdad: que el fichero se pueda abrir para escribir. En cada Ctrl+S apunta el aviso, el indicador, si quedan cambios y el hash, y falla si la app da por guardado sin que el hash cambie.
- Al matar una sesión de la app, la prueba espera a que salgan esos procesos, reconocidos por pid y hora de creación (Windows reutiliza los pid). Si alguno sigue vivo a los 15 s, el fallo dice cuál.
- Si la app no abre CDP, el fallo dice si sigue viva, qué procesos tiene y cuánta memoria queda libre.
- `caida-tras-renombrar` dice si `arranque-limpia` no llegó a guardar.

**Probado.**
- Diagnóstico: 52 pasadas de escritorio-guardar, con 21 selecciones por arrastre cada una.
  - PC libre: 20 pasadas, sin fallos.
  - PC cargado (6 hilos, CPU al 90–100 %, entre 1,5 y 2 GB libres): 11 pasadas. Claude Code paró la tanda por falta de memoria. Una pasada falló: la sesión con el gancho de pausa no abrió CDP en 60 s, y dos comprobaciones fallaron por arrastre.
  - PC libre, sin evaluar nada antes del arrastre: 21 pasadas. Una falló: un proceso de la sesión matada seguía vivo a los 15 s.
  - En ninguna hubo fallos de selección ni de `bloqueado`. Las 1.115 capas de texto que se rehicieron fueron todas al cambiar de pestaña.
- `bloqueado`, en las 62 pasadas:
  - con el fichero retenido: aviso, indicador, cambios pendientes y fichero ilegible (EBUSY);
  - al soltarlo: el hash igual;
  - tras guardar: sin aviso ni cambios, hash nuevo y el resaltado en disco;
  - el bloqueo se soltó en 0 o 1 ms.
- `pnpm test:rapido`: 324 tests y 1 saltado. `cargo test --lib`: 31.
- `guardar.spec.ts`, tres veces en Chromium y Firefox: 21 OK y 3 saltados cada vez. Playwright entero: 146 OK y 10 saltados.
- Escritorio, guardar: 10 de 10 pasadas seguidas con el PC libre, 16 de 16 comprobaciones en cada una.

**Abierto.**
- `pnpm test` y `pnpm test:memoria` completos: los lanza el mantenedor.
- No se repitieron los fallos de selección de la tarea anterior ni «al soltarlo no se guardó», así que su causa sigue sin demostrar. Sus registros se perdieron. Si vuelven, la traza dirá qué pasó.
- Dos fallos al arrancar o matar la sesión con el gancho de pausa, sin causa demostrada: 1 de 11 pasadas con carga y 1 de 21 con el PC libre. El diagnóstico nuevo dirá qué proceso queda o por qué no abre CDP.
- La tanda con carga quedó en 11 de 20 pasadas.

## 2026-12-18 — H2, tramo 3: CA14 con todos los cifrados habituales, qpdf obligatorio en la CI y medidas de memoria que se anulan si cambia la pantalla

**Hecho.**
- CA14 (constitución §3): siete fixtures cifrados nuevos, generados con `node:crypto` y sin dependencias nuevas. Con `contrasena.pdf` cubren RC4 de 40 bits (R2), RC4 de 128 bits (R3), AES-128 (R4) y AES-256 (R6), cada uno con contraseña de usuario y solo con contraseña de propietario. Los cuatro se guardan bien; `annex.ts` no ha cambiado.
- Una prueba recorre los ocho en la web y otra en el escritorio: subrayado, nota «Año ñandú, prueba», guardar, cerrar y reabrir.
  - Se comprueba que el original queda intacto, que el `/Encrypt` y el `/P` no cambian y que la nota no va en claro.
  - La nota se lee igual en la app y en un documento de PDFium nuevo.
- CI: un trabajo nuevo, `qpdf`, pasa `qpdf --check` por lo que guardó la app en cada navegador. Exige la nota descifrada tal cual y el mismo cifrado que el original. Si falta qpdf o algún fichero, falla.
- `measure-desktop`: guarda al empezar la escala, la resolución y si hay más de una pantalla. Si cambian durante la medida, aborta con «MEDIDA NO VÁLIDA» y el código 3. Las reglas y los límites no cambian.
- `spare.ts` se queda como está. La subida en reposo se reprodujo sin cambios de pantalla: 4 de 6 medidas antes de la corrección y ninguna después.
- `desktop-save-checks`: si una selección por arrastre falla, la repite hasta tres veces. Si una comprobación de los cifrados falla, deshace antes de cerrar, para no arrastrar a las siguientes.
- La primera CI de estos cambios (fa9d764) falló en WebKit, que solo corre allí. Los dos tests afectados se corrigen:
  - CA14 de los cifrados: el clic en el subrayado llegaba antes que el subrayado. Ahora el test espera a que exista y a que quede seleccionado, también al reabrir.
  - CA15: sin cambios, WebKit no preguntaba (bien) pero la página no se cerraba con `runBeforeUnload`, tampoco en una página nueva. La causa probable está en el WebKit de Playwright: con `runBeforeUnload` solo cierra si la página tiene algún manejador de `beforeunload`, y la app lo quita en cuanto no hay cambios. No se ha podido ver en local, porque WebKit solo corre en la CI (spec 001). El test comprueba en los tres navegadores si la app cancela el evento: con cambios sí, sin cambios no. En WebKit, sin cambios, comprueba que no sale ningún diálogo y cierra la página sin `runBeforeUnload`.

**Probado.**
- `pnpm test:rapido`: 319 tests y 1 saltado (qpdf, en local). `cargo test --lib`: 31.
- `guardar.spec.ts`, tres veces en Chromium y Firefox, antes y después de las correcciones de WebKit: 19 OK y 3 saltados cada vez. La prueba de los cifrados tarda unos 8 s por navegador.
- Playwright entero: 144 OK y 10 saltados, en 181 s (antes, 162). Los de tiempo: 14 OK y 4 saltados, en 36 s.
- Escritorio, guardar: 16 de 16 en las últimas cinco pasadas.
- `measure-desktop`, con un cambio de escala emulado durante la medida: sale con el código 3 y el mensaje.

**Abierto.**
- `pnpm test` y `pnpm test:memoria` completos: los lanza el mantenedor. `pnpm test` está estimado en unos 435 s, con poco margen sobre 450.
- En local no hay qpdf: `qpdf --check` y el descifrado con qpdf solo corren en la CI.
- Escritorio, guardar: de 14 pasadas, 6 tuvieron algún fallo, sin causa aclarada (la app no cambió en ninguna).
  - Sin reintentos: 3 de 4. Con reintentos: 3 de 5, dos por la selección aun con tres intentos y uno en `bloqueado` («al soltarlo no se guardó»). Con la captura de diagnóstico: 0 de 5.
  - En esas horas el PC tuvo a ratos menos de 2 GB libres, pero no está comprobado que sea la causa.
  - Si vuelve a fallar la selección, quedan una captura y el estado del foco junto al informe.

## 2026-12-17 — H2, tramo 3: memoria en reposo, suite más corta y qpdf en la CI

**Hecho.**
- Memoria (RNF-03), dos cosas distintas:
  - La subida en reposo de la pasada del 2026-12-15 (220 → 248 MB) no venía de la app: en ese segundo se desconectó la base con el monitor externo, y la ventana pasó a la pantalla del portátil. No se repite en ninguna medida.
  - Al medir salió un fallo propio, también en la build del tramo 2: `spare.ts` dejaba al recolector los búferes de página que sobraban, y en reposo puede no pasar. Ahora los suelta en el acto.
- Suite:
  - El build web se sirve en `127.0.0.1`. Con `localhost`, Firefox perdía 2 s al cargar la página en cada test.
  - Los tests leen los píxeles de la pantalla en base64, y los recorridos largos de CA2 (H0) y CA5 (H1) avanzan más deprisa por las mismas páginas.
  - Fuera los recorridos de los tramos 1 y 2 de H1, que repetían lo que ya comprueban `h1.spec.ts` y los tests de cada criterio.
- CI: la suite rápida tiene su propio trabajo en Ubuntu, que instala qpdf. Allí `qpdf --check` no se salta: si falta qpdf, falla.
- Anexo (D-02): si lo escrito apunta a un objeto nuevo que no está entre los que tocaron los cambios, da error y no se guarda. Antes se quedaba fuera sin avisar; no se conoce ningún caso real.
- `specs/002-anotar/tasks.md` (D-02) explica cómo se escribe, se enlaza y se cifra el anexo. `specs/001-lectura/tasks.md` recoge los búferes y el recorte de la suite.

**Probado.**
- `pnpm test:rapido`: 303 tests y 1 saltado (qpdf, en local). `cargo test --lib`: 31. Escritorio, build de release: 16 de 16, y guardar, 15 de 15.
- Memoria en pc, GPU integrada. Antes: 4 de 6 medidas por encima del +5 % (2 de 3 con cada build). Después: 7 de 7 por debajo, entre −1,4 % y +4,1 %.
- Playwright entero, en Chromium y Firefox: 142 OK y 10 saltados, en 2,7 min (antes, 4,1). Los de tiempo: 14 OK y 4 saltados, en 36 s (antes, 47).
- Los cinco specs tocados, tres veces: 192 OK y 12 saltados.
- Guardar un resaltado en los 36 PDF de `fixtures` y `corpus`: los 32 que se podían guardar siguen guardándose. De los otros 4, dos piden una contraseña que no se tiene y dos no son PDF legibles.

**Abierto.**
- `pnpm test` y `pnpm test:memoria` completos: los lanza el mantenedor.
- El trabajo nuevo de la CI no se ha ejecutado: hace falta subir los commits.
- Memoria: en reposo queda una variación de unos 9 MB del motor web que la app no controla. El peor caso medido fue +4,1 %, con un límite de +5 %.

## 2026-12-16 — H2, tramo 3: el anexo lleva solo lo que cambia (CA11)

Adobe daba por no válida la firma de `firmado-anotado.pdf`, guardado por la app, aunque lo firmado estaba intacto.

**Hecho.**
- Causas, las dos en lo que escribe PDFium:
  - Pega el anexo al último byte del fichero («%%EOF1 0 obj»).
  - No distingue lo cambiado de lo leído: escribe el catálogo, el árbol de páginas, la fuente y el contenido de la página sin que cambien, y en la página redondea los números (841.89 pasa a 841.89001).
- Motor: `src/engine/annex.ts` rehace el anexo con solo lo que tocaron los cambios (D-02), en una línea nueva y con su propia tabla. La página conserva todo lo suyo menos `/Annots`.
- Un PDF con la tabla dañada conserva en el anexo todo lo que escribe PDFium. Si además tiene objetos comprimidos, no se guarda y se avisa: lo guardado no lo abrirían otros lectores.
- `fixtures/firmado.pdf` termina en «%%EOF» con salto de línea, dentro del `ByteRange`.
- `tools/verify-signature.mjs` comprueba también las líneas de los `%%EOF`, el final del `ByteRange` y los objetos de los anexos.
- El test de CA9 leía a veces la copia antes de que se escribiera: ahora la espera.
- `specs/002-anotar/tasks.md`: D-02 y el fixture firmado (T-16) recogen lo anterior.

**Probado.**
- `pnpm test:rapido`: 301 tests y 1 saltado. `cargo test --lib`: 31. Escritorio, build de release: 15 de 15.
- `guardar.spec.ts`, tres veces en Chromium y Firefox: 51 OK y 9 saltados.
- `firmado-anotado.pdf`: el anexo pasa de 8 objetos a 4 (página, resaltado, apariencia y `Popup`) y de 1.942 a 1.306 B. La firma verifica con el verificador y con OpenSSL.
- Anexo (CA10): 1.307 B con el fixture y 1.021 B con el PDF de 1.000 páginas (antes, 2.226 y 10.555).
- Los PDF del corpus que abren sin contraseña, guardados con el motor y leídos con pdf.js, sin problemas.

**Abierto.**
- Adobe, con `firmado-anotado.pdf`: comprobado después por el mantenedor, sin errores de formato.
- `qpdf --check`: el test está escrito, pero se salta si no hay qpdf, y en este PC no está. Comprobado después una vez con qpdf en WebAssembly, sin errores ni avisos.
- Un PDF con bytes delante de «%PDF-» no se puede guardar: falla con aviso y sin tocar el fichero. Ya pasaba antes.

## 2026-12-14 — H2, tramo 3: guardar

**Hecho.**
- Firma de prueba (T-16):
  - `fixtures/firmado.pdf` y `fixtures/firma-prueba.crt.pem`, generados con node-forge 1.4.4, solo de desarrollo; de su licencia doble (BSD-3-Clause o GPL-2.0) se toma BSD-3-Clause.
  - La clave privada sale de una semilla fija, en memoria, y no se escribe nunca.
  - `tools/verify-signature.mjs` comprueba que la revisión firmada es un prefijo intacto y que la firma CMS verifica.
- Motor (T-17):
  - `saveChanges` guarda desde un documento abierto aparte, con los cambios netos de la sesión (D-02): lo creado y deshecho sin guardar entre medias no llega al fichero.
  - `markSaved` pasa la vista al documento guardado.
  - Un PDF con contraseña se guarda cifrado con la misma. Si no se puede, falla con `encryption` y no se escribe nada.
- Rust (T-18):
  - `write_atomic` escribe un temporal `.<nombre>.pdefinitive-<16 hex>.tmp` junto al destino y lo vuelca a disco. Comprueba el SHA-256 y la marca (tamaño y fecha del último guardado o apertura), y renombra.
  - Fallos: `read_only`, `locked`, `disk_full`, `changed`, `not_allowed` y `other`. En todos, el destino queda intacto y el temporal se borra.
  - Al arrancar, se borran los temporales que quedaron en las carpetas de los recientes.
  - Ganchos de pruebas (D-03): `PDEFINITIVE_SAVE_PAUSE` detiene el guardado tras el temporal o tras renombrar. `PDEFINITIVE_SAVE_AS_DIR` hace que `save_dialog` conteste, sin abrir el diálogo, el nombre propuesto en esa carpeta; lo registra como elegido igual que el diálogo (D-01).
- Plataforma (T-19):
  - Guardar y Guardar como, con la marca.
  - En la web, File System Access: el permiso se pide antes de producir los bytes, se escribe con `createWritable` y, si falla, `abort()`.
  - Sin handle (Firefox, WebKit), se descarga una copia y cuenta como guardado.
- Interfaz (T-20, T-21):
  - Guardar y Guardar como, en el menú y con Ctrl+S y Ctrl+Shift+S.
  - Punto de «Cambios sin guardar» en la pestaña.
  - Un aviso por cada fallo, con su acción: «Guardar como…» o «Descargar una copia».
  - Al cerrar una pestaña o la ventana con cambios, la pregunta (Guardar, No guardar, Cancelar); en la web, además, `beforeunload`.
  - Orden de Rust nueva, `hold_close`: con la pregunta abierta, la ventana no se cierra al acabar el plazo de gracia.
- Caída del Worker con cambios (T-23):
  - Si el fichero sigue como se abrió o se guardó, los cambios de la sesión se aplican otra vez, con su historial y el indicador. Se compara con la orden de Rust nueva `file_mark`.
  - Si cambió fuera, se abre lo que hay y se avisa.
- Comprobaciones del escritorio (T-22, T-24):
  - `tools/desktop-save-checks.mjs`, paso `escritorio-guardar` de la suite (solo Windows; en la CI se salta).
  - «Guardar como» escribe un fichero nuevo con el gancho `PDEFINITIVE_SAVE_AS_DIR`: recorre el camino de producción entero (D-01, `write_atomic`) sin abrir el diálogo real.
  - Cada ruta que llega a `write_atomic` se apunta, y todas tienen que estar en la carpeta temporal de la prueba.
  - Dos versiones anteriores se quitaron. La primera contestaba el diálogo real, que se abre en la última carpeta del usuario (Descargas); no llegó a escribir nada fuera de la carpeta temporal. La segunda sustituía la respuesta por CDP, y solo podía escribir sobre un fichero abierto antes.
- Documentos:
  - D-03 (`specs/000-viabilidad/tasks.md`) suma los ganchos de pruebas de guardar.
  - AGENTS.md cita el paso nuevo de la suite.
  - Ni la spec 002 ni sus tareas cambian.

**Probado.**
- `pnpm test:rapido`: 290 tests. `cargo test --lib`: 31. `cargo clippy -D warnings`: limpio.
- `tests/e2e/guardar.spec.ts`, en Chromium y Firefox (17 OK, 3 saltados): CA8 a CA11, CA13, CA14, CA15, CA17 y CA22, y el recorrido del tramo (T-24) con la comprobación de red. `anotar.spec.ts` y `notas.spec.ts` leen lo guardado con Ctrl+S.
- Escritorio, build de release, 15 de 15 en 32 s:
  - Guardar dos veces, y Guardar como a un fichero nuevo.
  - Fichero bloqueado, de solo lectura y cambiado fuera.
  - Contraseña.
  - El PDF de 1.000 páginas.
  - Caída del Worker con cambios.
  - Cerrar la ventana con tres pestañas con cambios.
  - La app matada tras escribir el temporal y tras renombrar.
  - Toda ruta escrita, dentro de la carpeta temporal.
- Anexo (CA10): 2.226 B con el fixture y 10.555 B con el PDF de 1.000 páginas, igual en la web y en el escritorio.
- Firma (CA11): válida, con 1.918 B añadidos tras la revisión firmada.

**Abierto.**
- `pnpm test` y `pnpm test:memoria`: los lanza el mantenedor.
- A mano, con el material de `.arnes\manual-h2\`:
  - el disco lleno (CA12);
  - en Edge con `pnpm dev`, Ctrl+O con el selector y Ctrl+S en el mismo fichero;
  - Edge y Adobe con `guardado.pdf` y `firmado-anotado.pdf` (T-28).
- WebKit, solo en la CI.

## 2026-12-14 — H2, tramo 2: notas y su editor

**Hecho.**
- Motor (T-11):
  - Una marca puede llevar nota. El texto va en `/Contents`, con un Popup cerrado enlazado en los dos sentidos (`/Popup` y `/Parent`), a la derecha de la marca y dentro de la página. Sin `/T`.
  - Nota suelta: un Text de 20 × 20 pt con `/Name /Comment`, amarillo y con su Popup. Lleva un bocadillo propio en `/AP`, porque PDFium genera un cuadrado con rayas.
  - `updateAnnotation` cambia el color, el texto o los dos.
    - Vaciar la nota de una marca le quita el Popup.
    - Ocultar una anotación oculta también su Popup.
    - La nota de otro lector conserva su `/AP` al editar el texto, y el color de un Text no se cambia.
- Interfaz (T-12 a T-14):
  - Editor de nota: tarjeta de 280 px junto a la anotación, con el punto del color, «Nota · pág. n», el texto, «Ctrl+Intro cierra · Esc descarta» y «Listo». Un clic fuera también aplica.
  - «Nota», con N:
    - en la pastilla de selección, crea el resaltado y abre su nota;
    - en la de la anotación, que queda colores | Nota | Borrar, abre la nota que tiene.
  - «Añadir nota» en el menú y Mayús+N: un clic coloca la nota suelta, Intro la pone en el centro de la zona visible y Esc cancela.
  - Historial:
    - lo escrito al crear la nota entra en el paso que crea la anotación;
    - editar el texto es un paso aparte, que se deshace y se rehace;
    - el cambio neto pasa a ser `edit`, con color y texto.
  - El editor se abre mientras se crea la anotación: el recorrido T-15 encontró que se perdían las primeras letras.
  - Cerrar el editor mete el texto en la cola de la pestaña al momento, aunque la nota aún se esté creando. Antes, un Ctrl+Z en ese intervalo ocultaba la nota y el texto entraba después como otro paso. Lo demuestra `state.test.ts`.
  - El arnés: `history()` y lo guardado que leen los tests esperan a que esa cola quede vacía (`settled()`).
- CI:
  - macOS sale de los pushes y de los PR. Corre con `workflow_dispatch`, con las etiquetas `v*` y los lunes a las 06:00 UTC, en `macos-15`: en la cuenta nueva no recibía máquina y dejaba la CI en rojo. Primero se puso `macos-14`, pero GitHub retiró esa imagen el 2026-11-02 («The configuration 'macos-14-arm64-us-default' is not supported»).
  - Pasada de tiempos. Los tests que miden un tiempo de reloj (etiqueta `@tiempo`: CA4 de teselas, CA7, CA8 y CA1) corren aparte con un solo worker, en local (`tools/suite.mjs`, paso `playwright-tiempos`) y en la CI.
    - El motivo: en la primera suite del tramo, CA4 a 400 % con dpr 1,5 tardó 312 ms con cuatro workers y el recorrido del corpus a la vez. Solo tarda 85–102 ms.
    - No cambia ningún plazo ni umbral. AGENTS.md lo dice en «Suite completa».
- Ni la spec ni `tasks.md` cambian. Sin dependencias nuevas.

**Probado.**
- `pnpm test:rapido`: 256 tests.
- `tests/e2e/notas.spec.ts`, en Chromium y Firefox: CA4, CA5, CA6 (en la vista) y el recorrido del tramo (T-15), con la comprobación de red. `anotar.spec.ts` amplía CA19 con N y Mayús+N.
- Tras separar la pasada de tiempos, tiles, anotar y notas, 5 vueltas en los dos navegadores: 145 OK en paralelo y 30 OK con un worker, sin fallos.
- `pnpm test`: todo OK, en unos 383 s, enchufado.
  - Rápida unos 40 s, build web 2 s, Playwright 190 s (129 OK y 7 saltados), tiempos 47 s (14 OK y 4 saltados), licencias 8 s, build de Tauri 56 s y escritorio 40 s (16/16).
  - Antes, Claude Code paró una pasada por falta de memoria, y otra falló en CA4 (arriba).
- `pnpm test:memoria`, con la integrada: OK, enchufado.

  | Medida | Configuración | Picos 1/2/3 | Reposo 1 / final |
  |---|---|---|---|
  | `test:memoria` | pc, dpr 1,25 | 321 / 298 / 304 | 226 / 223 (−1 %) |
  | `test:memoria` | alta-densidad | 503 / 513 / 499 | 301 / 299 (−1 %) |

- Revisión visual del mantenedor: el editor de nota y la nota suelta, OK.
- La CI del primer push del cierre falló en `notas.spec.ts:103` (Chromium): justo después de «Listo», el historial tenía 1 paso y no 2. El test leía el historial antes de que terminara el cambio encolado. Tras la corrección (arriba), notas y anotar, 5 vueltas en Chromium y Firefox: 140 OK.

**Abierto.**
- Ctrl+S y Ctrl+Mayús+S, en el tramo 3. Lo guardado en los tests sigue siendo el `save` de H0.
- Hasta T-23, si cae el Worker, el historial de la pestaña empieza de cero.
- Ver el job de macOS en `macos-15`, lanzando el workflow a mano.

## 2026-12-11 — H2, tramo 1: marcar, vista Anotaciones y deshacer

**Hecho.**
- Motor (T-04, T-05):
  - Resaltado, Subrayado y Tachado se crean, cambian de color y se ocultan en el Worker, con `/NM`, `/M` y `/AP`, y sin `/T`.
  - Los cuadriláteros salen de las cajas holgadas de PDFium (`FPDFText_GetLooseCharBox`): con la ajustada, el borde izquierdo caía 1,2 pt dentro de la primera letra.
  - El color va con `EPDFAnnot_SetColor` y `EPDFAnnot_GetColor`, porque `FPDFAnnot_SetColor` y `FPDFAnnot_GetColor` fallan si la anotación ya tiene `/AP`.
  - La vista Anotaciones se lee por tramos de 25 páginas en un documento aparte, como la búsqueda.
- Interfaz (T-06 a T-09):
  - Pastilla de selección: Resaltar, Subrayar y Tachar | cinco colores | Copiar, con H, U, X y 1 a 5. «Nota» llega en el tramo 2.
  - Una anotación se selecciona con un clic: contorno de acento y pastilla colores | Borrar. Esc o un clic fuera la deseleccionan; Supr la borra.
  - Tercera vista del panel, virtualizada.
  - Historial por pestaña, con cambios netos: Ctrl+Z, Ctrl+Y y Ctrl+Mayús+Z, y Deshacer y Rehacer en el menú.
  - Tras cada cambio se repintan la página, sus teselas y su miniatura.
  - El color elegido se guarda en los ajustes; al empezar, amarillo.
- Fixtures (T-01): `anotado.pdf` (anotaciones de otro lector, con una nota, un texto libre y un enlace) y `tools/annotated-copy.mjs` (un resaltado con nota en cada página).
- `desktop-checks.mjs` y `measure-desktop.mjs` comparan solo el tipo de cada anotación: T-04 añadió identidad, color y cajas, y la primera pasada de la suite falló ahí.
- `spec.md` y `tasks.md`, en «Cambios posteriores a la aprobación»:
  - los cuatro cambios del arranque del tramo;
  - al cerrarlo, CA8: lo que se crea y se borra sin guardar entre medias no llega nunca al fichero, ni oculto. Lo prueban T-17 y T-20.
- Sin dependencias nuevas.

**Probado.**
- `pnpm test:rapido`: 246 tests.
- `tests/e2e/anotar.spec.ts`, 11 tests en Chromium y Firefox: CA1, CA2 (dos páginas, giro, 300 % con teselas, invertidas), CA3, CA6, CA7, CA19 (atajos del tramo y red), CA22 y el recorrido del tramo.
  - CA7 con el PDF de 1.005 páginas, en la pasada de la suite: 1.005 entradas en 3,2 s, hueco máximo de 83 ms y 18 entradas en el DOM como mucho en Chromium; en Firefox, 3,5 s, 134 ms y 17.
- `pnpm test`: todo OK en 469 s, con el portátil en batería (37 %) y 6,6 GB libres.
  - Rápida 49 s, build web 3 s, Playwright 245 s (135 OK y 11 saltados), licencias 12 s, build de Tauri 84 s, escritorio 73 s (16/16).
  - Antes, una pasada falló en escritorio (las herramientas, arriba) y Claude Code paró otra por falta de memoria.
- `pnpm test:memoria`, con la integrada: OK en 369 s.
  - Empezó en batería (30 %) y acabó enchufado (35 %).
  - Panel del portátil al 125 %, sin monitor externo: pc mide a dpr 1,25. Al cierre de H1 medía a dpr 1, en el monitor, así que esa fila no es comparable.

  | Medida | Configuración | Picos 1/2/3 | Reposo 1 / final |
  |---|---|---|---|
  | `test:memoria` | pc, dpr 1,25 | 321 / 306 / 308 | 236 / 225 (−5 %) |
  | `test:memoria` | alta-densidad | 522 / 516 / 508 | 307 / 305 (−1 %) |

**Abierto.**
- Revisión visual del mantenedor: las dos pastillas, los cinco colores, el contorno, la vista Anotaciones (clara y oscura), y deshacer y rehacer.
- Hasta T-23, si cae el Worker, el historial de la pestaña empieza de cero.
- Ctrl+S y Ctrl+Mayús+S no hacen nada hasta el tramo 3.
- Lo guardado en los tests es el `save` de H0 del documento de la vista, donde lo borrado lleva la marca Hidden. El guardado de verdad llega en el tramo 3.

## 2026-12-10 — H2: spec 002 aprobada y sus tareas

**Hecho.**
- `specs/002-anotar/spec.md`, APROBADA. Recoge lo que decidió el mantenedor:
  - P1: deshacer y rehacer, con el nuevo CA22;
  - P2: cinco colores fijos. Verde, azul y rosa se ajustaron, porque con los primeros azul y rosa tenían la misma luminancia;
  - P3: no se guarda ningún handle;
  - P4: ADR-003 no se divide y pasa a ACEPTADA al cerrar H3;
  - la maqueta, en «Aspecto», y en CA14, ninguna copia descifrada.
- `specs/002-anotar/tasks.md`: cuatro tramos, de T-01 a T-29.
  - Atajos: H, U, X, N, Mayús+N, 1 a 5 y Supr.
  - `node-forge` prevista como dependencia de desarrollo (BSD-3-Clause); no se ha instalado.

Sin código.

**Probado.** `pnpm test:rapido`.

**Abierto.** El tramo 1 de `tasks.md`.

## 2026-12-10 — H2: borrador de la spec 002 (anotar y guardar)

**Hecho.** `specs/002-anotar/spec.md`, en BORRADOR:
- F-09 a F-11, la vista Anotaciones y D-02, con 21 criterios;
- propone un fixture firmado (con `node-forge`, solo de desarrollo, BSD-3-Clause);
- deja abiertas P1 a P4: deshacer, colores, handles de File System Access y ADR-003.

Sin código ni `tasks.md` hasta que se apruebe.

**Probado.** `pnpm test:rapido`.

## 2026-12-10 — CA4: las teselas se piden al parar, contado en fotogramas

**Hecho.**
- CA4 de teselas tardaba 327–330 ms con batería (tope 300), y una vez 405 ms enchufado dentro de la pasada de Playwright. Desglose en Chromium, enchufado, mediana / p95 en ms: retardo hasta pedir teselas 59 / 63 con un worker y 61 / 72 con seis a la vez; render de las teselas en el Worker 41 / 66 y 88 / 156; pintado 7–22. Al parar, el Worker estaba libre en las 56 pasadas.
- La vista cuenta como parada tras 2 fotogramas sin desplazamiento y al menos 25 ms (`tiles.ts`); antes, un plazo fijo de 50 ms. Retardo: 35 / 50 con un worker y 42 / 56 con seis. Con la máquina cargada, el plazo fijo daba paradas falsas en medio de un desplazamiento seguido (1 de 3 pasadas pidió 5 teselas); contando fotogramas, ninguna. Las obsoletas se siguen cancelando. El tope de CA4 sigue en 300 ms.
- `tiles.spec.ts`: test nuevo; durante un desplazamiento seguido no se pide ninguna tesela, y al parar sí.
- `tasks.md` («Teselas de detalle»): la regla nueva y el desglose. `brief.md` §1: la fase 2 es opcional.

**Probado.** Enchufado.
- `tiles.spec` 10 veces seguidas: las 40 medidas de CA4, por debajo de 300 ms (mediana 93, p95 112, máximo 113); el test del desplazamiento seguido, 10/10.
- Obsoletas: tras un salto, en cuanto sale la primera petición, otro salto lejos: 1–2 de las 6 teselas se cancelan (las demás ya estaban pintadas).
- CA5 en alta-densidad con la GPU integrada (`--ca5 --pages 60`): OK; picos 609 / 583 / 674 MB y reposos 351 / 345 (al cierre de H1, 608 / 595 / 639 y 348 / 342).
- `pnpm test`: todo OK en 284 s (rápida 27 s, build web 2 s, Playwright 157 s con 113 OK y 11 saltados, licencias 4 s, build de Tauri 44 s, escritorio 49 s con 16/16).

**Abierto.** Sin medir con batería.

## 2026-12-10 — Brief v1.1: alcance de la v1.0 (decisión del mantenedor)

**Hecho.**
- §1 y §2: el móvil queda fuera del alcance; las fases 2 y 3 pasan a opcionales.
- §6: H5 cierra la v1.0 con imprimir (F-15), idiomas (F-16), accesibilidad (F-17), instaladores sin firma (Windows y Linux; .dmg de macOS con firma ad hoc), la web en GitHub Pages y las cifras de rendimiento y memoria medidas sobre la build de release. H4 (organizar páginas, F-14) pasa a después de la v1.0.
- §8: los instaladores van sin firmar en Windows y en macOS (avisos de SmartScreen y de Gatekeeper).
- La constitución y los ADR no cambian.
- `AGENTS.md`: los commits van sin líneas Co-Authored-By ni Claude-Session.

**Probado.** `pnpm test:rapido`.

**Abierto.** ADR-001 sigue hablando del móvil «más adelante» (los ADR no cambian).

## 2026-12-09 — Migración al seudónimo

**Hecho.**
- Antes de publicar, el proyecto pasa al seudónimo «abroparentesis»: `LICENSE` y `tauri.conf.json` (identifier `io.github.abroparentesis.pdefinitive`; `publisher` y `copyright` en `bundle`). WebView2 guarda ahora sus datos en `%LOCALAPPDATA%\io.github.abroparentesis.pdefinitive\EBWebView`.
- Sin datos personales en lo versionado; el changelog ya no da el modelo de monitor, la RAM ni el correo. Los modelos de GPU pasan a «GPU integrada» y «GPU dedicada», también en `tasks.md`.
- No cambia el comportamiento ni ninguna spec.

**Probado.** `pnpm test:rapido`. La suite completa, sobre la copia sin historial: todo OK salvo CA4 de teselas (330 y 327,5 ms, con tope de 300), con el portátil en batería; el build web es idéntico byte a byte al del código anterior.

**Abierto.** La carpeta de datos del identifier anterior quedó de las pruebas de desarrollo: se puede borrar a mano.

## 2026-12-08 — Cierre de H1: pellizco en Windows, búferes del Worker en reposo y RNF-03 con la GPU integrada

**Hecho.**
- Pellizco del touchpad en el escritorio de Windows (CA4, F-02). El mantenedor lo probó a mano y no hacía nada.
  - Causa: wry pone `IsPinchZoomEnabled` de WebView2 igual que `zoomHotkeysEnabled`, que Tauri deja en false, y WebView2 tiraba el pellizco del touchpad. Medido por CDP: la página no recibía ningún evento; el táctil sí llegaba, como punteros.
  - Corrección: `enable_pinch` (src-tauri) activa solo `IsPinchZoomEnabled`; el zum de WebView2 con teclado y Ctrl+rueda sigue desactivado. En el escritorio, la interfaz cancela Ctrl+rueda fuera del visor y pone `touch-action: pan-x pan-y` en la raíz: el zum de página de WebView2 nunca amplía la interfaz.
  - El pellizco del touchpad sigue a los dedos: un Ctrl+rueda sin la tecla Ctrl pulsada, en píxeles y con menos de 50 px por evento amplía escala × e^(−deltaY/100). Antes, en Chromium, uno de ×1,5 ampliaba un 8 %. Ctrl+rueda con el ratón no cambia. El tope empezó en 10 px y falló en la CI de Linux: con la máquina cargada, Chromium junta eventos del pellizco (deltaY de hasta −11 con la CPU frenada ×6). En el pellizco táctil, el punto bajo los dedos se desviaba hasta 4,8 px de vez en cuando: cada paso partía del desplazamiento redondeado del anterior, y se anclaba con un solo dedo movido. Ahora cada paso parte del desplazamiento exacto y el zum táctil va una vez por fotograma.
  - Tests: unitario en `zoom.test.ts`; `view.spec.ts` pellizca por CDP en Chromium (touchpad y táctil): amplía y el punto bajo los dedos se queda a ± 4 px; `desktop-checks` añade `pellizco` (además, la interfaz no se amplía y en la barra no pasa nada).
- Búferes del Worker en reposo (decisión del mantenedor): tras 1 s sin desplazamiento, el Worker suelta sus búferes para reutilizar y no guarda los que le devuelvan hasta que la vista vuelva a moverse; también al desmontarse la vista. CA5 en alta-densidad con la integrada: reposo final de 393 a 345 MB; en `test:memoria`, de 334 a 301 (alta-densidad) y de 234 a 218 (pc). Los picos y la fluidez no cambian.
- RNF-03 se mide con la GPU integrada (decisión del mantenedor). Con una dedicada, Windows suma a los Private Bytes memoria de la tarjeta (la dedicada y también la compartida) y la cifra no es comparable: con la app vacía, el proceso GPU tiene 193 MB con la NVIDIA frente a 59 con la integrada.
  - `docs/brief.md`: el paréntesis de RNF-03 lo dice.
  - `test:memoria`: pc y alta-densidad, las dos con `--gpu low-power`. Si el PC no tiene integrada, mide con la única que haya y el resumen avisa.
  - `measure-desktop.mjs` conserva `--gpu` y, como diagnóstico, la memoria de vídeo dedicada del árbol y la diferencia, con el pico de cada columna muestra a muestra. Las cifras de la integrada frente a la NVIDIA y por qué no se mide en la dedicada, en `tasks.md` («Memoria en la GPU dedicada»).
- WebKit de Playwright corre solo en la CI de Linux; en local, Chromium y Firefox. La CI anota los tests de cada navegador. `test:memoria` recorre hasta la página 200 del PDF de 1.005 páginas.
- Dependencias nuevas: `webview2-com` 0.39 (MIT) y `windows-core` 0.62 (MIT OR Apache-2.0), de Rust y solo en Windows. Ya estaban en el árbol de Tauri: `Cargo.lock` no añade crates. Ninguna de JS.

**Probado.** Sobre el código del commit. Enchufado; monitor principal 1.920 × 1.080 y panel del portátil al 125 %.
- `pnpm test`: todo OK en 310 s (rápida 28 s, build web 2 s, Playwright 174 s con 112 OK y 10 saltados, licencias 2 s, build de Tauri 52 s, escritorio 51 s con 16/16). Antes, una pasada falló en el test del pellizco táctil (4,48 px de 4 como mucho); corregida la deriva (arriba), el test pasó 24 de 24 veces con 6 workers.
- `pnpm test:memoria`, con la integrada: OK en 369 s.
- CA5 con la integrada: OK.

  | Medida | Configuración | Picos 1/2/3 | Reposo 1 / final |
  |---|---|---|---|
  | `test:memoria` | pc, dpr 1 | 302 / 276 / 282 | 214 / 220 (+3 %) |
  | `test:memoria` | alta-densidad | 551 / 560 / 559 | 302 / 300 (−1 %) |
  | CA5 | pc | 544 / 482 / 505 | 279 / 272 (−2 %) |
  | CA5 | alta-densidad | 608 / 595 / 639 | 348 / 342 (−2 %) |

- Pellizco con el touchpad, a mano, por el mantenedor: funciona.

**Queda abierto.**
- Con la GPU dedicada no se mide RNF-03. Para referencia, la NVIDIA da reposos de 428–587 MB y picos de 769–832 (Private Bytes).
- En CA5 pc, el renderer en reposo varía entre medidas de la misma build: de 107 MB (la de cierre) a 144.
- Pellizco en WebKit (`gesture*`, Mac y Safari): sin cambios y sin probar aquí.

## 2026-12-08 — H1, tramo 3: Buscar, seleccionar, modo noche y robustez (F-04, F-05, F-08, D-04, D-05, P5; T-28 a T-37) y cierre de H1

**Hecho.**
- Ajustes del tramo 2 (decisiones del mantenedor):
  - CA4 escribe la tolerancia de las teselas tal como se comprueba. Va en los cambios posteriores a la aprobación de la spec;
  - «ajustar al ancho» solo se para en el 150 % al abrir; elegido en la lista o en el menú, llena el ancho hasta el 400 %. Hay un test con la ventana ancha (`view.spec.ts`);
  - cierre de Playwright: si no sale 20 s después de que el reporter dé por terminados todos los tests, la suite mata el árbol, lista cada proceso que quedaba con su línea de órdenes y toma el resultado del reporte.
- Búsqueda (F-04), en el Worker, con su barra en la cabecera (`src/engine/text.ts`, `src/ui/search/`):
  - sin acentos, protegiendo la ñ y la Ñ;
  - une los guiones de fin de línea;
  - va por tramos de 25 páginas desde la actual y se puede cancelar;
  - resalta la coincidencia actual en naranja y las demás en amarillo;
  - cada pestaña conserva su búsqueda.

  Cada tramo lee sus páginas en un documento aparte de PDFium, cerrado al acabar: buscando en el documento de la vista, la memoria del motor quedaba troceada (de 38 a 71 MB de WASM).
- Selección y copia (F-05): una capa de texto por página con la selección nativa. El texto copiado lo arma la app, igual en los tres navegadores. La pastilla «Copiar» es oscura y va sobre la selección.
- Modo noche (F-08): Sistema | Claro | Oscuro en el menú, más el interruptor «Invertir páginas». La inversión se hace en el Worker al pintar, también en las teselas y las miniaturas. Los atajos T e I solo funcionan con el foco en el área de lectura. Las dos opciones se guardan en los ajustes.
- Guardado comprobado (D-04):
  - antes del diálogo, el motor comprueba que los bytes abren y se calcula su SHA-256;
  - después, `write_atomic` escribe el temporal, lo vuelca a disco, lo relee y compara el hash antes de renombrar;
  - si algo falla, el destino queda intacto, no queda temporal y la orden da su error propio (`not_a_pdf`, `integrity`).
- Caída del Worker (P5): el motor sabe qué documento estaba en curso. Esa pestaña muestra el aviso; las demás se reabren en su página, su zum y su giro. El gancho de pruebas tiene `killWorker`.
- CA19 (D-05): `tools/linux-check.mjs` maneja la app de escritorio en WSLg por WebDriver (tauri-driver y WebKitWebDriver). Es una comprobación puntual, fuera de la suite.
- Recorrido de CA16 (`tests/e2e/h1.spec.ts`), en Chromium, Firefox y WebKit. Ejecuta cada acción de la tabla de atajos con el suyo (CA14) y falla si alguna queda sin usar. `indice.pdf` tiene ahora, en la página 1, un enlace interno a la 12.
- `desktop-checks.mjs`: `d04-guardado` (CA18) y `caida-worker` (CA21). La página de la app se espera con plazo: el puerto de CDP responde antes de que la WebView2 tenga su página.
- `measure-desktop.mjs`: `--night-search` (lo usa alta-densidad desde este tramo) y `--low-power-gpu` (diagnóstico). `memoria.mjs` falla si el reposo final de alta-densidad pasa de 370 MB.
- ADR-004 pasa a ACEPTADA: CA12 y CA13 pasan (decisión del mantenedor).
- Dependencias nuevas: `sha2` 0.11 (Rust; MIT OR Apache-2.0), que ya estaba en el árbol de Tauri. Ninguna de JS.
- WSL: borrada la copia `~/pdef-ca19`. Quedan Rust (`~/.cargo`), Node 24 y los paquetes de Tauri.

**Probado.** Todo enchufado.
- `pnpm test:rapido`: 209/209. `cargo test`: 20/20 (CA17, CA18 y CA22).
- Búsqueda en el PDF de 1.000 páginas, «dulcinea», 18 coincidencias (primer resultado / total / hueco máximo entre fotogramas):
  - con un solo worker de Playwright: Chromium 50 ms / 0,64 s / 17 ms, Firefox 70 ms / 0,93 s / 17 ms, WebKit 47 ms / 0,94 s / 84 ms;
  - en la pasada completa, con los tres a la vez: 43 ms / 1,27 s / 33 ms, 170 ms / 1,81 s / 38 ms y 26 ms / 1,29 s / 148 ms.
- CA19, en WSL Ubuntu-24.04 (WSLg, WebKitGTK):
  - primera página a 340 ms de abrir (433 ms desde el arranque, 969 ms desde el lanzamiento);
  - las 1.005 páginas recorridas, todas pintadas, con 4 como mucho en el DOM;
  - instancia única: el segundo lanzamiento sale con 0 en 336 ms y deja dos pestañas y un solo proceso;
  - guardado con un Highlight (1.208.612 bytes) y reabierto con la anotación;
  - ningún proceso vivo al terminar.
- `pnpm test`:
  - la primera pasada falló, en 416 s, con 7,6 GB libres. En Firefox, el recorrido de CA16 miró las pestañas antes de que llegara la nueva; ahora espera a que lleguen. Playwright no salió: quedaba vivo el `WebKitWebProcess` de Playwright para Windows. La suite mató el árbol y tomó el resultado del reporte;
  - la segunda falló, en 512 s, con 7,2 GB libres:
    - en WebKit, `search.spec` esperó 180 s a pulsar una pestaña. La página respondía, pero no volvió a componer un fotograma;
    - en el escritorio, `datos-corruptos` buscó la página de la app antes de que existiera. Corregido con la espera;
  - la tercera, con 7,3 GB libres: todo OK en 384 s. Playwright tardó 251 s (162 OK y 18 saltados, sin procesos vivos) y el escritorio pasó 15/15.
- `pnpm test:memoria`, con 7,3 GB libres: FALLO en 547 s, en alta-densidad. Es la GPU dedicada: el monitor externo es la pantalla principal y va conectado a la NVIDIA. La misma build en la integrada (`--low-power-gpu`) pasa. El desglose está en `tasks.md`, «Memoria del tramo 3».

  | Medida | Configuración | Picos 1/2/3 | Reposo 1 / final | Renderer | GPU (reposo final) |
  |---|---|---|---|---|---|
  | `test:memoria` (NVIDIA) | pc, dpr 1 | 335 / 336 / 344 | 278 / 278 (+0 %) | 113 | 107 |
  | `test:memoria` (NVIDIA) | alta-densidad | 751 / 631 / 686 | 462 / 488 (+6 %) | 138 | 292 |
  | `--low-power-gpu` (integrada) | alta-densidad | 543 / 551 / 547 | 331 / 330 (−0,3 %) | 133 | 137 |

**Queda abierto.**
- Memoria: decide el mantenedor qué adaptador mide `test:memoria` con el monitor externo en la NVIDIA. Con la dedicada, alta-densidad no cumple ni los 370 ni los 400 MB, ni el pico de 700, ni el +5 %. El renderer no crece; lo que crece es el proceso GPU.
- WebKit de Playwright para Windows:
  - en una de tres pasadas dejó vivo un `WebKitWebProcess` al cerrar; la suite lo resuelve con el plazo de 20 s;
  - en otra, una página dejó de componer fotogramas.

  Ninguno de los dos se reprodujo al repetir. Pasar WebKit solo a la CI de Linux cambia la spec: lo decide el mantenedor.
- A mano: revisión visual de la búsqueda, la selección y el modo noche; copiar y pegar en otra app (Bloc de notas, Word) en la web y en el escritorio; soltar un PDF desde el Explorador (CA2).
- El guardado incremental tras recorrer las 1.005 páginas casi duplica el fichero (de 612.604 a 1.208.612 bytes): para H2 (F-11).

## 2026-12-07 — H1, tramo 2: Ver y navegar (F-02, F-03; T-16 a T-27)

**Hecho.**
- Spec: CA4 por encima del tope de la base (decisión del arquitecto con el mantenedor), anotado en los cambios posteriores a la aprobación. Como mucho 300 ms después de parar, la zona visible coincide con el render del motor, sin costuras; en Chromium a 300 % y 400 %, con devicePixelRatio 1,5 y 2.
- Motor: pintado con giro y por regiones (`clip`), índice (`outline`) y enlaces con su área (`links`). Fixtures `indice.pdf` y `enlaces.pdf`.
- Zum (`zoom.ts`), con el aspecto de la maqueta:
  - un solo botón con el valor, que abre la lista: ajustar al ancho, ajustar a la página, 50–400 % y un porcentaje escrito (25–400 %);
  - Ctrl++ y Ctrl+−, y Ctrl+rueda anclado en el puntero;
  - pellizco: Ctrl+rueda en Chromium y Firefox, `gesture*` en WebKit y dos punteros en pantalla táctil;
  - ajustar al ancho no pasa del 150 %, tampoco elegido desde la lista.
- Teselas de 1.024 px de dispositivo por encima del tope. Se piden 50 ms después de parar, con margen solo si se seguía desplazando. Las visibles van con prioridad alta y la base baja. Cada tesela es exacta frente al render de su región, y la zona entera queda a ≤ 2 niveles de un render único (PDFium no es invariante a la traslación; `tasks.md`).
- Giro (R, Shift+R y menú), Ir a página en un diálogo (Ctrl+G) y la pastilla «Página n de N». Zum y giro por pestaña; el zum se guarda en recientes.
- Panel lateral de 232 px (F4 y menú), con Miniaturas | Índice: miniaturas virtualizadas (≤ 30 en el DOM) con la actual marcada, y el índice en árbol con teclado.
- Enlaces (T-25):
  - una capa sobre cada página que sigue el zum y el giro;
  - los internos van a su destino;
  - `http`, `https` y `mailto` piden confirmación con la URL completa. Cualquier otro esquema, Launch y JavaScript no se ejecutan nunca;
  - la política de esquemas (`src/platform/external.ts`) es la misma en la web y en el escritorio. En el escritorio se vuelve a comprobar en Rust (`open_external`, con `tauri-plugin-opener`).
- Nada fijo nuevo en la barra salvo el botón de zum, que la spec justifica.
- Memoria (la medida, en `tasks.md`, «Memoria del tramo 2»):
  - el borde y el fondo de cada miniatura son capas de un solo color, como las páginas. Con `outline` y fondo se pintaban encima del lienzo, y cada miniatura sumaba una capa con teselas;
  - con teselas, en reposo la base de las visibles baja a 1 MP: lo nítido son las teselas de la zona visible. Vuelve al tope solo con un desplazamiento seguido de al menos 150 ms. Es la palanca de la consigna; sin ella, CA5 en alta-densidad quedaba en 427 MB de reposo.
- `measure-desktop.mjs`: opciones `--zoom`, `--panel` y `--ca5` (400 %, panel abierto y las 1.005 miniaturas recorridas).
- `desktop-checks.mjs`: `recientes` y `recientes-sin-dialogo` (CA12) a 150 %. Al cerrar se guarda el zum, y al reabrir desde el reciente sigue a 150 % en la misma posición.
- E2E nuevos: `view`, `tiles`, `panel`, `links` y el recorrido `tramo2`. `tabs` cubre CA10 con zum y giro, y `recents`, CA12 a 150 %. CA5 a 400 %: 50 páginas seguidas en Chromium y 15 en Firefox y WebKit.
- Dependencias nuevas (Rust): `tauri-plugin-opener` 2.7.3 (Apache-2.0 OR MIT), `open` 5.4.5, `is-wsl` 0.4.0 e `is-docker` 0.2.0 (MIT). Ninguna de JS.
- WSL: borrada la copia `~/pdef-ci`. Quedan Node 24 (`~/.local/node24`) y el Firefox de Playwright, para CA19.

**Probado.** Todo enchufado.
- `pnpm test:rapido`: 175/175. `cargo test`: `open_external` solo acepta `http`, `https` y `mailto`.
- CA4 por encima del tope (`tiles.spec.ts`, 5 repeticiones de las 4 combinaciones): nítida entre 103 y 196 ms, con el plazo en 300.
- `pnpm test`, con 6,0 GB libres:
  - la primera pasada falló, en 536 s. Los 153 tests de Playwright terminaron (135 OK y 18 saltados, ninguno sin acabar), pero el cierre de los workers se colgó hasta agotar el `globalTimeout` de 420 s;
  - la segunda, con 5,7 GB libres: todo OK en 297 s (Playwright 184 s);
  - la tercera, con 6,1 GB libres, tras pasar CA5 a 50 páginas en Chromium y añadir el zum a CA12 en el escritorio: todo OK en 305 s. Playwright tardó 192 s (135 OK y 18 saltados) y el escritorio pasó 13/13.
- `pnpm test:memoria`, con 5,7 GB libres: OK en 543 s.
- Memoria en MB (reposos a 60 s):

  | Medida | Configuración | Picos 1/2/3 | Reposo 1 / final | Límite |
  |---|---|---|---|---|
  | `test:memoria` | pc | 319 / 288 / 299 | 216 / 217 | pico < 700, reposo < 400 |
  | `test:memoria` | alta-densidad | 530 / 477 / 507 | 323 / 319 | pico < 700, reposo < 400 |
  | CA5 (`--ca5 --pages 60`) | pc | 550 / 479 / 502 | 296 / 289 | pico < 700, reposo < 400 |
  | CA5 (`--ca5 --pages 60`) | alta-densidad | 590 / 569 / 616 | 376 / 370 | pico < 700, reposo < 400 |
  | Panel abierto (`--panel`) | alta-densidad | 570 / 510 / 512 | 355 / 350 | objetivo ≤ 370 |

**Queda abierto.**
- A mano, en el escritorio: el pellizco en un trackpad (CA4), que un enlace externo aceptado se abra en el navegador del sistema (CA7) y la revisión visual del zum y del panel.
- El cuelgue al cerrar los workers de Playwright no se reprodujo aislado (enlaces en WebKit, 4 repeticiones, sale bien). Quedó vivo un `WebKitWebProcess` de una pasada anterior, atascado a medio terminar: `taskkill` no puede con él.
- CA5 en alta-densidad pasa con 30 MB de margen en el reposo (370 frente a 400). Con el panel abierto y a zum de ajustar al ancho, el reposo queda en 350, por debajo del objetivo de 370.
- CA4, zona entera: cada tesela es exacta, pero la zona compuesta se queda a ≤ 2 niveles del render único de toda la zona, no a 0. Es la interpretación de `tasks.md`, porque PDFium no es invariante a la traslación.

## 2026-12-06 — H1, tramo 1: cierre

**Hecho.**
- Regla de crecimiento de `test:memoria` (arquitecto con el mantenedor; `tasks.md`, «Suite y medida»):
  - en cada configuración, recorrido 1, reposo de 60 s, recorridos 2 y 3 y otro reposo de 60 s;
  - falla si el reposo final supera al primero en más de un 5 %, si algún pico llega a 700 MB o si el reposo final llega a 400 MB;
  - se quita la regla que comparaba el pico del tercer recorrido con el del segundo, y los picos siguen en el informe.
- Intermitente de `recientes` (CA12) en el paso «escritorio»:
  - Causa: al cerrar la ventana, `pdefinitive.exe` sale, pero su WebView2 sigue viva. Retuvo el puerto CDP 100–180 ms en las trazas, y en 1 de 10 relanzamientos 4 de sus procesos seguían vivos 4,9 s después. La app relanzada podía encontrarse el puerto 9333 ocupado.
  - Corrección: cada lanzamiento usa un puerto CDP libre distinto (`launch` en `tools/cdp.mjs`). Antes de relanzar, se espera a que salga el árbol entero de la instancia anterior, tanto en `recientes` como en `shutdown`.
- CA10 en Firefox, en Linux (CI):
  - Causa: Firefox no abre otro diálogo de fichero desde un `<input type=file>` cuyo diálogo anterior no avisó de que se cerró. Con Playwright, en Linux, a veces no avisa nunca. Como la app reutilizaba un solo `<input>`, después de eso Ctrl+O ya no abría nada.
  - Corrección: un `<input>` nuevo en cada elección (`src/platform/web.ts`). Nada que ver con Alt+AvPág ni Alt+RePág.
- `measure-edge.mjs` mide también con una vista mayor que la pantalla. Agranda la ventana por Win32 (`SWP_NOSENDCHANGING`) y comprueba con una captura que se pintan los píxeles de dispositivo pedidos. Cada llamada CDP tiene plazo.
- ADR-002 y ADR-007 pasan a ACEPTADA (decisión del mantenedor).

**Probado.**
- `pnpm test`: todo OK en 336 s (Playwright 83 OK y 10 saltados; escritorio 13/13).
- `pnpm test:memoria`: OK en las dos configuraciones, en 555 s. Las dos corrieron con batería.
  - pc: reposos de 228 y 225 MB (−1 %), picos de 322, 289 y 294.
  - alta-densidad: reposos de 394 y 392 MB (0 %), picos de 489, 469 y 500.
  - En las dos, ningún cuadro de más de 50 ms, nítido al parar en ≤ 5 ms y 0 cuadros sin nitidez a 1.200 px/s.
- El paso «escritorio», cinco veces seguidas: 13/13 en las cinco.
- Firefox en Linux (WSL, Playwright 1.65.2), CA1 y CA10 40 veces cada uno: 7 fallos de 80 antes de la corrección y 0 de 80 después. La CI de c36e1ce ya había pasado.
- Referencias (MB; abierto · picos · reposo a 20 s / 60 s):

  | | pc (1.375 × 1.000 px de dispositivo) | alta-densidad (2.880 × 1.800) |
  |---|---|---|
  | App sin documento | 174 · — · 169 / 163 | 191 · — · 181 / 175 |
  | Visor de PDF de Edge | 562 · 1.008 / 1.016 / 993 · 752 / 561 | 783 · 1.262 / 1.167 / 1.159 · 1.106 / 601 |
  | La app (`test:memoria`) | 230 · 322 / 289 / 294 · 224 / 225 | 384 · 489 / 469 / 500 · 392 / 392 |

**Queda abierto.**
- Alta-densidad cumple con poco margen: el reposo queda en 392–394 MB, frente al tope de 400. Lo que queda es base de WebView2 (175), recursos de la GPU (unos 210 en reposo) y lienzos visibles.
- `test:memoria` y la suite de cierre corrieron con batería (decisión del mantenedor). Las medidas anteriores eran enchufado.
- En alta-densidad, Edge pinta 2.880 × 1.800 px, pero su ventana en pantalla es de 2.304 × 1.485. Con `--force-device-scale-factor=2` en una pantalla al 125 %, Edge no reparte el área de cliente por la escala forzada. La superficie de salida de su GPU puede ser menor que la de la app.

## 2026-12-06 — H1, tramo 1: desbloqueo (alta densidad, compositor, referencias de memoria)

**Hecho.**
- La configuración «mac» de `test:memoria` pasa a llamarse «alta-densidad» (tools, `tasks.md`, AGENTS.md). Es WebView2 a escala 2: representa Windows con pantallas 4K o al 200 %, no el Mac, que usa WKWebView y aquí no se mide.
- Búferes reutilizables del Worker (ADR-007): se limitan por bytes, como mucho dos páginas a la escala actual (`src/engine/spare.ts`, con test). Antes eran 4 búferes, hasta 124 MB con escala 2.
- Capas del compositor (`tasks.md`, «Pintado a zum alto»), con el mismo aspecto:
  - el borde fino y el fondo blanco de cada página son capas de un solo color, sin teselas;
  - el anillo de foco del área de lectura son cuatro barras de un solo color.
  Antes, el `outline` de la página se pintaba encima de su lienzo y obligaba a una capa de teselas del tamaño de la página. El fondo y el borde llenaban de teselas el área desplazable, y el anillo de foco añadía otra capa del tamaño de la ventana.
- Referencias de memoria, fuera de la suite:
  - `measure-desktop.mjs --phase empty`, la app sin documento;
  - `tools/measure-edge.mjs`, el visor de PDF de Edge con el mismo PDF, vista, escala y zum.
  `memoryDump` pasa a `cdp.mjs`.
- CI: los fallos de Playwright salen como anotaciones del job (reporter `github`, commit c733964). El log y el informe piden permisos de administrador para descargarse.

**Probado.**
- Memoria en MB, con los argumentos de `test:memoria`. Los tres builds se midieron seguidos y alternados.

  | Build | Configuración | Abierto | Picos 1/2/3 | Reposo 20 s / 60 s | GPU en el pico |
  |---|---|---|---|---|---|
  | d93cd60 | alta-densidad | 511 | 811 / 765 / 764 | 562 / 562 | 579 |
  | solo los búferes | alta-densidad | 519 | 870 / 785 / 863 | 538 / 538 | 637 |
  | esta ronda | alta-densidad | 386 | 524 / 485 / 512 | 393 / 393 | 299 |
  | esta ronda, 2.ª pasada | alta-densidad | 385 | 521 / 520 / 558 | 331 / 330 | 321 |
  | d93cd60 | pc | 248 | 408 / 410 / 412 | 304 / 303 | 220 |
  | solo los búferes | pc | 249 | 402 / 405 / 409 | 297 / 297 | 217 |
  | esta ronda | pc | 220 | 311 / 300 / 300 | 226 / 226 | 117 |

- Volcado de memoria tras el primer recorrido en alta-densidad: las teselas pasan de 269 MB a 0, y las imágenes compartidas de la GPU de 348 a 84. Los lienzos siguen en 59 MB, y los búferes de transferencia entre el renderer y la GPU en 70–90 MB.
- Referencias, a 60 s:
  - la app sin documento ocupa 163 MB (pc) y 175 MB (alta-densidad);
  - Edge, con la vista del PC y zum de 129 %, ocupa 564 MB abierto, 970–1.053 en los picos y 445 en reposo.
  Edge ajusta su ventana a la pantalla y no admite una vista de 2.880 × 1.800. Con la mayor que admite a escala 2 (1.916 × 1.032 px de dispositivo):
  - Edge, a zum de 112 %, ocupa 588 MB abierto, 894–1.055 en los picos y 455 en reposo;
  - la app, en la misma vista, ocupa 305 abierto, 343–372 en los picos y 296 en reposo.
- Fluidez sin cambios: ningún cuadro de más de 50 ms en ninguna configuración; nítido al parar en ≤ 4 ms.
- `pnpm test` completo antes del commit d93cd60, enchufado y con 3,99 GB libres: todo OK salvo el paso «escritorio». Falló `recientes` (CA12) al relanzar, «no se encontró la página de la app», y los tres que dependen de él. El paso pasó 13/13 en dos repeticiones.
- Después de los cambios: `pnpm test:rapido` 114/114, Playwright 83 OK y 10 saltados, comprobaciones de escritorio 13/13.

**Queda abierto.**
- RNF-03 en alta-densidad: picos y reposo ya cumplen (reposo de 330–393 MB, justo por debajo de 400). Falla la regla del tercer recorrido, que supera al segundo en un 6–7 % en las dos pasadas. Va en el mismo sentido que el primero y queda entre un 2 % por debajo y un 7 % por encima de él.
- CI desde d93cd60: falla `tabs.spec.ts` CA10 en Firefox, solo en Linux. Ctrl+O no llega a abrir el diálogo de fichero (180 s). En local pasa 6 de 6; la traza está en el artefacto `playwright-report`.
- `recientes` (CA12) falló una vez al relanzar la app. Hipótesis sin comprobar: la WebView2 de la primera instancia aún tenía abierto el puerto CDP.
- Edge a zum de 150 % no terminó el recorrido de 300 páginas en dos intentos; con 60 páginas sí.

## 2026-12-06 — H1, tramo 1: últimas correcciones (resolución por página, dos configuraciones de memoria, tope de 8,5 MP)

**Hecho.**
- Resolución de cada página montada (`tasks.md`, «Pintado a zum alto»):
  - a resolución completa solo lo visible y, al desplazarse, la página siguiente en ese sentido;
  - el resto, a baja resolución (≤ 1 MP; solo rebaja una página que tenía la completa) o sin lienzo;
  - en reposo (1 s sin desplazamiento), solo lo visible;
  - los pintados de baja resolución esperan en la cola del Worker;
  - `data-resolution` en cada página; test `resolution.spec.ts` en los tres navegadores.
- Ajustar al ancho llega a 150 % (2 px CSS por punto), como dice la spec; antes se quedaba en 112,5 %.
- Tope de la base: 8,5 MP y 4.096 px de lado. Así un A4 a 150 % con escala 2 (2.381 × 3.368 px) y una Carta se pintan 1:1 (spec, CA4). El caso del A4 está en `sharpness.spec.ts`, solo en Chromium y con la escala real: con la emulada, Chromium reescala los lienzos de ancho impar en píxeles de dispositivo.
- `pnpm test:memoria` (`tools/memoria.mjs`) mide dos configuraciones con las mismas reglas:
  - **pc**, la pantalla del PC, con el PDF de 1.005 páginas;
  - **mac**, con escala 2 y un área de cliente de 2.880 × 1.800 px, hasta la página 300.
  `measure-desktop.mjs` mide además el tiempo hasta verse nítido al parar, las páginas a resolución completa en reposo y el desplazamiento a 1.200 px/s.
- Cuelgues de Playwright:
  - `globalTimeout` de 420 s;
  - un reporter que, al agotarse, lista los tests sin terminar en `.arnes/playwright-pendientes.txt`;
  - `suite.mjs` anota los procesos de navegador y del webServer que quedan vivos;
  - `with-timeout.mjs`, antes de matar el árbol, lista sus procesos vivos.
- CI: `actions/checkout@v7`, `actions/setup-node@v7`, `actions/upload-artifact@v7` y `pnpm/action-setup@v6`, todas con Node 24.
- ADR-001, ACEPTADA (decisión del mantenedor).

**Probado.**
- `pnpm test:rapido`: 108/108. `cargo test`: 17/17.
- Memoria con los argumentos de `test:memoria`:
  - **pc** pasa: picos de 410, 398 y 399 MB, reposo a 60 s de 310 MB, ningún cuadro de más de 50 ms;
  - **mac** falla: picos de 821–890 MB y reposo de 612–630 MB, y abierta ya ocupa 512 MB.
  En reposo solo quedan los lienzos visibles (59 MB): el resto es del compositor de WebView2.

**Queda abierto.**
- RNF-03 en la configuración mac. Decide el mantenedor.

## 2026-12-04 — H1, tramo 1: correcciones (camino de los píxeles, tope, medida de memoria, CA20)

**Hecho.**
- Camino de los píxeles (RNF-02, ADR-007, PROPUESTA): el Worker devuelve los píxeles en un `ArrayBuffer` transferido, la interfaz hace un solo `putImageData` y devuelve el búfer al Worker, que lo reutiliza. Dos copias por página en lugar de cuatro; ya no hay `ImageBitmap` en la app. ADR-002 lleva la nota «punto sustituido por ADR-007».
- Tope de la base (CA4, `tasks.md`): 8 MP y 4.096 px de lado. Ajustar al ancho (hasta 150 %) no lo alcanza con `devicePixelRatio` de hasta 2 en A4 ni en Carta.
- Medida de memoria fuera de la suite: `pnpm test:memoria` (solo Windows). Tres recorridos (ida, vuelta e ida); falla si algún pico llega a 700 MB, si el reposo a 60 s llega a 400 MB o si el pico del tercero supera al del segundo en más de un 5 %. Sale la regla del 10 %. El paso «escritorio» de `pnpm test` queda en `desktop-checks.mjs --write`. AGENTS.md: línea de la suite y `pnpm test:memoria` al cerrar cada funcionalidad.
- CA20, recortes de Playwright: `devicePixelRatio` 1,5 en los tres navegadores y 1 y 2 solo en Chromium; el recorrido del PDF de 1.005 páginas entero en Chromium y las primeras 200 páginas en Firefox y WebKit; workers según la memoria libre (uno por GB, hasta los núcleos físicos).
- CI: el job de Playwright corre en `mcr.microsoft.com/playwright` con la versión de `@playwright/test`, sin instalar navegadores, y con `--init` (commit 301636a): sin un PID 1 que recoja los huérfanos, los procesos que mata `with-timeout` se quedaban zombis en el contenedor y su test fallaba. El job pasa de 43 min a 2 min 11 s.
- `rust-version = "1.98"`, la de `rust-toolchain.toml`.
- Herramientas: `measure-desktop.mjs` anota la fluidez de cada recorrido (cuadros, tareas largas, tiempo de las llamadas de píxeles) y admite `--scale` (escala forzada en la WebView2) y `--window` (tamaño de la ventana en píxeles físicos).

**Probado.**
- Camino de los píxeles, `devicePixelRatio` 1,25, dos o tres pasadas de cada camino con la medida nueva: con `ImageBitmap`, pico de 367–377 MB y 44–48 s de llamadas de píxeles en el hilo principal; con el búfer devuelto, 363–384 MB y 4,5–4,9 s, sin cuadros de más de 50 ms. Sin devolver el búfer, 580–589 MB y hasta 40 cuadros de más de 50 ms.
- Tope con `devicePixelRatio` 2 y la ventana del tamaño de la pantalla (lienzo de 4,2 MP): reposo a 60 s de 392 MB con 8 MP y de 397 MB con 4 MP. El tope no mueve la memoria.
- Playwright tras los recortes: 79 pasan y 8 se saltan, en 121 s con 2 workers y en 103 s con 4 (antes, 376 s).
- `pnpm test:rapido`: 104/104. `cargo test`: 17/17.
- `pnpm test:memoria`, tres pasadas seguidas: picos de 373–376 MB, reposo a 60 s de 278–282 MB, el tercer recorrido entre un 5,6 % y un 8,8 % por debajo del segundo; ningún cuadro de más de 50 ms.
- Validación final, con el portátil a batería: `pnpm test` completo en 315 s, todo OK; `pnpm test:memoria` OK (picos 349/380/357 MB, reposo 286 MB). Antes, una pasada de `pnpm test` falló: Playwright terminó los 87 tests en unos 2,5 min, pero no salió y el plazo de 480 s lo cortó. Una de `pnpm test:memoria` la cortó la suspensión del portátil.

**Queda abierto.**
- Playwright no salió una vez al terminar los tests (sin error en el log). No se repitió en las otras cuatro pasadas; causa sin identificar.
- RNF-03 con `devicePixelRatio` 2 y ventana grande: la memoria crece con los píxeles físicos de la ventana, no con el tope. A pantalla completa (1.920 × 1.020) el reposo queda en 392–397 MB, a menos de 10 MB del límite. Con una ventana mayor que la pantalla (2.382 × 1.228) llega a 449 MB y falla. CA5 (tramo 2) mide a zum máximo donde Windows abre la ventana. Decide el mantenedor si RNF-03 fija el tamaño de la ventana o si hay que bajar la memoria por ventana.

## 2026-12-04 — H1, tramo 1: correcciones (nitidez, RNF-03, F-07)

**Hecho.**
- Nitidez (CA4):
  - la maquetación va en píxeles de dispositivo enteros: cada página cae en píxel entero y su caja mide exactamente el mapa de bits, que el navegador pinta 1:1. Antes, `left: 50%` con `translateX(-50%)` la dejaba en medio píxel, y con escala fraccionaria la caja CSS no era un número entero de píxeles;
  - se vuelve a pintar al cambiar `devicePixelRatio` (otra pantalla, otra escala de Windows). Antes, al llevar la ventana a la pantalla de 125 %, la página de 100 % se veía ampliada;
  - spec, CA4: lienzo = CSS × `devicePixelRatio` (± 1) y contenido idéntico al render del motor con 1, 1,5 y 2.
- RNF-03: el lienzo se rellena con `putImageData` en lugar de `bitmaprenderer`: la caché de imágenes de la GPU retenía unos 250 MB. Además, un lienzo de trabajo por página y sin copia intermedia en el Worker.
- F-07: mismo `/ID` en otra ruta. Si la antigua ya no existe, es un fichero movido (sustituye la entrada y hereda la posición); si existe, es una copia (quedan las dos). Orden `recent_exists` en Rust, solo para recientes.
- `rust-version = "1.94"` (lo que piden tauri-plugin-dialog 2.9 y tauri-plugin-fs 2.8); `tauri-plugin-single-instance = "2"`.
- D-03 ampliada: `PDEFINITIVE_DATA_DIR` tampoco debe existir en el binario publicado.
- Herramientas:
  - `measure-desktop.mjs` mide donde Windows abre la ventana (`--sharpest` la lleva a la pantalla de mayor escala) y anota la duración de los cuadros del recorrido;
  - `desktop-checks.mjs` suma `nitidez-otra-pantalla` (CA4), `mismo-id-copia` y `mismo-id-movido` (F-07).

**Probado.**
- Nitidez, en la app de release a 1,25: diferencia media con el render del motor 0 (antes 1,97 abierta allí y peor arrastrada a esa pantalla). En Playwright, CA4 pasa en Chromium, Firefox y WebKit; con la escala real de Windows (125 % y 150 %), la captura de pantalla es idéntica al render del motor.
- A/B con `devicePixelRatio` 1,25, dos pasadas de cada build: pico de 631–641 MB (c5e729c), 662–664 MB (cd121d1) y 413–423 MB (actual, antes de quitar la copia del Worker).
- `pnpm test:rapido`: 102/102. `cargo test`: 17/17. `cargo fmt --check`: limpio.
- Comprobaciones de escritorio: 13/13 en cada pasada.

**Queda abierto.**
- RNF-03, regla «pico de la vuelta ≤ pico de la ida + 10 %» de `measure-desktop.mjs`. Falla aunque el pico ha bajado a 334–392 MB:
  - el proceso GPU sube unos 40 MB una sola vez, en la primera vuelta, y luego se queda;
  - con cuatro recorridos seguidos, los picos son de 335 a 403 MB, sin crecer de un recorrido al siguiente;
  - el 10 % de 335 MB son 33 MB.
  Decide el mantenedor si la regla cambia; no se ha tocado.

## 2026-12-03 — H1, tramo 1: abrir, pestañas y recientes (spec 001, T-01 a T-15)

**Hecho.**
- Spec y tareas (cambios tras aprobarla, del arquitecto con el mantenedor):
  - F-04 y CA8: la ñ es letra propia, y la normalización la protege antes de quitar las marcas combinantes;
  - «Aspecto» y T-10: raya superior de 2 px de acento en la pestaña activa, con ≥ 3:1 frente a la barra (T-08 lo comprueba).
- Firefox en Playwright, local y CI (T-01).
- `tools/cdp.mjs`, sacado de `measure-desktop.mjs`, y `tools/desktop-checks.mjs`: 10 comprobaciones con nombre, en el paso «escritorio» de la suite detrás de la medida (T-02).
- Fixture `contrasena.pdf` (AES-128, /ID fijo); el motor recibe la contraseña y lee el `/ID` con `fileId` (T-03, T-04).
- Rust (T-05, T-06):
  - rutas permitidas (D-01 ampliada a la lectura);
  - diálogos de abrir y guardar como órdenes de Rust;
  - recientes y ajustes en JSON v1 en la carpeta de datos (`PDEFINITIVE_DATA_DIR` la cambia para las pruebas);
  - instancia única;
  - guardado de la posición al cerrar la ventana.
- `Platform` de H1 (T-07):
  - web: IndexedDB, `DataTransfer`;
  - escritorio: órdenes de Rust y el evento `open-request`;
  - fuera, el paquete npm `@tauri-apps/plugin-dialog`.
- Interfaz (T-08 a T-14):
  - tokens de tema y su test de contraste, y tabla única de atajos;
  - barra de 40 px con pestañas y menú, pantalla vacía con zona de soltar y recientes;
  - diálogo de contraseña;
  - posición por pestaña y en recientes, y un fallo que se queda en su pestaña.
- Dos fallos encontrados por los tests:
  - el visor perdía la posición si se cambiaba de pestaña antes del siguiente fotograma;
  - en una ventana estrecha, la posición restaurada se desplazaba al aparecer la barra de desplazamiento. Ahora la vista conserva su sitio en el documento cuando cambia el ancho.

**Probado.**
- `pnpm test:rapido`: 88/88. `cargo test`: 16/16. `cargo fmt --check`: limpio.
- Playwright: 72/72 (Chromium, Firefox y WebKit, con corpus), dentro de la suite completa.
- Comprobaciones de escritorio: 10/10.
- `pnpm test` completo: 471 s. Falla el paso «escritorio» por RNF-03 (pico 700 MB; el límite es < 700).
  - Repetida una vez, la medida da un pico de 666 MB.
  - Los picos de H1 quedan unos 35 MB por encima de los de H0 (633–663 MB), todo en el proceso GPU; el reposo a 60 s no cambia (237–240 MB).

**Queda abierto.**
- RNF-03: el margen del pico casi ha desaparecido, y la causa no se ha encontrado. CA5 (tramo 2) mide además con miniaturas y zum máximo.
- A mano: soltar un PDF desde el Explorador de Windows (CA2) y revisión visual de la barra, el menú, la pantalla vacía y el diálogo.
- `Cargo.toml` declara `rust-version = "1.85"`, pero Tauri 2.13 ya pide 1.92 y el plugin de diálogo 1.94.

## 2026-12-03 — H0: cierre (spec 000)

**Hecho.**
- Primer push a origin, con el mismo autor en todos los commits: el historial se reescribió antes de publicarlo.
- `AGENTS.md`: la línea de la suite completa nombra el paso de medida de escritorio (solo Windows; en la CI se salta).
- `docs/adr.md`: la segunda línea del encabezado dice que una ADR PROPUESTA pasa a ACEPTADA cuando se confirma sobre la app que corre, en H0 o en la funcionalidad que la implementa. No cambia ningún estado ni ningún ADR.
- `tasks.md`, deuda D-04 (antes de H2): ADR-003 pide comprobar que el resultado abre antes de renombrar, y el guardado de escritorio no lo hace.

**Probado.**
- `pnpm test:rapido`: 35/35.
- CI, run 47132477796 (commit `d398bbb`):
  - en verde: suite rápida + Playwright (Ubuntu), licencias, Tauri Ubuntu y Tauri Windows;
  - Tauri macOS, cancelado sin llegar a ejecutar ningún paso: GitHub no encontró runner («The job was not acquired by Runner of type hosted even after multiple attempts», con aviso de falta de capacidad en macOS arm64);
  - `ci.yml` no cambia: el push de este commit relanza la CI.

## 2026-12-03 — H0: comentarios en español, rutas de las ADR, `Unknown(n)` y RNF-03 con 2.010 páginas (spec 000)

**Hecho.**
- `AGENTS.md`: los comentarios del código van en español. La regla está junto a la de identificadores en inglés y la de documentación en español.
- `docs/adr.md`: rutas y nombres del renombrado en ADR-001, ADR-002 y ADR-004, sin cambiar ningún estado, decisión ni texto:
  - `src/motor/` pasa a `src/engine/`;
  - `src/plataforma/` pasa a `src/platform/`;
  - `Plataforma` pasa a `Platform`.
- Valores de datos en inglés:
  - `core.ts`: el subtipo de una anotación que no está en la tabla de PDFium pasa de `Desconocido(n)` a `Unknown(n)` (`subtypeName`, con test). No llega a la interfaz.
  - Nombres y datos de prueba: `copy á.pdf` (measure-desktop), `document á.pdf` y las carpetas temporales de `cargo test`, `varias-paginas-annotated.pdf` (e2e), `some-library` y `text` (vitest).
  - Salidas en `.arnes/`: `h0-figures.jsonl` (antes `h0-cifras.jsonl`) y `h0-desktop-<mode>.json` (antes `h0-escritorio-<mode>.json`).
  - Se mantienen:
    - los mensajes de error y de consola, porque son textos, no datos;
    - `.arnes\h0-anotado.pdf`, que cita CA3 en `spec.md`;
    - los scripts de `package.json` y los pasos de la suite, que son órdenes que se escriben a mano (`test:rapido`, «escritorio»);
    - los nombres de los fixtures y del corpus.
- `tools/double-pdf.mjs` (pdf-lib, ya dependencia de desarrollo): concatena un PDF consigo mismo.
  - Genera `corpus/derivado/pdf-cervantes-mil-paginas-x2.pdf`, de 2.010 páginas, fuera de git.
  - Mantiene la estructura del original (tabla xref clásica, sin flujos de objetos), así que pesa el doble: 1.204 KB frente a 598 KB.
  - Es una medida puntual: no forma parte de la suite.

**Probado.**
- `pnpm test:rapido`: 35/35.
- `pnpm test` completo en verde (357 s): Playwright 20/20, licencias OK y «escritorio» OK (abierto 232 MB, pico 629 MB, reposo a 60 s 231 MB).
- `cargo test`: 4/4.
- RNF-03, «no crece con el tamaño del documento»: una medida en release de cada PDF, con el mismo recorrido de ida y vuelta (MB, Private Bytes del árbol):

  | PDF | Abierto | Pico ida | Pico vuelta | Reposo 20 s | Reposo 60 s |
  |---|---|---|---|---|---|
  | 1.005 páginas | 238 | 633 | 630 | 526 | 237 |
  | 2.010 páginas | 231 | 663 | 630 | 528 | 236 |

  - Cumple. El pico con 2.010 páginas supera al de 1.005 en un 4,7 % (límite: 10 %), y el reposo a 60 s se queda en 236 MB (límite: 400 MB).
  - El exceso es un pico en los primeros 8 s de la ida. En la segunda mitad de la ida el máximo es 627 MB, y en la vuelta, 630 MB.
  - En los dos recorridos, nunca hay más de 4 páginas en el DOM.

**Abierto.**
- CA6: origin sigue vacío (sin ramas y sin runs de Actions), así que la CI no se ha ejecutado nunca.

## 2026-12-03 — H0: identificadores de código en inglés (AGENTS.md)

**Hecho.** Solo renombrar: ni la lógica ni el comportamiento cambian.
- Directorios y ficheros:
  - `src/motor/` → `src/engine/` (`motor.ts` → `engine.ts`, `nucleo.ts` → `core.ts`, `protocolo.ts` → `protocol.ts`).
  - `src/plataforma/` → `src/platform/` (`plataforma.ts` → `platform.ts`).
  - `src/ui/visor/` → `src/ui/viewer/` (`Visor.svelte` → `Viewer.svelte`, `Pagina.svelte` → `Page.svelte`, `disposicion.ts` → `layout.ts`).
  - `src/ui/marcas.ts` → `marks.ts`; `i18n/catalogos.ts` → `catalogs.ts`.
  - En `tools/`: `con-plazo.mjs` → `with-timeout.mjs`, `genera-fixtures.mjs` → `generate-fixtures.mjs`, `licencias.mjs` → `licenses.mjs`, `mide-escritorio.mjs` → `measure-desktop.mjs`.
  - En `tests/e2e/`: `abrir`, `anotar`, `corrupto` y `red` pasan a `open`, `annotate`, `corrupt` y `network`.
- Tipos, funciones, variables y nombres de tests, también en Rust (`src-tauri/src/lib.rs`).
- Órdenes de Tauri y cabecera:
  - `leer_fichero`, `escribir_atomico` y `fichero_de_arranque` pasan a `read_file`, `write_atomic` y `startup_file`.
  - La cabecera `x-ruta` pasa a ser `x-path`.
  - Los códigos de error de escritura pasan a `read_only`, `locked`, `permission_denied` y `other`.
- Códigos de error del motor: `format`, `password`, `security`, `document`, `page`, `operation`, `cancelled`, `engine_crashed` y `unknown`.
- Atributos y clases del DOM: `data-page`, `data-state="painted"`, `.viewer`.
- Marcas de `performance`: `pdefinitive:open→first-page`, `pdefinitive:first-page` y `pdefinitive:engine-ready`.
- Claves i18n (`toolbar.open`, `error.format`…) y sus marcadores (`{name}`, `{number}`). Los textos no cambian.
- Gancho de pruebas: `?harness` y `window.__harness = { engine, platform, docId }`.
- Opciones de las herramientas:
  - `with-timeout.mjs`: `--output`.
  - `measure-desktop.mjs`: `--mode`, `--phase all|performance|write`, `--dump` y `--output`.
  - `licenses.mjs`: `--all`.
- Se mantienen:
  - los comentarios, los mensajes y los textos de interfaz, en español;
  - los nombres de los scripts de `package.json` (`test:rapido`, `licencias`, `fixtures`), los pasos de la suite y los ficheros que se generan en `.arnes/`;
  - los nombres de los fixtures.
- `AGENTS.md` y `tasks.md`: rutas y nombres actualizados.

**Probado.** `pnpm test:rapido` 34/34. `pnpm test` completo con «escritorio». `cargo test` 4/4. El generador de fixtures renombrado produce los mismos bytes.

## 2026-12-03 — H0: RNF-03 redactado y medido, ADR-006 aceptada, identifier nuevo (spec 000)

**Hecho.**
- ADR-006 (Unicode-3.0) pasa a ACEPTADA.
- RNF-03 redactado de nuevo en `brief.md`: < 400 MB en reposo, 60 s después de la última interacción, con picos de la caché del motor web acotados (< 700 MB) y que no crecen.
- `mide-escritorio.mjs` recorre el PDF de 1.005 páginas de ida y de vuelta. Falla si el reposo a 60 s llega a 400 MB, si algún pico llega a 700 MB o si el pico de la vuelta supera al de la ida en más de un 10 %. Sin `corpus/`, la fase de rendimiento se salta.
- `pnpm test` tiene un paso más, «escritorio» (plazo 420 s), que solo corre en Windows y se salta en la CI.
- El identifier de la app pasa de `org.pdefinitive.lector` a `io.github.abroparentesis.pdefinitive`. WebView2 guarda sus datos en `%LOCALAPPDATA%\io.github.abroparentesis.pdefinitive\EBWebView`, y `mide-escritorio.mjs` lo comprueba en la app que corre. No hay nada publicado, así que no se migran datos.
- Deuda D-03: el gancho de pruebas fuera del binario publicado, antes de H5.

**Probado.**
- `pnpm test` completo en verde, con «escritorio» (353 s).
- RNF-03 en release: abierto 240 MB, pico de la ida 631 MB, pico de la vuelta 625 MB (−1 %), reposo a 20 s 521 MB, reposo a 60 s 235 MB.
- `cargo test` 4/4.

**Abierto.**
- CA6: origin no tiene commits, así que no hay ningún run, y `gh` no está instalado. Se comprueba tras el push.
- RNF-03 «no crece con el tamaño del documento»: no se mide, porque solo hay un PDF grande en el corpus.
- La carpeta de datos antigua (`%LOCALAPPDATA%\org.pdefinitive.lector`) quedó de las pruebas de desarrollo. Se puede borrar a mano.

## 2026-12-03 — H0: cierre de CA3, CA5 y CA7; memoria del escritorio (spec 000)

**Hecho.**
- ADR-006 (PROPUESTA): admite Unicode-3.0. `tools/licencias.mjs` la acepta y evalúa AND/OR completos.
- `pnpm-workspace.yaml` con `minimumReleaseAge: 1440` explícito y estricto, sin exclusiones. El valor por defecto de pnpm 12 es el mismo, pero no estricto: añadía en silencio las versiones jóvenes a `minimumReleaseAgeExclude`.
- Escritura atómica en Rust con códigos de error (`solo_lectura`, `bloqueado`, `sin_permiso`, `otro`), que llegan a TypeScript como `ErrorEscritura`.
- `mide-escritorio.mjs` tiene dos fases. Rendimiento: reposo a 20 s y a 60 s, y volcado `memory-infra` opcional. Escritura: CA3 y CA5 en la app de release, por CDP.
- Al desmontar una página, el lienzo se vacía (0×0) y se cierra todo bitmap pendiente.

**Probado.**
- `pnpm test:rapido` 34/34. `pnpm test` completo en verde (149 s; Playwright 20/20; licencias OK). `cargo test` 4/4: fallo simulado entre el temporal y el renombrado, solo lectura y bloqueado.
- CA3 en escritorio: guardado por `Plataforma.guardarComo` → IPC → Rust. El prefijo original queda intacto, no quedan temporales, pdf.js lee el Highlight y la app lo ve al reabrir. Solo se sustituye la respuesta del diálogo nativo.
- CA5 en escritorio: 32 peticiones al abrir, recorrer, anotar, guardar y reabrir, todas a `tauri.localhost` o `ipc.localhost` (también las del Worker).
- RNF-03, dos intentos sin éxito:
  - Higiene del lienzo: sin efecto.
  - Bitmaps en la GPU (OffscreenCanvas): peor, con un pico de 1,5 GB y sin liberar; revertido.
  - Del pico, ~254 MB son la caché de imágenes de Chromium (`gpu/transfer_cache`) y el resto, imágenes compartidas de las teselas. Chromium la purga sola: a los 60 s de reposo, 237 MB.

**Abierto.**
- RNF-03: pico de 633 MB y 537 MB a los 20 s tras recorrer deprisa; 237 MB a los 60 s. Decide el mantenedor.
- CA6 sin ejecutar: no hay commit ni push, y `gh` no está instalado.
- Deuda D-01 (`x-ruta`) y D-02 (guardado desde un documento aparte, con un PDF firmado como criterio), en `specs/000-viabilidad/tasks.md`.

## 2026-12-02 — H0: viabilidad y esqueleto (spec 000)

**Hecho.** Esqueleto Tauri 2 + Svelte 5 + TypeScript + Vite + pnpm. Motor en un Worker con `@embedpdf/pdfium` (abrir, tamaños, pintar a `ImageBitmap` con cancelación, Highlight con apariencia generada, leer anotaciones, guardado incremental, cerrar; reinicio del Worker si muere). `Plataforma` con `web.ts` y `tauri.ts` (abrir, guardar como, fichero de arranque por argumento; el resto declarado). Visor con desplazamiento continuo virtualizado e i18n es/en. Rust mínimo: leer, escritura atómica y fichero de arranque. CSP sin orígenes remotos en web y escritorio. `tools/`: fixtures (pdf-lib), `con-plazo.mjs`, licencias (ADR-005), `suite.mjs`, `mide-escritorio.mjs`. Workflow de GitHub Actions.

**Probado.** `pnpm test:rapido` 29/29 (18 s). Playwright sobre el build web, Chromium y WebKit: 20/20 (1,5 min). `cargo test` 1/1. `pnpm tauri build --no-bundle` y `pnpm tauri dev` arrancan y abren fixtures y el PDF de 1.005 páginas por argumento.
- Primera página, PDF de 1.005 páginas: Chromium 62–87 ms, WebKit 101–150 ms, escritorio (release) 150–161 ms; en frío, nada más arrancar, ≤ 313 ms.
- Recorrido completo: las 1.005 páginas pasan por el DOM y nunca hay más de 4 a la vez (Chromium, WebKit y escritorio).
- Memoria del escritorio (Private Bytes del árbol): 230–239 MB con el PDF abierto; 582–631 MB tras recorrerlo entero deprisa, 527 MB en reposo. El exceso está en el proceso GPU de WebView2 (≈ 390 MB, meseta, no fuga).
- La sombra (`box-shadow`) de las páginas triplicaba el coste de cada cuadro en WebKit: retirada.
- `svelte` 5.59.1 y `vite` 8.4.0, no las del mismo día: la política de antigüedad mínima de pnpm las rechazaba y no se le han puesto excepciones.

**Abierto.**
- CA7 falla: 19 crates del árbol de Tauri (ICU4X vía `url`, y `unicode-ident`) son Unicode-3.0, que ADR-005 no admite. Necesita decisión (ADR nueva).
- CA6 sin ejecutar: no hay push.
- RNF-03: el objetivo de 400 MB se cumple con el PDF abierto, no tras recorrerlo entero (GPU de WebView2).
- El guardado incremental de PDFium reescribe todo objeto que haya leído: tras recorrer el PDF de 1.005 páginas, el anexo es el 97 % del original. A resolver en H2 (documento de edición aparte) y a comprobar con un PDF firmado.
- `.arnes\h0-anotado.pdf`: falta abrirlo en Edge (mantenedor).
