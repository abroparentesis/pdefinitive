# 001 — Lectura (H1)

> **Estado:** APROBADA (2026-12-03).
> **Hito:** H1 (brief §6): F-01 a F-08, más la deuda D-01, D-04 y D-05 de `specs/000-viabilidad/tasks.md`. El mantenedor decidió las preguntas P1 a P7 del borrador el 2026-12-03; cada decisión está en su sección.
> **Cambios tras aprobarla** (el arquitecto con el mantenedor):
> - 2026-12-03: la ñ en F-04 y CA8, y la raya de la pestaña activa en «Aspecto».
> - 2026-12-07: CA4 pide también la nitidez por encima del tope de la base: la zona visible, píxel a píxel con el motor y sin costuras entre teselas, como mucho 300 ms después de parar.
> - 2026-12-08: CA4 escribe la tolerancia de las teselas tal como se comprueba: cada tesela, píxel a píxel con el render de su región; la zona visible, cubierta sin huecos ni solapes y a 2 niveles o menos (de 255) de un render único, porque PDFium no es invariante a la traslación.
> - 2026-12-08: WebKit se comprueba solo en la CI de Linux (Ubuntu, imagen oficial de Playwright). En local, Chromium y Firefox: el WebKit de Playwright para Windows deja procesos vivos al cerrar y llegó a dejar de componer fotogramas («Cómo se comprueban»).

## Objetivo
Leer uno o varios PDF con comodidad, igual en la web y en el escritorio:
- abrirlos de cualquiera de las formas habituales;
- moverse por ellos, buscar y copiar texto;
- volver a cada documento donde se dejó.

A primera vista, solo el documento y una barra fina.

## Requisitos

### F-01 Abrir
- Formas de abrir:
  - por el diálogo (Ctrl+O o desde el menú);
  - arrastrando y soltando sobre la ventana, en la web y en el escritorio;
  - en el escritorio, por argumento. Con la app cerrada, como en H0. Con la app abierta, en Windows y Linux, la instancia única abre el fichero como pestaña nueva en la ventana que ya está, sin una segunda instancia.
- La asociación con `.pdf` y el «Abrir con» de macOS pasan a H5 (ver «Fuera de alcance»).
- PDF con contraseña:
  - la app la pide;
  - si es incorrecta, lo dice y deja reintentar;
  - cancelar no abre nada;
  - la contraseña no se guarda en ningún sitio.
- Si lo que se elige o se suelta no es un PDF legible, sale un aviso y la app sigue (RNF-05).
- Abrir un fichero que ya está abierto activa su pestaña. Se considera el mismo fichero si tiene la misma ruta (escritorio) o el mismo nombre, tamaño y fecha (web).

### F-02 Ver
- Desplazamiento continuo virtualizado, como en H0: nunca más de 10 páginas en el DOM.
- Zum:
  - ajustar al ancho;
  - ajustar a la página;
  - porcentaje, de una lista (50, 75, 100, 125, 150, 200, 300, 400) o escrito, entre 25 % y 400 %;
  - Ctrl++ y Ctrl+−;
  - Ctrl+rueda;
  - pellizco (trackpad, pantalla táctil).
- 100 % es el tamaño real: 1 pt PDF = 1/72 de pulgada = 4/3 px CSS.
- Al abrir un documento por primera vez, el zum es ajustar al ancho sin pasar del 150 %, como en H0.
- Al cambiar el zum, no salta la vista:
  - con rueda o pellizco, el punto bajo el puntero queda donde estaba;
  - con teclado o con la lista, se mantiene el centro de la vista.
- `tasks.md` decide cómo se pinta a zum alto (teselas de la zona visible o tope de resolución), sin superar RNF-03 ni los límites de canvas de WebKit.
- Girar la vista 90° a la derecha o a la izquierda. Gira todas las páginas, solo en la vista: girar páginas en el fichero es F-14.
- Ir a página (Ctrl+G), por número de página física, de 1 a N. Con un número fuera de rango, la app lo dice y la vista no se mueve.
- Mientras se desplaza aparece «página n de N», que se recoge al parar.

### F-03 Navegar
- Panel lateral izquierdo, plegado al abrir. Se despliega y se pliega con F4 o desde el menú, que muestra el atajo. No tiene botón fijo.
- El panel tiene dos vistas, Miniaturas e Índice. La de Anotaciones llega con H2.
- Miniaturas:
  - virtualizadas, nunca más de 30 en el DOM;
  - la de la página actual, marcada;
  - un clic va a esa página.
