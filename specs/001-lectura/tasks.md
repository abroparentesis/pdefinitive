# 001 — Tareas

**Cómo se trabaja:**
- Tests primero: cada tarea empieza por el test que la demuestra, y ese test falla antes de implementarla.
- Cada tarea cierra con `pnpm test:rapido` al 100 %.
- Los pasos largos (Playwright, `tauri build`, comprobaciones y medidas de escritorio) se lanzan sueltos y con plazo (`tools/with-timeout.mjs`).
- Tres tramos. Cada uno cierra con su recorrido de extremo a extremo y su REPORTE, y Claude Code para ahí. `pnpm test` completo lo lanza el mantenedor (AGENTS.md).

**Abreviaturas:**
- **E2E-web:** Playwright sobre el build web, en Chromium, Firefox y WebKit.
- **E2E-escritorio:** comprobaciones por CDP sobre la app de Windows (`tools/desktop-checks.mjs`, T-02).

## Decisiones

### Atajos
Esta tabla es la fuente única de atajos: la interfaz, el menú y los tests la leen de `src/ui/shortcuts.ts`.

| Acción | Escritorio (Windows, Linux) | Web | Dónde actúa |
|---|---|---|---|
| Abrir | Ctrl+O | Ctrl+O | Toda la app |
| Cerrar pestaña | Ctrl+W | Alt+W | Toda la app |
| Pestaña siguiente / anterior | Ctrl+Tab / Ctrl+Shift+Tab | Alt+AvPág / Alt+RePág | Toda la app |
| Buscar | Ctrl+F | Ctrl+F | Toda la app |
| Coincidencia siguiente / anterior | Enter o F3 / Shift+Enter o Shift+F3 | igual | Enter, en el campo; F3, en toda la app |
| Cerrar la búsqueda | Esc | Esc | Campo de búsqueda |
| Zum más / menos | Ctrl++ (también Ctrl+= y el + del teclado numérico) / Ctrl+− | igual | Toda la app |
| Zum con la rueda | Ctrl+rueda | igual | Área de lectura |
| Ir a página | Ctrl+G | Ctrl+G | Toda la app |
| Panel lateral | F4 | F4 | Toda la app |
| **Girar a la derecha / a la izquierda** | **R / Shift+R** | igual | Área de lectura con el foco |
| **Tema: alternar claro y oscuro** | **T** | igual | Área de lectura con el foco |
| **Invertir páginas** | **I** | igual | Área de lectura con el foco |
| Copiar | Ctrl+C | Ctrl+C | Con texto seleccionado |

**Girar, tema e invertir** son atajos de una sola tecla, sin modificador. Así no chocan con ningún atajo de navegador ni de sistema, y es el mismo criterio de PDF.js para girar (R / Shift+R).
- Solo actúan con el foco en el área de lectura, nunca en un campo de texto ni en un diálogo. Es lo que pide WCAG 2.1.4 para los atajos de un carácter.
- Al abrir un documento, el foco va al área de lectura.
- El tema, desde Sistema, pasa al contrario del que se ve.
- H2 no puede reutilizar R, T ni I.

**Otras reglas:**
- En macOS, ⌘ ocupa el lugar de Ctrl. Sin un Mac no se ejerce.
- Ctrl+F, F3 y Ctrl+G son los atajos de búsqueda del navegador. La app los toma a propósito: su búsqueda sustituye a la del navegador, que no ve el texto pintado en canvas.

**Test de choques (`src/ui/shortcuts.test.ts`).** Falla si dos acciones comparten atajo o si un atajo está en la lista de reservados:
- recargar y navegar: Ctrl+R, Ctrl+Shift+R, F5, Ctrl+F5, Alt+← y Alt+→;
- ventanas y pestañas del navegador: Ctrl+T, Ctrl+Shift+T, Ctrl+N, Ctrl+Shift+N, Ctrl+Shift+P, Ctrl+Shift+W, Ctrl+AvPág, Ctrl+RePág y Ctrl+1 a Ctrl+9; en la web, además, Ctrl+W, Ctrl+Tab y Ctrl+Shift+Tab;
- otras funciones del navegador: Ctrl+D, Ctrl+Shift+D, Ctrl+L, Alt+D, Ctrl+K, Ctrl+E, Ctrl+H, Ctrl+J, Ctrl+U, Ctrl+Shift+B, Ctrl+Shift+Supr;
- reservados para funcionalidades futuras: Ctrl+P (imprimir, también reservado para F-15), Ctrl+S (F-11), Ctrl+Z, Ctrl+Y y Ctrl+Shift+Z (deshacer en H2);
- herramientas de desarrollo: Ctrl+Shift+I, J, C, K, M y E;
- sistema operativo: Ctrl+Shift+Q y Ctrl+Shift+U (entrada Unicode de GTK), Alt+F4, F1, F6, F7, F10, F11 y F12;
- cualquier Ctrl+Alt+tecla, por dos motivos:
  - es AltGr en el teclado español;
  - Ctrl+Alt+flechas gira la pantalla con algunos controladores de Intel y cambia de escritorio en GNOME.

### Pintado a zum alto
Se pinta una base de cada página con un tope de resolución y, a zum alto, teselas nítidas solo de la zona visible.
- **Base:** cada página se pinta entera a la escala de pantalla (zum × `devicePixelRatio`), con un tope de 8,5 MP por página y de 4.096 px de lado. 100 % son 4/3 px CSS por punto, así que 150 % son 2 px CSS por punto y, con `devicePixelRatio` 2, 4 px de dispositivo por punto. La vista por defecto (ajustar al ancho, hasta 150 %) no alcanza el tope con `devicePixelRatio` de hasta 2 en A4 ni en Carta: lo más grande es un A4 a 150 % con `devicePixelRatio` 2, 2.381 × 3.368 px (8,02 MP); una Carta, 2.448 × 3.168 px (7,76 MP). Ahí la base ya es la imagen nítida, como en H0; las teselas quedan para zum mayor.
  - La maquetación se cuenta en píxeles de dispositivo enteros: cada página cae en píxel entero y su caja mide exactamente el mapa de bits del motor, que el navegador pinta 1:1 (CA4).
  - Si cambia `devicePixelRatio` (otra pantalla, otra escala de Windows, el zum del navegador), las páginas se vuelven a pintar a la nueva escala.
  - Con el tope de 8,5 MP, un A4 se pinta sin recortar hasta 4,12 px de dispositivo por punto y una Carta hasta 4,19: con `devicePixelRatio` 2, hasta 154 % y 157 %; con `devicePixelRatio` 1, hasta 309 % y 314 %.
  - Los píxeles del motor entran en el lienzo con `putImageData` (lienzo 2D), no con `bitmaprenderer` ni `drawImage`. Con esos dos, Chromium sube cada página por la caché de imágenes de la GPU, que retiene unos 250 MB hasta 30 s después de parar. Al recorrer el PDF de 1.005 páginas con `devicePixelRatio` 1,25, el pico era de 662–664 MB; con `putImageData`, de 413–423 MB (RNF-03).
  - El Worker devuelve los píxeles en un `ArrayBuffer` transferido, la interfaz hace un solo `putImageData` y devuelve el búfer al Worker, que lo reutiliza y guarda como mucho dos páginas a la escala actual (ADR-007, con su medida). Dos copias por página en lugar de las cuatro del camino con `ImageBitmap` y lienzo de trabajo: la misma memoria (pico de 363–384 MB) y una décima parte del tiempo del hilo principal moviendo píxeles.
  - Capas del compositor (RNF-03): nada se pinta encima de un lienzo y el área desplazable no lleva más que su color de fondo. El borde fino y el fondo blanco de cada página son capas de un solo color (`will-change`), que el compositor pinta sin teselas, y el anillo de foco del área de lectura son cuatro barras de un solo color, fuera del área desplazable. Antes, el `outline` de la página se pintaba encima de su lienzo, que va en su capa, y obligaba a otra capa de teselas del tamaño de la página; el fondo y el borde llenaban de teselas el área desplazable, y el anillo de foco, un `outline` del área desplazable, añadía otra capa del tamaño de la ventana. Con escala 2 y ventana de 2.880 × 1.800 px, todo eso eran unos 145 MB en reposo y 300–350 MB en los picos; en la pantalla del PC, unos 70 MB en reposo y 100 MB en los picos (medida en `changelog.md`).