- Índice:
  - árbol plegable con los marcadores del PDF;
  - un clic va al destino: la página y, si el marcador la trae, la posición;
  - si el PDF no tiene marcadores, la vista lo dice.
- Enlace interno (destino en el documento): un clic va al destino.
- Enlace externo: solo se abren los de esquema `http`, `https` y `mailto`.
  - Un clic pide confirmación mostrando la dirección completa.
  - Al aceptar, en el escritorio se abre en el navegador del sistema; en la web, en una pestaña nueva del navegador, sin acceso a la app.
  - La petición nunca la hace la app (RNF-04).
- Un enlace con cualquier otro esquema (`file:`, `ms-msdt:`, `ms-settings:`, `javascript:`, esquemas propios…) no se abre nunca, ni pidiendo confirmación.
- Tampoco se ejecuta nunca ninguna otra acción de enlace: abrir otro fichero, lanzar un programa, JavaScript.

### F-04 Buscar
- Ctrl+F lleva al campo de búsqueda de la barra.
- Se busca en todo el documento activo, sin distinguir mayúsculas ni acentos:
  - las tildes y la diéresis se ignoran: «busqueda» encuentra «Búsqueda», y «pinguino», «pingüino»;
  - la ñ y la Ñ son letras propias, no una n con acento: «ano» no encuentra «año».
- Resultados:
  - todas las coincidencias de las páginas a la vista, resaltadas, y la actual con un resaltado distinto;
  - «n de m»;
  - siguiente con Enter o F3, anterior con Shift+Enter o Shift+F3, con vuelta al principio;
  - Esc cierra la búsqueda y quita los resaltados.
- La búsqueda corre en el Worker y por partes:
  - los resultados llegan mientras busca;
  - la interfaz no se congela (constitución §5);
  - cambiar el texto cancela la búsqueda anterior.
- En un PDF sin texto (escaneado), el resultado es «sin coincidencias».

### F-05 Seleccionar y copiar texto
- El texto se selecciona arrastrando, dentro de una página o entre páginas seguidas que estén a la vista a la vez. Un doble clic selecciona una palabra.
- Ctrl+C, o «Copiar» en la pastilla flotante, copia el texto seleccionado en orden de lectura y con sus saltos de línea.
- La pastilla aparece junto a la selección y se recoge al quitarla.
  - En H1 solo tiene «Copiar».
  - Resaltar, subrayar y nota llegan con H2 (brief §5).

### F-06 Pestañas
- Una pestaña por documento, en la tira de la izquierda de la barra.
  - Muestra el nombre, recortado con puntos suspensivos; el nombre completo sale como texto de ayuda.
  - Tiene su botón de cerrar.
- Un documento nuevo se abre con Ctrl+O, desde el menú o soltándolo: la tira no tiene botón «+».
- Cambiar de pestaña: clic, o Ctrl+Tab y Ctrl+Shift+Tab.
- Cerrar: la × de la pestaña, Ctrl+W o clic central.
  - Al cerrar una, se activa la de al lado.
  - Al cerrar la última, vuelve la pantalla vacía.
- Cada pestaña conserva su posición, su zum, su giro y su búsqueda.
- Solo la pestaña activa tiene páginas en el DOM. Cerrar una pestaña cierra su documento en el motor.
- En la web, el navegador se reserva Ctrl+W, Ctrl+Tab y Ctrl+Shift+Tab: allí son Alt+W, Alt+AvPág y Alt+RePág. Es la única diferencia de atajos entre plataformas (constitución §6).
- RNF-05: un PDF que falla al abrir o al pintar falla solo en su pestaña, con un aviso; las demás siguen.
- Si el Worker muere, se reinicia (ADR-002, que no cambia):
  - reabre solos los demás documentos, cada uno en su posición: en el escritorio, leyéndolos otra vez del disco; en la web, desde el `File` que ya tiene;
  - el documento que estaba en curso cuando cayó no se reabre solo, para no entrar en un bucle de caídas: su pestaña muestra el error.

### F-07 Recientes y posición
- Lista de recientes: los 10 últimos, del más reciente al más antiguo, en la pantalla vacía y en el menú.
- Cada documento se reabre donde se dejó: página, posición dentro de la página y zum. La posición se guarda:
  - al dejar de desplazarse, con un pequeño retardo;
  - al cambiar de pestaña y al cerrarla;
  - cuando la pestaña del navegador se oculta;
  - al cerrar la app.
- Según ADR-004:
  - el documento se identifica por el primer elemento de su `/ID`, que no cambia al guardar; si no tiene `/ID`, por ruta (en la web, nombre), tamaño y fecha;
  - si se abre un documento con el mismo `/ID` que un reciente de otra ruta:
    - si la ruta antigua ya no existe, es el mismo fichero movido: su entrada sustituye a la antigua y hereda la posición;
    - si la ruta antigua sigue existiendo, es una copia: quedan las dos entradas en la lista, cada una con su posición;
    - en la web, que no puede comprobar si un fichero sigue existiendo, se trata siempre como movido;
  - los datos van en JSON versionado (`"version": 1`), en el directorio de datos de la app (escritorio) o en IndexedDB (web), siempre a través de `Platform`.
- Escritorio: un clic en un reciente lo abre sin diálogo. Si el fichero ya no existe, la app lo dice y lo quita de la lista.
- Web: el navegador no deja reabrir un fichero sin que el usuario lo elija.
  - Un clic en un reciente abre el diálogo. Si se elige ese documento, vuelve a la posición guardada.
  - Es una diferencia declarada (constitución §6). Guardar los handles de la File System Access API se decide en H2, cuando esa API llegue para guardar.
- Un fichero de datos ilegible, o de otra versión, no impide arrancar: la app empieza con la lista vacía y los ajustes por defecto.

### F-08 Modo noche
- Tema de la interfaz: Sistema (por defecto, sigue `prefers-color-scheme`), Claro u Oscuro. Se elige desde el menú o con su atajo.
- Invertir los colores de las páginas, aparte del tema, también desde el menú o con su atajo.
- Las dos opciones se guardan en los ajustes (ADR-004) y se conservan al reiniciar.

### Común
- Todo texto nuevo pasa por i18n, en español y en inglés (F-16).
- Teclado (constitución §4; base de F-17):
  - toda acción de H1 tiene atajo y se puede hacer sin ratón;
  - el menú muestra el atajo junto a cada acción;
  - los atajos que esta spec no fija (girar, tema, invertir páginas) los fija `tasks.md`, sin chocar con los que se reservan los navegadores o el sistema operativo.
- El botón «Abrir» de H0 sale de la barra. Sigue en la pantalla vacía, en el menú y en Ctrl+O.
- RNF-02:
  - la primera página sigue por debajo de 1 s (humo, < 2 s);
  - zum y desplazamiento, sin tirones;
  - el motor sigue en el Worker.
- RNF-03 se sigue cumpliendo con el panel de miniaturas abierto y a cualquier zum.
- RNF-04: la CSP no cambia (ningún origen remoto) y la app no hace ninguna petición de red.

### Deuda de H0 que se resuelve en H1
- **D-01, ampliada a la lectura:** `write_atomic` y `read_file` solo aceptan dos tipos de ruta:
  - las que el usuario eligió en esta sesión: en el diálogo de abrir o de guardar, por argumento, con la instancia única o soltándolas;
  - las de recientes.

  Cualquier otra se rechaza sin leer ni escribir nada.
- **D-04:** el guardado de escritorio comprueba el resultado antes de sustituir el destino.
  - El motor comprueba que los bytes abren antes de mandarlos a Rust.
  - Rust escribe el temporal, lo vuelca a disco (fsync) y comprueba que su hash coincide con el de los bytes antes de renombrar.
  - Si algo falla, el destino queda intacto, el temporal se borra y `saveAs` falla con un error propio.
  - Rust sigue sin interpretar PDF (ADR-001).
- **D-05:** ejecutar una vez la app de escritorio en Linux real (WSLg, WebKitGTK). Playwright WebKit no es WebKitGTK.