- **Resolución de cada página montada** (RNF-03, también con `devicePixelRatio` 2: Mac Retina, pantallas 4K):
  - a resolución completa (la de la base, hasta el tope), solo las páginas visibles y, mientras se desplaza, la siguiente en el sentido del desplazamiento, que así está nítida antes de verse;
  - las demás montadas, a baja resolución (como mucho 1 MP) o sin nada: la baja solo rebaja una página que tenía la completa y dejó de verse; una que no tenía nada sigue sin nada hasta que haga falta;
  - en reposo (1 s sin desplazamiento), todo menos lo visible suelta su lienzo;
  - una página que se vuelve visible se repinta a resolución completa y está nítida como mucho 200 ms después de parar; al desplazarse a velocidad normal no se ve baja resolución, porque la siguiente ya está precargada;
  - con teselas de detalle (zum por encima del tope), en reposo la base de las visibles baja a baja resolución: lo nítido son las teselas de la zona visible, no la página entera. Vuelve al tope solo con un desplazamiento seguido de al menos 150 ms; en un salto o un desplazamiento corto, las teselas llegan antes y la base al tope solo las retrasaría. Es la palanca de memoria acordada para el tramo 2 (ver «Memoria del tramo 2»);
  - en el Worker, los pintados a baja resolución esperan a que no quede otra petición en la cola;
  - cada página lleva `data-resolution` (`full`, `low` o `none`). Lo ejercen `resolution.spec.ts` (los tres navegadores: en reposo, solo las visibles tienen el lienzo a resolución completa y la siguiente se precarga) y `pnpm test:memoria` (páginas a resolución completa en reposo y tiempo hasta verse nítida).
- **Teselas de detalle:** si la página, a escala de pantalla, pasa del tope:
  - la base se pinta en el tope y se ve ampliada;
  - encima van teselas nítidas de 1.024 × 1.024 px de dispositivo, en una rejilla fija del mapa de bits de la página a escala de pantalla. Cubren la parte visible de la página y, desde que se para hasta el reposo, media pantalla de margen por encima y por debajo (de la más cercana a la más lejana, dentro del presupuesto). En reposo, solo la parte visible;
  - se piden al parar el desplazamiento o el zum, primero las que se ven; las obsoletas se cancelan y todas se descartan al cambiar de escala o de giro. El margen se decide al parar: si se pidiera al empezar a desplazarse, las del margen de la vista anterior ocuparían el Worker justo antes de las nuevas. Con 100 ms y ese defecto, a 400 % con `devicePixelRatio` 1,5 la zona tardaba 384 ms; con 50 ms y el margen al parar, 126–220 ms en 20 pasadas de las cuatro combinaciones de CA4 (Chromium, dos workers);
  - «parar» es 2 fotogramas seguidos sin desplazamiento y al menos 25 ms desde el último (`tiles.ts`, unos 33 ms a 60 Hz). Antes era un plazo fijo de 50 ms (corrección tras el cierre de H1, 2026-12-10): de parar a la primera petición iban 55–76 ms, y con la máquina cargada un fotograma de más de 50 ms daba una parada falsa en medio de un desplazamiento seguido (1 de 3 pasadas pidió 5 teselas). Desglose de CA4 en Chromium, enchufado, mediana / p95 en ms (antes → después): con un worker, retardo 59 / 63 → 35 / 50 y total 112 / 131 → 93 / 117; con seis workers a la vez, retardo 61 / 72 → 42 / 56, render de las teselas en el Worker 88 / 156 → 85 / 139 y total 156 / 234 → 136 / 187. El pintado, de 7 a 22 ms;
  - mientras hay teselas, la base ampliada va con prioridad baja en el Worker: primero se pintan las teselas;
  - como mucho 300 ms después de parar, la zona visible coincide píxel a píxel con el render directo del motor a esa escala, sin costuras: cada tesela cae en píxel de dispositivo entero, mide exactamente su mapa de bits y coincide píxel a píxel con el render del motor de su región (CA4);
  - PDFium no es invariante a la traslación: el mismo punto, con otro origen de mapa de bits, sale con ±1–2 niveles de diferencia en los bordes suavizados. Por eso «sin costuras» se comprueba así (spec, CA4, cambio del 2026-12-08): las teselas de la zona visible la cubren entera, sin huecos ni solapes, y juntas quedan a 2 niveles o menos (de 255) de un único render de la zona entera.
- **Presupuesto:** base de 8,5 MP como mucho por página a resolución completa (las visibles y, al desplazarse, la siguiente), 1 MP por cada otra página montada (≤ 10 en el DOM), más teselas que cubren como mucho dos veces la pantalla. En reposo, solo las visibles; con teselas, solo las de la zona visible y la base a 1 MP. No depende del zum ni del documento (RNF-03).
- **Memoria del tramo 2** (objetivo de diseño: reposo en alta-densidad ≤ 370 MB con el panel de miniaturas plegado y abierto; CA5: a 400 %, con el panel abierto y recorrido, pico < 700 y reposo a 60 s < 400). Medido sobre el build de release, enchufado; reposo tras el primer recorrido y reposo final, a 60 s:
  - alta-densidad, panel plegado: 318 y 314 MB;
  - alta-densidad, panel abierto: 366 y 361 MB. El `outline` y el fondo de cada miniatura se pintaban encima de su lienzo y cada una sumaba una capa con teselas (árbol de capas por CDP). Con borde y fondo como capas de un solo color, como las páginas: 355 y 350 MB;
  - CA5 en alta-densidad, antes de la palanca: 430 y 427 MB, por encima de 400. Con la base al tope de las dos visibles (2 × 8,5 MP) y las teselas de la zona visible encima. Con la palanca (en reposo, la base de las páginas con teselas a 1 MP): 381 y 376 MB. El resto de las medidas de CA5, en `changelog.md`.
- **Memoria del tramo 3** (decisión del mantenedor, 2026-12-08: el modo noche y la búsqueda no suben el reposo de alta-densidad por encima de 370 MB). Medido con `--night-search que` (páginas invertidas y 2.188 coincidencias, resaltadas en casi todas las páginas), sobre el build de release y enchufado:
  - antes de buscar en un documento aparte («Búsqueda sin acentos», punto 8): el renderer quedaba 40 MB por encima del de sin búsqueda (169 frente a 129), porque la memoria WASM del motor crecía de 38 a 71 MB al desplazarse después de buscar. Con el documento aparte: 136;
  - el 2026-12-08 el PC tenía un monitor externo como pantalla principal, conectado a la GPU dedicada (NVIDIA): Windows le da esa GPU a la WebView2, y su proceso GPU ocupa unos 110 MB más que en la integrada con la app vacía (295 frente a 174 MB, a escala 2). Las medidas de los tramos 1 y 2 se hicieron en la pantalla del portátil, con la integrada. Para comparar, `measure-desktop.mjs --low-power-gpu` (diagnóstico, fuera de `test:memoria`) lleva la WebView2 a la integrada: la app vacía vuelve a 174 MB (181 en el tramo 1);
  - alta-densidad con modo noche y búsqueda, en la integrada: reposo tras el primer recorrido y final, 336 y 338 MB (319 en el tramo 2 sin ellos); picos 605, 588 y 584. En la dedicada (la del monitor externo): 568 y 513 MB, y sin modo noche ni búsqueda, 422 y 448: la diferencia es del adaptador, no del código.
  - Cierre de H1 (2026-12-08, misma build de release). `pnpm test:memoria`, en la dedicada:
    - alta-densidad: reposos de 462 y 488 MB (+6 %) y picos de 751, 631 y 686. Falla los 370 MB, los 400, el pico de 700 y el +5 %. El renderer queda en 140 y 138 MB, por debajo de los 141 de recién abierto. El proceso GPU pasa de 263 a 292 MB, con 527 en el pico: el exceso y el crecimiento son suyos;
    - pc (ahora el monitor externo, a `devicePixelRatio` 1): reposos de 278 y 278 MB y pico de 344; pasa.

    Con `--gpu low-power` (antes `--low-power-gpu`), alta-densidad en la integrada: reposos de 331 y 330 MB (−0,3 %), picos de 543, 551 y 547, renderer de 134 y 133 y GPU de 137 y 137; pasa todas las reglas. `test:memoria` mide con la integrada desde el cierre de H1 («Memoria en la GPU dedicada»).