## Aspecto (maqueta aprobada)
El mantenedor revisó y aprobó la maqueta el 2026-12-03 (brief §5).
- **Tipografía de la interfaz:** la del sistema (`system-ui`). Ninguna fuente empaquetada.
- **Barra:**
  - 40 px de alto, fondo de superficie y un borde inferior fino;
  - pestañas como lengüetas, cada una con su nombre recortado con puntos suspensivos y su ×;
  - la activa toma el fondo del área de lectura y lleva arriba una raya de 2 px del color de acento, para que su estado tenga al menos 3:1 frente a la barra (WCAG 1.4.11);
  - a la derecha, en este orden: buscar, zum y menú (icono de tres rayas).
- **Buscar:**
  - campo fijo de unos 220 px, con icono de lupa y el texto «Buscar»;
  - al buscar, dentro del mismo campo: contador «n de m», anterior, siguiente y cerrar;
  - borde de acento mientras está activo.
- **Zum:** un solo botón que muestra el valor (porcentaje, «Ancho» o «Página») y abre la lista. La barra no tiene botones + y −.
- **Menú,** en este orden y con separadores entre los grupos:
  1. Abrir… (Ctrl+O) y Recientes ›
  2. Ir a página… (Ctrl+G), Panel lateral (F4), Girar a la derecha y Girar a la izquierda
  3. Tema (Sistema | Claro | Oscuro, en un control segmentado dentro del menú) e Invertir páginas (interruptor)
  4. Cerrar pestaña (Ctrl+W)
- **Área de lectura:** fondo gris claro; páginas con borde fino y sin sombra (H0 la quitó por rendimiento en WebKit).
- **«Página n de N»:** pastilla oscura translúcida, centrada abajo.
- **Búsqueda:** la coincidencia actual en naranja y las demás en amarillo. Se distinguen por luminosidad, no solo por tono.
- **Selección de texto:** azul translúcido.
- **Pastilla «Copiar»:** oscura, con icono, sobre la selección.
- **Panel lateral:** unos 232 px de ancho, con un conmutador segmentado Miniaturas | Índice arriba. La miniatura actual lleva borde de acento y su número.
- **Pantalla vacía:**
  - zona de soltar con borde discontinuo: «Suelta aquí un PDF», «o» y el botón «Abrir…» con «Ctrl+O» al lado;
  - debajo, «Recientes»: nombre, carpeta y «pág. n de N» de cada uno. En la web no hay carpeta.
- **Paleta de partida.** `tasks.md` la convierte en tokens, con un test de contraste (texto ≥ 4,5:1).

  | Token | Claro | Oscuro |
  |---|---|---|
  | Superficie | #FFFFFF | #222326 |
  | Área de lectura | #F3F3F1 | #17181A |
  | Borde | #E2E2DE | #34363A |
  | Texto | #1F1F1C | #E8E8E6 |
  | Texto secundario | #5E5E58 | #A7A7A2 |
  | Acento | #2F5BD3 | #8AA9FF |

  Coincidencias de búsqueda #FFE896, y la actual #FFAE3D. Selección `rgba(47, 91, 211, 0.24)`.
- **Diálogo de contraseña, confirmación de enlace, indicación de soltar y vista Índice:** el mismo estilo, sin maqueta propia.

## Interfaz nueva (constitución §4)

| Elemento | Cuándo se ve | Por qué tiene que estar a la vista |
|---|---|---|
| Tira de pestañas (izquierda de la barra) | Fijo, con algún documento abierto | Dice qué documento se está leyendo y es la única forma visible de cambiar entre varios. Brief §5. |
| Buscar (derecha de la barra) | Fijo, con documento | Se usa en casi todas las sesiones. Brief §5. El contador, anterior, siguiente y cerrar solo aparecen al buscar. |
| Zum (derecha de la barra) | Fijo, con documento | Se cambia en casi todas las sesiones y muestra el zum actual. Brief §5. Un solo botón; la lista se abre al pulsarlo. |
| Menú (derecha de la barra) | Fijo | Recoge todo lo que no se usa en casi todas las sesiones, con su atajo al lado. Brief §5. Contenido, en «Aspecto». |
| Pantalla vacía: zona para soltar, «Abrir…» y recientes | Sin documento | Sin documento no hay otra cosa que hacer. Brief §5. |
| Indicación de soltar | Mientras se arrastra un fichero sobre la ventana | Dice que se puede soltar y que se abrirá. |
| Diálogo de contraseña | Al abrir un PDF protegido | Sin la contraseña, el PDF no se puede abrir. |
| Panel lateral (Miniaturas, Índice) | Plegado; se abre con F4 o desde el menú | Para navegar por un documento largo. Brief §5. Sin botón fijo. |
| «Página n de N» | Mientras se desplaza | En un documento largo, para saber dónde se está sin un contador fijo en la barra. |
| Ir a página | Con Ctrl+G o desde el menú | Para saltar a una página concreta. Solo aparece cuando se pide. |
| Pastilla «Copiar» | Con texto seleccionado | Para copiar sin saber el atajo. Brief §5. |
| Confirmación de enlace externo | Al pulsar un enlace `http`, `https` o `mailto` | El enlace saca de la app: hay que ver adónde lleva antes de ir. |
| Aviso de error | Cuando algo falla | RNF-05. Ya existe en H0. |

## Criterios de aceptación

**Cómo se comprueban, salvo que el criterio diga otra cosa:**
- Con Playwright sobre el build web: en Chromium y Firefox, en local y en la CI; en WebKit, en la CI de Linux (Ubuntu, con la imagen oficial de Playwright).
- Con fixtures nuevos generados por `tools/generate-fixtures.mjs`:
  - uno con contraseña;
  - uno con índice anidado;
  - uno con enlaces internos, externos (`http`, `https`, `mailto`) y de otros esquemas y tipos (`file:`, un esquema propio, lanzar un programa, JavaScript);
  - uno con un texto conocido.
- Lo que depende de la plataforma (abrir, soltar, instancia única, recientes, enlaces externos, guardado, caída del Worker) se ejerce también en la app de escritorio de Windows: por CDP, como `tools/measure-desktop.mjs`, o a mano donde se indica.
- Los criterios con el PDF de 1.000 páginas se saltan si no existe `corpus/`.

**Criterios:**
- **CA1 (F-01):** el diálogo (Ctrl+O, el botón de la pantalla vacía y el menú) y soltar un PDF sobre la ventana, con o sin documento abierto, lo abren en una pestaña nueva. Soltar un fichero que no es PDF muestra un aviso y no abre pestaña. Abrir otra vez un fichero ya abierto activa su pestaña.
- **CA2 (F-01, escritorio):**
  - `pdefinitive.exe <pdf>` abre ese PDF.
  - Lanzarlo otra vez con otro PDF, con la app abierta, lo abre como segunda pestaña en la misma ventana, y no queda un segundo proceso de la app.
  - En Linux, la instancia única se comprueba igual, una vez, en la sesión de WSLg de CA19.
  - Soltar un PDF desde el Explorador de Windows: a mano, una vez.
- **CA3 (F-01):** al abrir un PDF con contraseña, la app la pide. Si es incorrecta, lo dice y deja reintentar; con la correcta, lo abre; cancelar no abre pestaña.
- **CA4 (F-02):**
  - Con ajustar al ancho, ajustar a la página, 100 %, un porcentaje escrito, Ctrl++ / Ctrl+− y Ctrl+rueda, la página se pinta del tamaño esperado (± 1 px), y la que estaba en el centro de la vista sigue en el centro.
  - Con devicePixelRatio 1, 1,5 y 2 (emulado), el lienzo de la página tiene tamaño CSS × devicePixelRatio píxeles (± 1) y su contenido coincide píxel a píxel con el render directo del motor a esa escala. Vale por debajo del tope de la base que fija `tasks.md` (8,5 MP y 4.096 px de lado por página), que la vista por defecto (ajustar al ancho, hasta 150 %) no alcanza con devicePixelRatio de hasta 2 en A4 ni en Carta; por encima, el lienzo se queda en el tope.
  - Por encima del tope de la base, como mucho 300 ms después de parar el desplazamiento o el zum, la zona visible está cubierta de teselas nítidas:
    - cada tesela coincide píxel a píxel con el render directo del motor de su región, a esa escala;
    - juntas cubren la zona visible sin huecos ni solapes;
    - y quedan a 2 niveles o menos (de 255) de un render único de la zona entera, porque PDFium no es invariante a la traslación: el mismo punto, con otro origen de mapa de bits, sale con ±1–2 niveles en los bordes suavizados.

    Se comprueba en Chromium a 300 % y 400 %, con devicePixelRatio 1,5 y 2.
  - Girar la vista pone la página apaisada; cuatro giros la dejan como estaba.
  - En el PDF de 1.000 páginas, Ctrl+G con 500 deja arriba la página 500. Un número fuera de rango no mueve la vista.
  - «Página n de N» aparece al desplazarse y se recoge al parar.
  - Pellizco en un trackpad: a mano, una vez, en el escritorio.