- **Memoria en la GPU dedicada** (cierre de H1, 2026-12-08). Decisión del mantenedor: RNF-03 se mide con la GPU integrada (brief.md). Con una dedicada, Windows suma memoria de la tarjeta y la cifra no es comparable. PC del mantenedor: una GPU integrada y una GPU dedicada NVIDIA, cada una elegida desde la app con `measure-desktop.mjs --gpu`.
  - **Causa.** Lo que Chromium contabiliza en el proceso GPU (volcado `memory-infra`) es lo mismo en las dos: imágenes compartidas 86 MB en reposo, transferencia 100–115 y recursos de cc 66. Cambia cómo lo cuenta Windows (contadores `GPUProcessMemory`):
    - en la integrada, las asignaciones de D3D van al segmento compartido y no entran en los Private Bytes del proceso;
    - en la NVIDIA entran la memoria de vídeo dedicada y también la compartida (memoria de vídeo en la RAM del sistema);
    - con la app vacía (escala 2, 2.880 × 1.800), el proceso GPU tiene 193 MB de Private Bytes en la NVIDIA (175 dedicados) frente a 59 en la integrada (sus 52 compartidos no cuentan). El árbol entero: 314 frente a 180;
    - en el pico de CA5 en pc, el proceso GPU de la NVIDIA llega a 569 MB: 162 dedicados, 103 compartidos y unos 300 del resto, lo que ocupa entero el de la integrada (293, sin contar sus 199 compartidos).
  - **Lo que se probó y no baja la NVIDIA.** El presupuesto de teselas del renderer es el mismo en las dos: 512 MB fijos en escritorio, duro y blando, con `ALLOW_PREPAINT_ONLY` (traza `cc` por CDP). El backend de Skia es Graphite sobre Dawn D3D11 en la NVIDIA y Ganesh en la integrada. A/B en la NVIDIA, alta-densidad con 300 páginas por recorrido (picos de los tres recorridos · reposos tras el primero y final, en MB):

    | Configuración | Skia | Picos | Reposos | Proceso GPU (reposos · pico) | > 50 ms | Nítido |
    |---|---|---|---|---|---|---|
    | Sin cambios | Graphite | 713 / 648 / 738 | 459 / 429 | 265 / 236 · 501 | 2 / 0 / 0 | 1 / 0 / 1 ms |
    | `--force-gpu-mem-available-mb=512` | Graphite | 680 / 588 / 681 | 440 / 432 | 239 / 236 · 471 | 0 / 0 / 0 | 1 / 0 / 1 ms |
    | `--force-gpu-mem-available-mb=128` | Graphite | 722 / 683 / 683 | 464 / 426 | 268 / 234 · 484 | 0 / 0 / 0 | 1 / 0 / 0 ms |
    | `--disable-skia-graphite` | Ganesh | 731 / 621 / 612 | 460 / 491 | 262 / 296 · 524 | 1 / 0 / 0 | 1 / 1 / 1 ms |
    | Integrada, sin cambios (referencia) | Ganesh | 547 / 582 / 560 | 338 / 334 | 137 / 138 · 315 | 0 / 6 / 5 | 3 / 0 / 1 ms |

    Entre pasadas iguales de la NVIDIA, los picos varían ±50 MB y los reposos ±30.
  - **Por qué no se mide en la dedicada.** Restar la memoria dedicada no la hace comparable, porque queda la compartida, que la integrada no cuenta. Con esa resta, la NVIDIA queda por debajo de la integrada en todos los escenarios menos en el pico de CA5 en pc: 667 frente a 540 MB (+24 %; con la build sin soltar búferes, 614 frente a 542). La memoria dedicada en reposo, además, varía entre medidas iguales: 0 %, +17 % y −3 % del primer reposo al final. `measure-desktop` sigue informando de tres columnas como diagnóstico: Private Bytes, memoria de vídeo dedicada (WMI, «GPU Process Memory → Dedicated Usage», sumada por pid) y la diferencia, con el pico de cada una muestra a muestra.
  - **Cifras, integrada frente a NVIDIA** (Private Bytes, build del cierre con los búferes del Worker soltados en reposo; la memoria de vídeo dedicada de la NVIDIA, entre paréntesis):

    | Escenario | Integrada: pico · reposos | NVIDIA: pico · reposos |
    |---|---|---|
    | App vacía, a 60 s | 180 | 318 (175) |
    | `test:memoria` pc (200 páginas) | 301 · 218 / 218 | 319 · 272 / 265 (54–56) |
    | `test:memoria` alta-densidad (200 páginas) | 595 · 302 / 301 | 769 · 428 / 456 (176–209) |
    | CA5 pc | 540 · 280 / 272 | 801 · 470 / 460 (180–182) |
    | CA5 alta-densidad | 675 · 351 / 345 | 832 · 549 / 587 (283–298) |

- **Búferes del Worker en reposo** (decisión del mantenedor): tras REST_MS sin desplazamiento, el mismo reposo de la resolución, el Worker suelta sus búferes para reutilizar (`spare.ts`, `rest`; separados con `transfer(0)`, sin esperar al recolector) y no guarda los que le devuelvan hasta que la vista vuelva a moverse. Medido en alta-densidad (300 páginas por recorrido), antes → después:
  - renderizador en reposo: integrada 142/138 → 107/107 MB; NVIDIA 134/134 → 112/108 MB;
  - reposos del árbol: integrada 338/334 → 303/302 MB; NVIDIA 459/429 → 434/455 MB (el proceso de GPU de la NVIDIA varía entre medidas: 265/236 → 263/289);
  - cuadros de más de 50 ms: integrada 0/6/5 → 2/4/0; NVIDIA 2/0/0 → 0/1/1. Nítido al parar: integrada 3/0/1 → 1/1/1 ms; NVIDIA 1/0/1 → 1/0/1 ms.
  - En las configuraciones de `test:memoria` (200 páginas) y de CA5, con la misma build sin las dos llamadas de reposo como «antes», el reposo final con la integrada baja en todas: pc 234 → 218, alta-densidad 334 → 301, CA5 pc 281 → 272 y CA5 alta-densidad 393 → 345 MB (margen pedido: ≤ 380). Los picos no cambian.
  - Los que no caben en el tope se sueltan igual, con `transfer(0)`, en cuanto llegan. Hasta el 2026-12-16 se dejaban al recolector, que en reposo puede no pasar: a veces quedaba ocupada una página entera (8,6 MB) y el reposo final de pc subía un 6 %.
- **Límites de WebKit:** ningún canvas pasa de 4.096 px de lado ni de 16.777.216 px de área. Es el límite de Safari en iOS, el más estricto de WebKit, y vale también para la fase móvil.
- **Contrato del motor:** `render` admite una región (un rectángulo en píxeles de dispositivo) y un giro (0, 90, 180 o 270). Es una ampliación compatible del contrato de ADR-002 y ADR-007.
  - En PDFium, `FPDF_RenderPageBitmap` sobre un mapa de bits del tamaño de la región, con la página desplazada (origen negativo) y su giro. No `FPDF_RenderPageBitmapWithMatrix`: trunca a entero el tamaño de la página en su matriz, y la tesela no coincidía con la página entera.
  - Cada tesela se pinta con 64 px de más por la izquierda y por arriba (si los hay) y se recorta. Sin ese margen, los glifos que cruzan el borde izquierdo o superior de la tesela salían distintos, hasta 136 niveles; con él, ninguna diferencia pasa de 2 niveles en los fixtures y el corpus, a escalas de 1,7 a 10,67 y con los cuatro giros. Cuesta un 13 % más por tesela.
- **Enlaces:** el motor da, de cada enlace, su caja en la página mostrada (fracciones, con su /Rotate y su caja ya aplicados) y su destino, su URI o, en las demás acciones, solo su tipo. La interfaz solo crea elemento para los internos y para los `http`, `https` y `mailto` que pasan la política (`src/platform/external.ts`); los demás no se pueden pulsar.
- **Zum:** el tope del 150 % de «ajustar al ancho» solo se aplica al abrir (decisión del mantenedor, 2026-12-08). El zum de apertura es `{ mode: 'width', capped: true }`, que no pasa del 150 %; elegido en la lista, «ajustar al ancho» es `{ mode: 'width' }` y llena el ancho hasta el 400 %. Los dos se guardan así en recientes, y el botón muestra «Ancho» en los dos casos. Ctrl++ y Ctrl+− van al porcentaje siguiente o anterior de la lista desde el zum efectivo; la rueda multiplica el zum por e^(−0,002 × píxeles).

### Suite y medida
- **`pnpm test`** (≤ 8 min en el PC del mantenedor; CA20 pide < 10): la rápida, build web, Playwright, licencias, build de Tauri y, en Windows, el paso «escritorio»: la fase de escritura de `measure-desktop.mjs` (guardar, red, carpeta de datos) y `desktop-checks.mjs`.
  - Playwright tiene un `globalTimeout` de 420 s, por debajo de los 480 s del paso, y un reporter de cuelgues (`tools/playwright-hang-reporter.mjs`): anota con hora el final de la pasada y la salida, y, si se agota el plazo, lista los tests sin terminar (en la salida y en `.arnes/playwright-pendientes.txt`). La suite registra los procesos de navegador y del webServer que siguen vivos al terminar el paso, y `with-timeout` lista los procesos vivos del árbol antes de matarlo.
  - Cierre de Playwright (decisión del mantenedor, 2026-12-08): cuando el reporter ya ha dado por terminados todos los tests (`.arnes/playwright-resultado.json`, con su resultado), si Playwright no sale en 20 s, la suite mata el árbol, registra el nombre y la línea de órdenes de cada proceso que quedaba y toma el resultado del reporte. Los procesos de navegador que ya estaban vivos antes del paso se listan aparte: no son de esta pasada.
- **`pnpm test:memoria`** (solo Windows, al cerrar cada tramo, después de la suite; unos 6 min, 10 como mucho): `tools/memoria.mjs` lanza la fase de rendimiento de `measure-desktop.mjs` sobre el build de release en dos configuraciones, cada una con plazo y sin pasar entre todas de 10 min. Desde el cierre de H1, cada recorrido llega hasta la página 200.
  - Las dos con la GPU integrada (decisión del mantenedor, 2026-12-08; brief.md, RNF-03): `measure-desktop.mjs --gpu low-power` la elige desde la app, sin depender del monitor conectado. Las GPU son los adaptadores PCI de `Win32_VideoController`. Si el PC tiene una sola, se mide con ella; si esa GPU tiene memoria de vídeo dedicada, el resumen avisa de que la cifra de RNF-03 no es comparable. Cada medida anota la GPU y el backend de Skia (`SystemInfo` por CDP) y, como diagnóstico, la memoria de vídeo dedicada y la diferencia.
  - **pc**: la pantalla del PC, donde Windows abra la ventana. Primera página y tres recorridos del PDF de 1.005 páginas: ida, reposo, vuelta e ida, y otro reposo.
  - **alta-densidad**: `--scale 2` y un área de cliente de 2.880 × 1.800 px de dispositivo (1.440 × 900 px CSS), aunque no quepa en la pantalla. Los mismos recorridos y reposos. Es WebView2 a escala 2: representa Windows con pantallas 4K o al 200 %, no el Mac, que usa WKWebView y aquí no se puede medir.
    - Desde el tramo 3, con el modo noche y una búsqueda activos (`--night-search que`: páginas invertidas y resaltados en casi todas). El modo noche y la búsqueda no pueden subir su reposo final a 60 s por encima de 370 MB (decisión del mantenedor, 2026-12-08): `memoria.mjs` falla si lo pasa.
  - Las mismas reglas en las dos. En cada reposo, sin tocar nada, se mide a 20 s y a 60 s del último desplazamiento. Falla si algún pico llega a 700 MB, si el reposo final a 60 s llega a 400 MB o si supera al reposo tras el primer recorrido en más de un 5 % (RNF-03: la memoria no crece con recorridos repetidos).
    - Por qué en reposo: una fuga se ve ahí, porque lo que no se libera sigue ocupando a los 60 s.
    - Los picos de ida y de vuelta varían por ruido: dependen de en qué momento cae la muestra (cada 2 s) y de cuánto guarda en ese instante la caché del motor web. En alta densidad, el pico del tercer recorrido llegó a quedar un 6–7 % por encima del segundo sin que el reposo creciera.
    - Los picos de cada recorrido siguen en el informe y cuentan contra el tope de 700 MB.
    - Medida no válida si cambia la pantalla (tramo 3 de la 002): `measure-desktop.mjs` guarda al empezar la escala (`devicePixelRatio`), la resolución de la pantalla y si hay más de una, y las vigila desde la página. Si cambian durante la medida (se conecta o desconecta un monitor o la base, la ventana pasa a otra pantalla o cambia la escala de Windows), aborta con «MEDIDA NO VÁLIDA» y el código de salida 3, y `test:memoria` la da por no válida: hay que repetirla. El 2026-12-15, al desconectar la base con el monitor, el reposo final de pc subió un 13 % sin fuga ninguna. Las reglas y los límites no cambian.
  - Por la resolución de cada página, falla también si al parar lo visible tarda más de 200 ms en estar nítido, si en reposo guarda la resolución completa una página que no se ve o si, a 1.200 px CSS/s, se ve una página sin ella. El primer medio segundo no cuenta: en reposo solo queda lo visible.
  - Anota además la fluidez de cada recorrido: cuadros (p95, máximo, de más de 50 ms), tareas largas y tiempo de las llamadas de píxeles en el hilo principal.
  - CA5, fuera de la suite y de `test:memoria`, una vez por tramo que toque el pintado: `measure-desktop.mjs --phase performance --ca5 --pages 60`, en las dos configuraciones (con `--scale 2 --window 2880x1800` para alta-densidad) y, desde el cierre de H1, con la GPU integrada (`--gpu low-power`). A 400 %, con el panel de miniaturas abierto y recorrido entero antes de los recorridos; solo cuentan el pico y el reposo final a 60 s.
  - Referencias, fuera de la suite: `measure-desktop.mjs --phase empty` (la app sin documento, con la misma escala y ventana: lo que cuesta WebView2 de base) y `measure-edge.mjs` (el visor de PDF de Edge con el mismo PDF, la misma vista, la misma escala y el mismo zum, y tres recorridos parecidos). Edge recorta su ventana a la pantalla; si la vista no cabe, `measure-edge.mjs` la agranda por Win32 y comprueba con una captura que pinta los píxeles de dispositivo pedidos.
- **Reparto en Playwright:** cada criterio se ejerce al menos una vez en Chromium, Firefox y WebKit. WebKit, solo en la CI de Linux (decisión del mantenedor, 2026-12-08: spec, «Cómo se comprueban»); en local, `playwright.config.ts` deja Chromium y Firefox.
  - CA4: `devicePixelRatio` 1,5 en los tres; 1 y 2, solo en Chromium. El A4 a 150 % con `devicePixelRatio` 2 (2.381 × 3.368 px, 1:1), solo en Chromium y con la escala real (`--force-device-scale-factor`): con la emulada, Chromium reescala al componer los lienzos de ancho impar en píxeles de dispositivo.
  - CA4 por encima del tope (teselas): 300 % y 400 % con `devicePixelRatio` 1,5 y 2, solo en Chromium. Se compara el contenido de las teselas que cubren la zona visible, puestas en su sitio, con el render directo del motor de esa zona.
  - CA2 de H0: el recorrido entero del PDF de 1.005 páginas, solo en Chromium; en Firefox y WebKit, las primeras 200 páginas. En WebView2 lo hacía `pnpm test:memoria` hasta el cierre de H1; desde entonces sus recorridos llegan a la página 200. Desde el 2026-12-17, en una ventana de 640 px de ancho y casi una página por fotograma: pasan por el DOM las mismas páginas, en menos de la mitad de tiempo.
  - Los recorridos de los tramos 1 y 2 (T-15 y T-27) se quitaron el 2026-12-17 para acortar la suite: cada paso está, en los mismos navegadores, en el recorrido de H1 (`h1.spec.ts`) o en el test de su criterio (`recents`, `tabs`, `view`, `panel` y `links`).

### Búsqueda sin acentos (en el Worker)
1. **Texto de cada página:** se extrae con `FPDFText_LoadPage`, `FPDFText_CountChars` y `FPDFText_GetText`, de una vez (una unidad UTF-16 por carácter, comprobado en `texto.pdf`; el PDF de 1.005 páginas entero, en unos 460 ms). Si la longitud no cuadra (caracteres fuera del plano básico), carácter a carácter con `FPDFText_GetUnicode`.
   - Se extrae la primera vez que se busca en esa página.
   - Se guarda en caché por documento: solo el texto normalizado, unos 3 MB para 1.000 páginas. La caché se libera al cerrar el documento.
2. **Normalización, carácter a carácter:**
   1. la ñ y la Ñ se protegen: pasan a un marcador antes de descomponer, porque son letras propias y no una n con acento (spec, F-04). Una n seguida de la tilde combinante (U+0303) cuenta también como ñ;
   2. `normalize('NFKD')` y quitar las marcas combinantes (`\p{M}`): así caen las tildes y la diéresis;
   3. `toLowerCase()`, y el marcador vuelve a ser «ñ».
   - Un carácter puede dar varios (por ejemplo, la ligadura «ﬁ» da «fi») o ninguno.
   - Una tabla lleva cada posición del texto normalizado a su carácter de PDFium. Se reconstruye solo en las páginas con coincidencias.