- **CA5 (F-02, RNF-02, RNF-03):**
  - Al recorrer 50 páginas seguidas del PDF de 1.000 a 400 %, nunca hay más de 10 páginas en el DOM.
  - En la app de escritorio, una vez, con zum máximo y con el panel de miniaturas abierto y recorrido: pico < 700 MB y reposo a 60 s < 400 MB, medidos con `measure-desktop.mjs`.
- **CA6 (F-03):**
  - El panel está plegado al abrir y F4 lo despliega.
  - Miniaturas: al recorrer las 1.000, nunca hay más de 30 en el DOM. Un clic en la miniatura 10 lleva a la página 10, y esa miniatura queda marcada.
  - Índice: el fixture muestra su árbol anidado, y un clic lleva al destino. En un PDF sin marcadores, la vista lo dice.
- **CA7 (F-03):**
  - Un enlace interno lleva a su página de destino.
  - Un enlace `https` pide confirmación mostrando la URL. Cancelar no hace nada. Aceptar abre una ventana nueva con esa URL (web), sin que la página de la app haga la petición.
  - Un enlace `mailto` también pide confirmación.
  - Un enlace `file:` y otro con un esquema propio no piden confirmación ni abren nada.
  - Un enlace con acción de lanzar un programa no hace nada.
  - En el escritorio, aceptar abre el navegador del sistema: a mano, una vez.
- **CA8 (F-04):**
  - Ctrl+F y «busqueda» encuentran en el fixture las apariciones de «Búsqueda» y «búsqueda», con «n de m» correcto.
  - «año» encuentra las apariciones de «año» y «AÑO», y «ano» no encuentra ninguna.
  - Enter y Shift+Enter las recorren, con vuelta al principio, y las coincidencias de la página a la vista quedan resaltadas.
  - Esc lo quita todo.
  - En el PDF de 1.000 páginas, el primer resultado se ve en menos de 2 s (humo). Mientras busca, ningún hueco entre fotogramas (`requestAnimationFrame`) pasa de 200 ms. El tiempo total real va al reporte.
- **CA9 (F-05):**
  - Seleccionar arrastrando una línea conocida del fixture y pulsar Ctrl+C deja en el portapapeles exactamente ese texto.
  - «Copiar», en la pastilla, hace lo mismo; la pastilla desaparece al quitar la selección.
  - Una selección que cruza dos páginas seguidas copia el texto de las dos, en orden.
- **CA10 (F-06):** con tres PDF abiertos y los atajos de cada plataforma:
  - al cambiar de pestaña con clic o con el atajo, cada una conserva su página, su zum y su giro;
  - solo la pestaña activa tiene páginas en el DOM;
  - cerrar la activa activa la de al lado, y cerrar la última devuelve la pantalla vacía;
  - el motor ya no tiene abierto el documento de una pestaña cerrada.
- **CA11 (RNF-05):** con dos pestañas abiertas, abrir `fixtures/corrupto.pdf` da un aviso y no deja ninguna pestaña rota. Las otras dos siguen desplazándose y pintando.
- **CA12 (F-07):**
  - Web: abrir el fixture, ir a la página 3 a 150 %, cerrar la pestaña y recargar. El fixture aparece el primero en recientes; al abrirlo otra vez, está en la página 3 a 150 %.
  - Sin cerrar nada, la posición guardada (leída con el gancho de pruebas) ya es la nueva al dejar de desplazarse y al ocultarse la pestaña del navegador.
  - Escritorio, por CDP: lo mismo, cerrando y relanzando la app y abriendo desde el reciente, sin diálogo.
  - Un reciente borrado del disco da un aviso y sale de la lista.
  - Un fichero de datos corrupto no impide arrancar.
- **CA13 (F-08):**
  - Oscuro cambia los colores de la barra, el panel y el menú, y no cambia las páginas.
  - Invertir oscurece el fondo blanco de la página (un píxel de muestra) y no cambia el tema.
  - Con Sistema, el tema sigue a `prefers-color-scheme`, emulado en el test.
  - Tras recargar, las dos opciones siguen como estaban.