3. **Espacios y guiones:**
   - todo tramo de espacios, saltos de línea o espacios generados (`FPDFText_IsGenerated`) cuenta como un solo espacio;
   - un guion de fin de línea desaparece, así que «bús-⏎queda» encuentra «búsqueda». PDFium ya une las dos líneas: deja en lugar del guion y el salto un U+FFFE (o U+0002) marcado con `FPDFText_IsHyphen`, sin salto detrás; ese carácter es el que se quita. Al copiar, vuelve a ser «-».
4. **Búsqueda:** la consulta se normaliza igual. Se busca con `indexOf`, sin solapes.
5. **Resultado:** cada coincidencia da un rango de caracteres de PDFium. Sus rectángulos salen de `FPDFText_CountRects` y `FPDFText_GetRect`, en puntos de la página.
6. **Protocolo:** `search({ id, query, from, to })` devuelve las coincidencias de las páginas `[from, to)`.
   - La interfaz pide tramos de 25 páginas, empezando por la página actual y dando la vuelta.
   - Cambiar el texto deja de pedir tramos y cancela el que está en curso, con la cancelación que ya existe.
   - El protocolo sigue siendo de una petición y una respuesta: no hace falta un canal de flujo.
   - Cada coincidencia trae sus cajas en la página mostrada (fracciones, como los enlaces). La primera que llega pasa a ser la actual y se lleva a la vista; las de antes de la página actual, que llegan al final, no la cambian.
7. **Resaltados:** un `div` por caja, de un solo color translúcido (amarillo al 55 %, la actual naranja al 65 %, con `color-mix` sobre los tokens de la maqueta) y `will-change: transform`: son capas de un solo color, como el borde y el fondo de la página, y no obligan a pintar teselas sobre el lienzo. Sin `mix-blend-mode`: fundir con el lienzo pediría una superficie del tamaño de la página.
8. **Documento aparte:** cada tramo lee sus páginas en un segundo documento de PDFium sobre los mismos bytes (sin copiarlos), abierto con la misma contraseña y cerrado al acabar el tramo. Lo que PDFium lee de una página (diccionarios, flujos, fuentes) se queda en su documento hasta cerrarlo; leídas las 1.005 en el de la vista, la memoria del motor, que el WASM no devuelve, quedaba troceada y el siguiente mapa de bits de 31 MB ya no cabía: en alta densidad, 33 MB más para siempre (memoria WASM de 38 a 71 MB, medida por CDP en el Worker). Con el documento aparte se queda en 38 MB. La búsqueda lee el fichero tal como se abrió: cuando H4 cambie páginas en memoria, hay que revisarlo.
9. **Medida:** en el PDF de 1.000 páginas, «dulcinea» (primera aparición en la página 65), con el documento aparte y un solo worker de Playwright: primer resultado en 47–70 ms y búsqueda entera en 0,64–0,94 s según el navegador, con el hueco máximo entre fotogramas en 84 ms (WebKit) y 17 ms (Chromium, Firefox). En la pasada completa, con tres navegadores a la vez: 26–170 ms, 1,3–1,8 s y 148 ms.

### Invertir páginas
La inversión se hace en el Worker, al pintar (opción `invert` de `render`), y no con un filtro CSS:
- H0 ya vio en WebKit que los efectos sobre canvas grandes cuestan al desplazarse;
- así, los resaltados y la selección, que son capas del DOM, conservan sus colores.

Al cambiar la opción se vuelven a pintar las páginas montadas, que nunca son más de 10, sus teselas y las miniaturas del panel, que también se invierten. Mientras llega el mapa de bits invertido, el fondo de la página es negro y no blanco.

### Selección y copia
- La capa de texto es un `div` por página montada, en el espacio de la página sin girar y girado entero con `transform`: sigue el zum y el giro. Cada `TextRun` es un `span` de texto transparente, con la altura de su caja como tamaño de letra y estirado con `scaleX` hasta su ancho (medido una vez con `measureText`). Se pide a la página cuando ya está pintada, para no retrasar la primera.
- La selección es la nativa, con el azul translúcido de la maqueta (`::selection`). El texto que se copia lo arma la app desde la selección (`selection.ts`): un salto de línea entre líneas y entre páginas, un espacio entre trozos de la misma línea. Así es igual en los tres navegadores, que serializan cada uno a su manera los trozos posicionados. Ctrl+C es el copiar nativo, con ese texto en el evento `copy`; «Copiar» usa `navigator.clipboard.writeText` y, si no lo deja el navegador, el copiar nativo.
- La pastilla «Copiar» aparece sobre la primera línea de la selección (o debajo de la última si no cabe), sigue a la selección al desplazarse y no se lleva el foco ni la selección al pulsarla.
- Capas: la capa de texto sale como capa propia del tamaño de la página, pero el texto transparente no ocupa teselas; en alta densidad cuesta unos 7 MB (cc del renderer), medido con y sin ella.

### Guardado comprobado (D-04)
- `Platform.saveAs` comprueba primero con el motor que los bytes abren (`verify`, que abre y cierra sin dejar documento; uno cifrado cuenta como PDF) y calcula su SHA-256 con `crypto.subtle`, antes de abrir el diálogo: unos bytes que no abren dan `not_a_pdf` sin llegar a Rust. La web, antes de descargar, hace la misma comprobación.
- Rust (`write_atomic`) lee el hash de la cabecera `x-sha256` después de comprobar la ruta (D-01 sigue fallando antes que nada); sin un hash válido no escribe. Escribe el temporal, lo vuelca a disco, lo relee y compara su SHA-256; si no coincide, borra el temporal, deja el destino intacto y da `integrity`. Lo que escribe la propia app (ajustes, recientes) pasa por la misma relectura, con el hash de sus bytes.

### Caída del Worker (P5)
- El motor sabe el documento de cada petición pendiente. El Worker, al caer dentro de una petición, manda su número: ese documento es el que estaba en curso. Si muere sin avisar (`onerror`), cuentan como en curso todos los que tenían peticiones pendientes.
- La app guarda en cada pestaña el `OpenedFile` (para `reopen`) y, si la tenía, la contraseña. La pestaña en curso queda con el aviso en su área; las demás muestran «Abriendo…» y vuelven con un documento nuevo del motor, en su posición, su zum y su giro. Una búsqueda que se cortó sigue desde donde estaba la pestaña.
- El gancho `killWorker(docId)` pide al Worker una operación `crash` sobre ese documento: espera un poco y lanza un `WebAssembly.RuntimeError`, el mismo camino que un fallo de PDFium.

### Fixtures nuevos
Los genera `tools/generate-fixtures.mjs` con pdf-lib, de forma determinista y con un `/ID` fijo en `trailerInfo`.
- **`fixtures/contrasena.pdf`:** dos páginas, cifradas con el gestor estándar V4/R4 AESV2 de 128 bits.
  - Contraseña de usuario `pdefinitive`; la de propietario es otra.
  - pdf-lib no cifra: el script cifra en sitio cadenas y flujos con `node:crypto` (ISO 32000-1 §7.6), con IV derivado del número de objeto para que el resultado sea determinista.
- **`fixtures/indice.pdf`:** 12 páginas, y en la 1 un enlace interno a la 12 (desde el tramo 3: el recorrido de CA16 usa el índice, la miniatura y el enlace en el mismo documento).
  - Índice de tres niveles («Capítulo 1» › «1.1» › «1.1.1»…).
  - Un marcador con destino `/XYZ` a una altura concreta de la página 7.
  - Un marcador sin destino.
- **`fixtures/enlaces.pdf`:** 4 páginas. En la 1 hay estos enlaces:
  - GoTo a la página 3;
  - destino con nombre a la página 4;
  - URI `https://example.org/ruta?x=1`;
  - `mailto:alguien@example.org`;
  - `file:///C:/Windows/win.ini`;
  - un esquema propio, `pdefinitive-prueba:abc`;
  - una acción Launch y una JavaScript.
- **`fixtures/texto.pdf`:** 3 páginas en Helvetica con WinAnsi:
  - una línea conocida para seleccionar;
  - «Búsqueda», «búsqueda» y «BUSQUEDA», cada una un número de veces conocido;
  - «año» y «AÑO», cada una un número de veces conocido, y ningún «ano», tampoco dentro de otra palabra («mano», «temprano»), para que «ano» dé cero;
  - una palabra partida con guion a final de línea;
  - una frase que pasa del final de la página 1 al principio de la 2.
- **`fixtures/sin-texto.pdf`:** una página con solo formas vectoriales.
- **`fixtures/varias-paginas.pdf`:** se queda sin `/ID`, para el camino de reserva de la identidad (ruta, tamaño y fecha).

### Dependencias previstas (no se instalan hasta su tarea)

| Dependencia | Para qué | Versión | Licencia (ADR-005) | Tarea |
|---|---|---|---|---|
| `tauri-plugin-single-instance` (crate) | Instancia única en Windows y Linux | 2.x (hoy 2.5.5; la 3.0 está en alfa) | Apache-2.0 OR MIT: admitida | T-06 |
| `tauri-plugin-opener` (crate) | Abrir `http`, `https` y `mailto` en el navegador del sistema | 2.x (hoy 2.7.3) | Apache-2.0 OR MIT: admitida | T-25 |
| `sha2` (crate) | Hash del temporal (D-04) | 0.11 | MIT OR Apache-2.0: admitida | T-34 |

- **`tauri-plugin-opener`:** se usa solo desde una orden de Rust (`open_external`), que vuelve a comprobar el esquema. No se añade el paquete npm `@tauri-apps/plugin-opener` ni un permiso de la interfaz.
- **`sha2`:** ya está en el árbol de Tauri (`Cargo.lock`, 0.11.3), así que no añade ningún crate.
- **Sin dependencias npm nuevas:** IndexedDB y `crypto.subtle` son del navegador; las órdenes de Rust de ajustes y recientes usan `serde`, que ya está.
- **Herramientas que no son dependencias del proyecto, ni se distribuyen:**
  - el Firefox de Playwright (MPL-2.0), con `playwright install firefox`, en local y en la CI;
  - para T-36, en WSL: `tauri-driver` 2.x (Apache-2.0 OR MIT, con `cargo install`) y `WebKitWebDriver` (paquete `webkit2gtk-driver` de Ubuntu).

### Gancho de pruebas (`?harness`)
Se amplía con:
- `killWorker(docId)` (T-35);
- la lectura de la posición guardada (T-13);
- el documento de la pestaña activa;
- `tabs()` con el estado, la página, el zum y el giro de cada pestaña, y `search()` con la búsqueda de la activa (T-30, T-35).
Los ajustes de CA13 se comprueban por la interfaz (el menú y la recarga), sin el gancho.

D-03 sigue en pie: el gancho no puede llegar al binario que se publique (antes de H5).

## Tramo 1 — Abrir, pestañas y recientes (F-01, F-06, F-07, D-01, P7)

**T-01 · Firefox en Playwright (P6).** Criterios: «Cómo se comprueban», CA20.
- Qué: proyecto `firefox` en `playwright.config.ts`, e instalación de Firefox en local. En la CI, Playwright corre en su imagen oficial, que ya trae los tres navegadores. Se mide cuánto alarga la suite.
- Test primero: los e2e de H0 en el proyecto `firefox`.

**T-02 · Comprobaciones de escritorio por CDP.** Criterios: base de CA2, CA12, CA17, CA18, CA21 y CA22.
- Qué:
  - el arranque de la app y el cliente CDP de `tools/measure-desktop.mjs` pasan a `tools/cdp.mjs`;
  - `tools/desktop-checks.mjs` ejecuta comprobaciones con nombre, una por criterio;
  - entra en el paso «escritorio» de la suite, detrás de la fase de escritura de la medida (solo Windows; en la CI se salta). La medida de memoria va aparte, en `pnpm test:memoria` (ver «Suite y medida»).
- Test primero: la medida de la suite sigue pasando tras sacar el código, y una comprobación de humo (abrir por argumento) pasa.

**T-03 · Fixtures del tramo 1.** Criterios: CA3, CA12.
- Qué: `contrasena.pdf` y el `/ID` fijo en los fixtures nuevos.
- Test primero (vitest):
  - el generador es determinista;
  - PDFium abre `contrasena.pdf` solo con la contraseña, y sin ella da `password`;
  - `varias-paginas.pdf` no tiene `/ID`.

**T-04 · Motor: contraseña e identidad.** Criterios: CA3, CA12.
- Qué:
  - la contraseña de `open` llega desde la interfaz (el protocolo ya la tiene);
  - `fileId(id)` devuelve el primer elemento del `/ID` (`FPDF_GetFileIdentifier`, `FILEIDTYPE_PERMANENT`) o `null`.
- Test primero (`core.test.ts`):
  - el `/ID` de `contrasena.pdf` es el fijado;
  - `varias-paginas.pdf` da `null`;
  - una contraseña incorrecta da `password`.

**T-05 · Rust: rutas permitidas y datos de la app (D-01, P7, ADR-004).** Criterios: CA17, CA22, CA12.
- Qué, rutas permitidas:
  - un estado con las rutas que el usuario eligió en la sesión, canonicalizadas;
  - los diálogos de abrir y guardar pasan a órdenes de Rust (`open_dialog` y `save_dialog`, con la API de Rust de `tauri-plugin-dialog`) que registran la ruta elegida;
  - Rust también registra el argumento de arranque y lo que se suelta (`WindowEvent::DragDrop`), y avisa a la interfaz con su propio evento `open-request`;
  - `read_file` y `write_atomic` rechazan cualquier otra ruta con el código `not_allowed`;
  - se quitan los permisos `dialog:allow-open` y `dialog:allow-save` de la interfaz.
- Qué, datos de la app:
  - Rust guarda los recientes del escritorio (rutas y posiciones) y los ajustes, en JSON v1, en el directorio de datos de la app y con escritura atómica;
  - solo Rust añade una ruta a recientes, al registrarla como elegida;
  - la interfaz actualiza la posición y la identidad, y puede quitar entradas, pero no añadir rutas;
  - así, una interfaz comprometida no puede colar una ruta en recientes para leerla después.
- Test primero (`cargo test`):
  - una ruta elegida o de recientes se lee y se escribe;
  - una que no lo es da `not_allowed`, sin tocar el disco;
  - ni `..`, ni las mayúsculas en Windows, ni los enlaces simbólicos se saltan la lista;
  - un JSON ilegible da los valores por defecto.

  Además, E2E-escritorio: `read_file` y `write_atomic` con una ruta no elegida fallan.

**T-06 · Instancia única (Windows, Linux).** Criterios: CA2.
- Qué: con `tauri-plugin-single-instance`, el segundo lanzamiento pasa su argumento a la primera instancia, que lo registra (T-05), emite `open-request` y trae la ventana al frente.
- Test primero (E2E-escritorio): dos lanzamientos dan dos pestañas y un solo proceso de la app.

**T-07 · `Platform` para H1.** Criterios: CA1, CA12, CA21.
- Qué:
  - `open()` y `startupFile()` devuelven además una clave de identidad: la ruta en el escritorio; nombre, tamaño y fecha en la web;
  - `onOpenRequest(cb)` recibe lo soltado y la instancia única;
  - `reopen(ref)` vuelve a leer un fichero (P5 y recientes);
  - `recentFiles()`, `updateRecent()`, `recentExists()` y `forgetRecent()`, más `readSettings()` y `saveSettings()`. `recentExists()` distingue un fichero movido de una copia (F-07): en el escritorio pregunta a Rust (`recent_exists`, solo para rutas de recientes); en la web es siempre `false`;
  - en la web, IndexedDB para ajustes y recientes, y el `File` como `ref`.
- Test primero (vitest), sobre el modelo de datos v1:
  - validación de los datos;
  - un fichero ilegible o de otra versión da los valores por defecto;
  - los recientes son los 10 últimos;
  - la identidad va por `/ID` y, sin él, por el camino de reserva;
  - mismo `/ID` en otra ruta: si la antigua ya no existe, la entrada nueva la sustituye y hereda su posición; si sigue existiendo, quedan las dos (y `cargo test` de `recent_exists`).

  Además, E2E-escritorio: dos copias del mismo PDF en rutas distintas dejan dos entradas; mover una deja una, con su posición.

**T-08 · Tokens de tema.** Criterios: «Aspecto», base de CA13.
- Qué: la paleta de la maqueta pasa a `src/ui/theme/tokens.ts`, con sus pares declarados y las variables CSS de los dos temas. Se adapta de Códex `lib/tema/{tokens,contraste}.ts` y su test (MIT, mismo autor).
- Test primero (vitest):
  - todo par de texto da ≥ 4,5:1 en los dos temas;
  - la raya de la pestaña activa (acento) da ≥ 3:1 frente a la barra (superficie) y frente al fondo de la propia pestaña (área de lectura), en los dos temas (WCAG 1.4.11);
  - ningún token queda sin par;
  - la coincidencia actual de búsqueda es más oscura (de menor luminancia) que las demás.