- **CA14 (común):** un test recorre la tabla de atajos y cada acción de H1 se ejecuta con el suyo. Todo texto nuevo está en español y en inglés (`i18n.test.ts`).
- **CA15 (RNF-04):** el test de red cubre el recorrido de CA16, y toda petición es del mismo origen. La CSP de Tauri no cambia.
- **CA16 (recorrido de extremo a extremo, brief §6):** un solo test, en Chromium, Firefox y WebKit, con estos pasos:
  1. pantalla vacía;
  2. abrir dos PDF, uno por el diálogo y otro soltándolo, uno de ellos con contraseña;
  3. índice, miniatura y enlace interno;
  4. buscar;
  5. seleccionar y copiar;
  6. zum, girar e ir a página;
  7. cambiar de pestaña;
  8. tema oscuro e invertir páginas;
  9. cerrar y recargar;
  10. reabrir desde recientes en la misma posición.
- **CA17 (D-01):** en `cargo test` y en la app de escritorio, `write_atomic` a una ruta que el usuario no eligió falla sin crear ni tocar el fichero. A una ruta que se abrió por argumento, escribe.
- **CA18 (D-04):**
  - En la app de escritorio, con el gancho de pruebas:
    - guardar unos bytes que el motor no abre falla antes de llegar a Rust, deja el destino intacto, y `saveAs` da su error propio;
    - guardar unos bytes válidos sustituye el destino, y el resultado se reabre.
  - En `cargo test`, un temporal cuyo hash no coincide deja el destino intacto, se borra, y la orden da su error propio.
- **CA19 (D-05):** una vez, la app de escritorio en Ubuntu (WSLg, WebKitGTK):
  - abre el PDF de 1.000 páginas y se recorre entero;
  - se crea un Highlight con el gancho de pruebas, porque la herramienta llega con H2;
  - se guarda, y lo guardado se reabre con la anotación.

  El tiempo de primera página va al reporte. Es una comprobación puntual, fuera de la suite.
- **CA20 (suite):** `pnpm test` completo sigue por debajo de 10 min (constitución §7), y la CI sigue en verde.
- **CA21 (F-06, caída del Worker):** con tres pestañas abiertas, se mata el Worker con el gancho de pruebas mientras una de ellas tiene una petición en curso.
  - Las dos que no estaban en curso vuelven en su página y su zum.
  - La que estaba en curso muestra el aviso.
  - Se comprueba en la web y en la app de escritorio (CDP).
- **CA22 (D-01, lectura):** en `cargo test` y en la app de escritorio, `read_file` con una ruta que el usuario no eligió falla sin devolver nada. Con una ruta abierta por argumento o de recientes, lee.

## Fuera de alcance
- Subrayar, notas y guardar desde la interfaz (H2: F-09 a F-11), incluida la vista de Anotaciones del panel lateral. El gancho de pruebas se mantiene para CA18, CA19 y CA21.
- La asociación con `.pdf` y el «Abrir con» de macOS pasan a H5, con los instaladores: sin bundle no existen.
- Guardar los handles de la File System Access API para los recientes de la web: se decide en H2.
- Otros hitos:
  - formularios y firma (H3);
  - organizar y girar páginas en el fichero (H4);
  - imprimir (F-15, H5);
  - instaladores (H5).
- F-16 y F-17 completos, que son de H5: selector de idioma, lector de pantalla, contraste comprobado y reducción de movimiento. En H1, solo textos por i18n y teclado para lo nuevo.
- Etiquetas de página (`/PageLabels`): «ir a página» usa el número de página física.
- Buscar en varios documentos a la vez, con expresiones regulares o por palabra completa.
- OCR, no-objetivo de la fase 1: en un PDF escaneado no hay texto que buscar ni que copiar.
- Seleccionar texto más allá de las páginas que están a la vista.
- La deuda D-02 (F-11, H2) y D-03 (antes de H5).

## Preguntas abiertas
Ninguna. Las decisiones del mantenedor sobre P1 a P7 (2026-12-03) están en:
- P1: «Aspecto»;
- P2: F-03, F-06 e «Interfaz nueva»;
- P3: F-01 y «Fuera de alcance»;
- P4: F-07 y «Fuera de alcance»;
- P5: F-06 y CA21;
- P6: «Cómo se comprueban» y CA16;
- P7: «Deuda» y CA22.