**T-09 · Tabla de atajos.** Criterios: CA14 (base).
- Qué: `src/ui/shortcuts.ts`, la fuente única de atajos (ver «Atajos»), con un atajo por plataforma y el ámbito en que actúa.
- Test primero: el test de choques.

**T-10 · Barra y pestañas.** Criterios: CA10 (página), CA1 (fichero ya abierto).
- Qué:
  - un modelo puro de pestañas: abrir, activar, cerrar activando la de al lado, y no duplicar un fichero ya abierto;
  - la barra de la maqueta: 40 px, lengüetas con ×, la activa con la raya superior de 2 px de acento, clic central y menú con los grupos que ya existen en este tramo;
  - el botón «Abrir» sale de la barra;
  - solo la pestaña activa monta páginas, y cerrar una cierra su documento en el motor.
- Test primero:
  - vitest del modelo;
  - E2E-web: con tres PDF se cambia y se cierra; solo la activa tiene páginas en el DOM; el motor ya no tiene el documento cerrado.

**T-11 · Pantalla vacía y soltar.** Criterios: CA1.
- Qué:
  - la zona de soltar de la maqueta y la indicación mientras se arrastra;
  - un aviso si lo soltado no es PDF;
  - en la web, por `DataTransfer`; en el escritorio, por `open-request` (T-05).
- Test primero (E2E-web): soltar un PDF, con y sin documento abierto, y soltar un `.txt`. En el escritorio, desde el Explorador: a mano, una vez.

**T-12 · Diálogo de contraseña.** Criterios: CA3.
- Qué:
  - modal con el foco atrapado, y Esc cancela;
  - con una contraseña incorrecta, lo dice y deja reintentar;
  - la contraseña no se guarda ni se registra en ningún sitio.
- Test primero (E2E-web): con `contrasena.pdf`.

**T-13 · Recientes y posición.** Criterios: CA12.
- Qué, guardar la posición:
  - al dejar de desplazarse, con 500 ms de retardo;
  - al cambiar de pestaña y al cerrarla;
  - con `visibilitychange` a oculto y con `pagehide`;
  - al cerrar la ventana en Tauri.
- Qué, restaurarla: página y posición. El zum se guarda ya, y se aplica cuando exista (tramo 2).
- Qué, la lista:
  - en la pantalla vacía, con nombre, carpeta y «pág. n de N»;
  - en el menú, en «Recientes ›»;
  - en el escritorio, un reciente se abre sin diálogo, y si falta el fichero sale un aviso; en la web, por el diálogo.
- Test primero:
  - vitest de cuándo se guarda, con temporizadores falsos;
  - E2E-web y E2E-escritorio de CA12, salvo el zum, que se completa en T-27.

**T-14 · Un fallo, una pestaña (RNF-05).** Criterios: CA11.
- Qué: un fallo al abrir o al pintar se queda en su pestaña, con su aviso.
- Test primero (E2E-web): CA11.

**T-15 · Cierre del tramo 1.** Criterios: CA1, CA2, CA3, CA11, CA17 y CA22, más CA10, CA12, CA14 y CA15 en lo que toca a este tramo.
- Qué:
  - recorrido E2E-web: pantalla vacía → diálogo → soltar → contraseña → pestañas → recargar → recientes con su posición;
  - recorrido E2E-escritorio: argumento, instancia única, recientes sin diálogo, y D-01 y P7 rechazando una ruta no elegida;
  - el test de red cubre el recorrido web;
  - REPORTE, y parada.
- Test primero: los dos recorridos.

## Tramo 2 — Ver y navegar (F-02, F-03)

**T-16 · Fixtures del tramo 2.** Criterios: CA6, CA7.
- Qué: `indice.pdf` y `enlaces.pdf`.
- Test primero (vitest): el generador es determinista, y PDFium lee el índice y los enlaces esperados.

**T-17 · Motor: pintar con giro y por regiones.** Criterios: CA4, CA5.
- Qué: `render` con `rotation` y `clip` (ver «Pintado a zum alto»).
- Test primero (`core.test.ts`):
  - una tesela coincide píxel a píxel con su recorte de la página entera;
  - con giro de 90°, el ancho y el alto se intercambian.

**T-18 · Motor: índice y enlaces.** Criterios: CA6, CA7.
- Qué:
  - `outline(id)` devuelve el árbol de marcadores, con página y posición;
  - `links(id, page)` devuelve el rectángulo de cada enlace y su destino interno, su URI o, en las demás acciones, solo su tipo.
- Test primero (`core.test.ts`): con los fixtures de T-16.

**T-19 · Modelo de zum.** Criterios: CA4.
- Qué, en una función pura:
  - los modos (ancho, página, porcentaje);
  - los límites de 25 % y 400 %, y la lista de porcentajes;
  - 100 % = 4/3 px por punto;
  - el anclaje, en el puntero o en el centro;
  - al abrir, ajustar al ancho sin pasar del 150 %.
- Test primero: vitest.

**T-20 · Pintado a zum alto.** Criterios: CA5.
- Qué: base con tope y teselas, con su presupuesto, su cancelación y los límites de canvas (ver la decisión).
- Test primero:
  - vitest del presupuesto y de la rejilla de teselas;
  - E2E-web: a 400 %, ningún canvas pasa de 4.096 px de lado ni de 16,7 MP, y nunca hay más de 10 páginas en el DOM.

**T-21 · Zum en la interfaz.** Criterios: CA4.
- Qué:
  - el botón único con el valor, la lista y el valor escrito;
  - Ctrl++ y Ctrl+−;
  - Ctrl+rueda, con `preventDefault` para que el navegador no haga su propio zum;
  - pellizco: en el trackpad llega como Ctrl+rueda en Chromium y Firefox, y como eventos `gesture*` en WebKit; en pantalla táctil, con dos punteros.
  - El pellizco sigue a los dedos. El Ctrl+rueda del touchpad se reconoce porque no lleva la tecla Ctrl pulsada, va en píxeles y trae deltaY de menos de 50 px por evento (el criterio de pdf.js; una muesca de rueda son unos 100 px), y amplía escala × e^(−deltaY/100). Así lo codifican Chromium y Firefox: deltaY = −100·ln(escala). Con el ratón, Ctrl+rueda sigue en pasos.
    - El tope empezó en 10 px y falló en la CI de Linux: el pellizco sintético amplió ×1,34 en lugar de ×1,5. Con la máquina cargada, Chromium junta eventos: con la CPU frenada ×6 (`Emulation.setCPUThrottlingRate`), 6 eventos con deltaY de hasta −11, y el que pasaba de 10 contaba como rueda.
    - El punto bajo los dedos se desviaba hasta 4,8 px con el pellizco táctil (1 de cada 12 repeticiones con 4 workers; el test pide 4). Dos causas: cada paso del pellizco partía del desplazamiento ya redondeado a píxel entero por el contenedor, y el error se sumaba (ahora parte del exacto del paso anterior si la vista no se ha movido: `zoomScrollBase`); y el navegador manda un `pointermove` por dedo, así que entre uno y otro el punto medio está desplazado (hasta 11 px): el zum táctil se aplica una vez por fotograma, con los dos dedos movidos. Después, 24 de 24 con 6 workers.
  - En el escritorio de Windows, el pellizco del touchpad no hacía nada (cierre de H1, probado a mano por el mantenedor). wry pone `IsPinchZoomEnabled` igual que `zoomHotkeysEnabled`, que Tauri deja en false, y así WebView2 tira el pellizco del touchpad. Medido por CDP (`Input.synthesizePinchGesture`): la página no recibía ningún evento. El táctil sí llegaba, como punteros.
    - Corrección: `enable_pinch` (src-tauri) activa solo `IsPinchZoomEnabled`. `IsZoomControlEnabled` sigue desactivado: `zoomHotkeysEnabled` inyectaría en macOS y Linux un zum de toda la página.
    - Para que el zum de página de WebView2 no amplíe la interfaz, en el escritorio la interfaz cancela Ctrl+rueda fuera del visor y pone `touch-action: pan-x pan-y` en la raíz.
- Test primero (E2E-web): el tamaño pintado (± 1 px) y el centro conservado. El pellizco, a mano, una vez.
  - Además, por CDP (`Input.synthesizePinchGesture`, touchpad y táctil): Playwright en Chromium y la comprobación `pellizco` del escritorio. Pellizcar amplía el zum y el punto bajo los dedos se queda en su sitio (± 4 px); el escritorio comprueba también que la interfaz no se amplía (`visualViewport.scale` 1) y que en la barra no pasa nada. En Firefox, Ctrl+rueda.

**T-22 · Girar la vista.** Criterios: CA4, CA10 (giro).
- Qué: girar con R y Shift+R o desde el menú; cada pestaña conserva su giro.
- Test primero (E2E-web): CA4 (giro) y el giro de CA10.

**T-23 · Ir a página y «Página n de N».** Criterios: CA4.
- Qué: el diálogo de Ctrl+G y la pastilla, que aparece al desplazarse y se recoge al parar.
- Test primero (E2E-web): CA4.

**T-24 · Panel lateral.** Criterios: CA6, CA5 (miniaturas).
- Qué:
  - se abre con F4 o desde el menú, y mide 232 px;
  - el conmutador Miniaturas | Índice;
  - miniaturas virtualizadas (≤ 30 en el DOM), con la actual marcada;
  - el índice, en árbol.
- Test primero (E2E-web): CA6.

**T-25 · Enlaces.** Criterios: CA7.
- Qué:
  - una capa de enlaces sobre cada página montada, que sigue el zum y el giro;
  - un enlace interno va a su destino;
  - un enlace `http`, `https` o `mailto` pide confirmación. En la web, al aceptar, se abre con `window.open(url, '_blank', 'noopener,noreferrer')`. En el escritorio, con la orden de Rust `open_external`, que usa `tauri-plugin-opener` y vuelve a comprobar el esquema;
  - cualquier otro enlace no hace nada;
  - la política de esquemas es una función pura que comparten la web y el escritorio.
- Test primero:
  - vitest de la política: `http`, `https` y `mailto` sí; `file:`, `ms-msdt:`, `ms-settings:`, `javascript:`, `data:`, un esquema propio, y variantes con mayúsculas o espacios, no;
  - `cargo test` de `open_external`;
  - E2E-web con `enlaces.pdf`: aceptar abre una ventana nueva con la URL y la app no hace ninguna petición; `file:` y el esquema propio no piden confirmación ni abren ninguna ventana;
  - en el escritorio, a mano, una vez.

**T-26 · Memoria a zum máximo.** Criterios: CA5.
- Qué: un modo nuevo de `measure-desktop.mjs` (`--ca5`), con zum máximo y el panel de miniaturas abierto y recorrido. Se ejecuta una vez, fuera de la suite, en las configuraciones pc y alta-densidad.
- Test primero: la medida misma (pico < 700 MB, reposo a 60 s < 400 MB).

**T-27 · Cierre del tramo 2.** Criterios: CA4, CA5, CA6, CA7, y ya completos CA10 (página, zum y giro) y CA12 (con el zum).
- Qué: recorrido E2E-web con zum, giro, ir a página, panel, índice, miniatura y enlaces; REPORTE, y parada.
- Test primero: el recorrido.

## Tramo 3 — Buscar, seleccionar, modo noche y robustez (F-04, F-05, F-08, D-04, D-05, P5)

**T-28 · Fixtures del tramo 3.** Criterios: CA8, CA9.
- Qué: `texto.pdf` y `sin-texto.pdf`.
- Test primero (vitest): el generador es determinista, y PDFium extrae el texto conocido.

**T-29 · Motor: búsqueda.** Criterios: CA8.
- Qué: el texto normalizado y la búsqueda por tramos (ver la decisión).
- Test primero (`core.test.ts`):
  - «busqueda» encuentra el número esperado de apariciones;
  - «año» encuentra «año» y «AÑO», y «ano» da 0;
  - funciona con el guion de fin de línea y con los saltos de línea;
  - los rectángulos caen dentro de la página;
  - `sin-texto.pdf` da 0;
  - una búsqueda se puede cancelar.

**T-30 · Búsqueda en la interfaz.** Criterios: CA8.
- Qué:
  - el campo de la maqueta, con contador, anterior, siguiente y cerrar dentro;
  - resaltados naranja (la actual) y amarillo (las demás);
  - pide tramos desde la página actual, con vuelta, y cancela al cambiar el texto;
  - cada pestaña conserva su búsqueda.
- Test primero (E2E-web): CA8, incluidos los huecos entre fotogramas (≤ 200 ms) y el primer resultado en menos de 2 s con el PDF de 1.000 páginas.

**T-31 · Motor: texto con posiciones.** Criterios: CA9.
- Qué: `textRuns(id, page)` devuelve trozos de texto con su rectángulo, en orden de lectura (`FPDFText_CountRects` y `FPDFText_GetBoundedText`).
- Test primero (`core.test.ts`): la línea conocida de `texto.pdf` sale entera y en su sitio.

**T-32 · Capa de texto y selección.** Criterios: CA9.
- Qué:
  - una capa transparente por página montada, que sigue el zum y el giro;
  - la selección es la nativa del navegador, con el color de la maqueta;
  - Ctrl+C es el copiar nativo;
  - la pastilla «Copiar» (`navigator.clipboard.writeText`) aparece sobre la selección.
- Test primero (E2E-web): CA9. El portapapeles se lee con permiso en Chromium; en Firefox y WebKit, desde el texto del evento `copy`.

**T-33 · Modo noche.** Criterios: CA13.
- Qué:
  - la opción `invert` de `render` (ver la decisión);
  - el control segmentado Sistema | Claro | Oscuro y el interruptor de invertir, en el menú;
  - los atajos T e I;
  - las dos opciones se guardan en los ajustes.
- Test primero (E2E-web): los colores de la barra, un píxel de la página, `prefers-color-scheme` emulado, y que todo sigue igual tras recargar.

**T-34 · Guardado comprobado (D-04).** Criterios: CA18.
- Qué, en la interfaz: `Platform.saveAs` comprueba con el motor que los bytes abren (operación `verify`, que abre y cierra sin dejar ningún documento) y manda su SHA-256 (`crypto.subtle`) en una cabecera.
- Qué, en Rust:
  - escribe el temporal, lo vuelca a disco (fsync), lo vuelve a leer y compara su hash con `sha2` antes de renombrar;
  - si algo falla, borra el temporal.
- Códigos de error nuevos: `not_a_pdf` (interfaz) e `integrity` (Rust).
- Test primero:
  - `cargo test`: con un hash distinto, el destino queda intacto y no queda temporal;
  - vitest: `saveAs` no llama a Rust con bytes ilegibles;
  - E2E-escritorio: CA18.

**T-35 · Caída del Worker (P5).** Criterios: CA21.
- Qué:
  - el motor sabe qué documentos tienen peticiones en curso;
  - al morir el Worker, la app reabre los demás en su página, su zum y su giro: en el escritorio, `reopen(ref)` los lee otra vez del disco; en la web, desde el `File`;
  - la pestaña que estaba en curso muestra el aviso;
  - gancho `killWorker(docId)`: lanza una petición lenta sobre ese documento y termina el Worker por el mismo camino que una caída real.
- Test primero: E2E-web y E2E-escritorio de CA21.

**T-36 · Linux real (D-05).** Criterios: CA19, y la instancia única de Linux de CA2.
- Qué:
  - build de Linux en Ubuntu, dentro de WSL2;
  - comprobación por WebDriver (`tauri-driver` y `WebKitWebDriver`) con un cliente W3C mínimo sobre `fetch` (`tools/linux-check.mjs`, sin dependencias npm);
  - pasos: abrir el PDF de 1.000 páginas por argumento, recorrerlo, crear un Highlight con el gancho, guardar sobre la copia abierta por argumento (una ruta que D-01 permite), reabrirla y comprobar la anotación;
  - un segundo lanzamiento con otro PDF abre una segunda pestaña;
  - el tiempo de primera página va al reporte;
  - se ejecuta una vez, fuera de la suite.
- Paso humano previo: instalar en WSL los paquetes de compilación de Tauri y `webkit2gtk-driver`, porque necesita sudo.
- Test primero: la comprobación misma.

**T-37 · Cierre del tramo 3 y de H1.** Criterios: CA16, CA15, CA14 (todos los atajos) y CA20.
- Qué:
  - el recorrido completo de CA16, en Chromium, Firefox y WebKit;
  - el test de red, sobre ese recorrido;
  - la suite completa, que lanza el mantenedor y tiene que quedar por debajo de 10 min;
  - nota en `changelog.md`;
  - REPORTE, y parada.
- Test primero: el recorrido de CA16.
