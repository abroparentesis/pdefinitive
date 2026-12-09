# Pdefinitive — Decisiones de arquitectura (ADR)

> **Regla:** ningún diseño de una funcionalidad contradice una ADR ACEPTADA. Cambiar una ADR aceptada exige una nueva que la sustituya, nunca editar la original en silencio.
> Las ADR marcadas PROPUESTA pasan a ACEPTADA cuando se confirman sobre la app que corre: en H0 o en la funcionalidad que las implementa.

| ADR | Título | Estado |
|---|---|---|
| ADR-001 | Stack: Tauri 2 + Svelte 5 + TypeScript, sin sidecar | ACEPTADA |
| ADR-002 | Motor de PDF: PDFium en WASM (`@embedpdf/pdfium`) en un Worker | ACEPTADA |
| ADR-003 | Qué se guarda en el PDF y cómo | PROPUESTA |
| ADR-004 | Datos propios de la aplicación | ACEPTADA |
| ADR-005 | Licencias admitidas | ACEPTADA |
| ADR-006 | Unicode-3.0 admitida en las dependencias | ACEPTADA |
| ADR-007 | Píxeles de una página: `ArrayBuffer` transferido (sustituye un punto de ADR-002) | ACEPTADA |

---

## ADR-001 — Stack
- **Estado:** ACEPTADA.
- **Decisión:**
  - Interfaz: **Svelte 5 + TypeScript + Vite**, con pnpm.
  - Escritorio: **Tauri 2** solo como envoltorio: ventana, diálogos, sistema de ficheros, asociación de `.pdf`, impresión si hace falta. Nada de lógica de PDF en Rust.
  - Web: el mismo build de Vite, estático, sin servidor.
  - Móvil (más adelante): Tauri 2 para Android e iOS con la misma interfaz.
- **Estructura:**
  - `src/engine/`: el Worker con PDFium y su API tipada. Único sitio que importa `@embedpdf/pdfium`.
  - `src/platform/`: interfaz `Platform` (abrir, guardar, guardar como, recientes, ajustes, firmas guardadas) con dos implementaciones: `tauri.ts` y `web.ts`. La interfaz no sabe en cuál corre.
  - `src/ui/`: componentes Svelte.
  - `src-tauri/`: configuración y plugins; Rust mínimo.
- **Descartado:**
  - *Sidecar de Python* (lo de Códex): no corre en la web ni en el móvil.
  - *Electron:* más memoria y peso; Tauri ya cubre las cinco plataformas.
- **Consecuencias:** dos lenguajes (TypeScript y un poco de Rust de configuración). En Mac y Linux la WebView es WebKit, no Chromium: los tests e2e corren también en WebKit.

## ADR-002 — Motor de PDF
- **Estado:** ACEPTADA.
- **Decisión:** **PDFium compilado a WASM**, tal como lo publica `@embedpdf/pdfium` (MIT; PDFium, Apache-2.0). Solo ese paquete: ni el visor ni los complementos de EmbedPDF. El `.wasm` se sirve desde la propia app, nunca desde un CDN.
- **El motor corre en un Web Worker.** Contrato:
  - Todo es asíncrono y por identificador de documento; varios documentos abiertos a la vez (pestañas).
  - Pintar una página devuelve un `ImageBitmap` transferido (sin copia) a una escala dada; las peticiones obsoletas se cancelan. *Punto sustituido por ADR-007.*
  - Operaciones: abrir (con contraseña), metadatos, índice, texto y posiciones de caracteres, buscar, enlaces, anotaciones (leer, crear, editar, borrar), formularios, páginas (girar, mover, borrar, importar), aplanar, guardar (incremental o completo) a un `Uint8Array`.
  - Un fallo de PDFium cierra solo ese documento con un error; el Worker se reinicia si muere.
- **Descartado:**
  - *PDF.js:* reproduce peor algunos ficheros y no escribe anotaciones sin otra biblioteca. Su ventaja (JavaScript, más seguro que C++) se compensa ejecutando PDFium en WASM, aislado en el Worker.
  - *Visor completo de EmbedPDF:* acopla la interfaz a su diseño y concentra el riesgo de un proyecto joven.
  - *Compilar PDFium a WASM nosotros:* cadena de compilación de Google, inasumible para una persona.
  - *MuPDF:* AGPL.
- **Riesgo y salida:** si `@embedpdf/pdfium` se abandona, el contrato de `src/engine/` no cambia: se sustituye por otra compilación de PDFium a WASM.
- **H0 confirma:** primera página < 1 s con el PDF de 1.000 páginas; guardado de una anotación visible en Edge; el mismo código en la web y en el escritorio.

## ADR-003 — Qué se guarda en el PDF y cómo
- **Decisión:**
  - Subrayados y notas: **anotaciones PDF estándar** (`Highlight`, `Underline`, `StrikeOut` con `QuadPoints`; `Text` y `Popup` para las notas; `FreeText` si hace falta), con apariencia generada, para que se vean en cualquier lector.
  - Formularios: valores en los campos AcroForm, con apariencia regenerada.
  - Firma visual: anotación `Stamp` mientras se edita; **al guardar se aplana** en el contenido de la página.
  - **Guardado incremental** por defecto (no rompe firmas digitales ya presentes). Organizar páginas fuerza el guardado completo y avisa antes si el documento tiene firmas.
  - Escritura atómica: temporal junto al destino, comprobación de que el resultado abre, y renombrado. En la web, «Guardar» usa la File System Access API donde exista y, si no, descarga una copia.
- **Descartado:** guardar las anotaciones en una base de datos aparte. Se perderían al compartir el fichero y no se verían en otros lectores. La fase 2 (apuntes) lee las anotaciones del propio PDF.

## ADR-004 — Datos propios de la aplicación
- **Estado:** ACEPTADA.
- **Decisión:** solo tres cosas, en JSON versionado (`"version": 1`):
  - ajustes (tema, idioma, zum por defecto…);
  - recientes con la posición de cada documento, identificado por el `/ID` del PDF y, si no lo tiene, por ruta, tamaño y fecha;
  - firmas guardadas (imágenes PNG).
- **Dónde:** escritorio, el directorio de datos de la app que da Tauri; web, IndexedDB. Siempre a través de `Platform`.
- **Sin base de datos en la fase 1.** La fase 2 decidirá si la necesita.

## ADR-005 — Licencias admitidas
- **Código del proyecto:** MIT.
- **Dependencias admitidas:** MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD, Zlib, CC0-1.0, Unlicense; MPL-2.0 solo sin modificar; OFL-1.1 solo para fuentes.
- **Excluidas:** GPL, LGPL, AGPL, SSPL y cualquier licencia no comercial o sin licencia.
- **Comprobación:** un script de la suite lista las licencias de las dependencias de producción (npm y cargo) y falla ante una no admitida.

## ADR-006 — Unicode-3.0 admitida en las dependencias
- **Estado:** ACEPTADA.
- **Contexto:** en H0 (CA7), la comprobación de ADR-005 rechaza 19 crates de producción con licencia Unicode-3.0. Todos llegan con Tauri (ADR-001), no por una elección del proyecto:
  - `unicode-ident` (`(MIT OR Apache-2.0) AND Unicode-3.0`), vía `proc-macro2`;
  - `icu_*`, `zerovec`, `zerotrie`, `yoke`, `zerofrom`, `litemap`, `tinystr`, `writeable` y `potential_utf`, vía `tauri-utils` → `url` → `idna`.
- **Decisión:** además de las licencias de ADR-005, que no cambia, se admite **Unicode-3.0** (Unicode License v3) en las dependencias. Es una licencia aprobada por la OSI y permisiva: permite usar, copiar, modificar y distribuir, también con fines comerciales. Su única condición es conservar el aviso de copyright y de permiso.
- **Comprobación:** el script de licencias la admite citando esta ADR. Evalúa la expresión SPDX completa: en `A AND B` tienen que estar admitidas las dos; en `A OR B` basta con una.
- **Descartado:** fijar `idna_adapter` a una versión sin ICU4X. Quitaría 18 de los 19 crates, pero no `unicode-ident`, que llega por `proc-macro2` y está en casi todo el ecosistema Rust. Además, desviaría la resolución de dependencias de la de Tauri.
- **Consecuencia:** el aviso de Unicode-3.0 entra en los avisos de terceros que acompañan a la app. Es deuda de H5, junto con los avisos de las bibliotecas que lleva el binario de PDFium.

## ADR-007 — Píxeles de una página: `ArrayBuffer` transferido
- **Estado:** ACEPTADA. Sustituye solo este punto de ADR-002: «Pintar una página devuelve un `ImageBitmap` transferido (sin copia) a una escala dada». El resto de ADR-002 no cambia, tampoco la cancelación de las peticiones obsoletas.
- **Contexto:**
  - La interfaz pinta cada página en un lienzo 2D con `putImageData` (spec 001, `tasks.md`, «Pintado a zum alto»). Con `bitmaprenderer` o `drawImage`, Chromium sube cada página por la caché de imágenes de la GPU, que retiene unos 250 MB (RNF-03).
  - Con un `ImageBitmap`, `putImageData` necesita antes sus píxeles: un lienzo de trabajo, `drawImage` y `getImageData`. Son cuatro copias de cada página: una en el Worker (de la memoria del motor al `ImageBitmap`) y tres en el hilo principal (`drawImage`, `getImageData` y `putImageData`).
- **Decisión:**
  - Pintar una página devuelve `{ width, height, pixels }` a una escala dada: RGBA, `width × height × 4` bytes, en un `ArrayBuffer` que el Worker transfiere (sin copia). Las peticiones obsoletas se cancelan.
  - La interfaz lo pinta con un solo `putImageData` y devuelve el búfer al Worker, también transferido (`Engine.recycle`). Lo mismo con los píxeles de un pintado que llega ya cancelado.
  - El Worker reutiliza los búferes devueltos para la siguiente página del mismo tamaño, y guarda como mucho lo que ocupan dos páginas a la escala actual (el último pintado a resolución completa, por dos).
  - Quedan dos copias por página: de la memoria del motor al búfer, en el Worker, y `putImageData`, en el hilo principal.
- **Medida:** app de release en WebView2, `devicePixelRatio` 1,25, PDF de 1.005 páginas, `measure-desktop.mjs --phase performance` (tres recorridos: ida, vuelta e ida). Tres pasadas del camino anterior y dos de cada alternativa; cada cifra va de la mejor a la peor pasada.

  | Camino | Copias por página | Pico (MB) | Reposo a 60 s (MB) | Cuadros de más de 50 ms | Cuadro máximo (ms) | Tareas largas | Llamadas de píxeles en el hilo principal |
  |---|---|---|---|---|---|---|---|
  | `ImageBitmap` y lienzo de trabajo (anterior) | 4 (3 en el hilo principal) | 367–377 | 270–275 | 0 | 33–50 | 0–1 (53 ms) | 44–48 s |
  | `ArrayBuffer` sin devolver | 2 (1) | 580–589 | 277–281 | 23–40 | 100 | 4–5 (277–366 ms) | 4,5–4,9 s |
  | `ArrayBuffer` devuelto al Worker (esta ADR) | 2 (1) | 363–384 | 281–286 | 0 | 20 | 0 | 4,5–4,9 s |

- **Por qué se devuelve el búfer:** sin devolverlo, cada página deja 4–7 MB al recolector del hilo principal. El pico sube unos 200 MB, todos en el renderizador (el proceso GPU no cambia), y las recolecciones dan cuadros de 100 ms.
- **Descartado:**
  - *`ImageBitmap` y lienzo de trabajo* (lo anterior): la misma memoria, pero diez veces más tiempo del hilo principal moviendo píxeles y el doble de copias.
  - *`ArrayBuffer` sin devolver:* más memoria y cuadros largos (tabla).
  - *`ImageBitmap` pintado con `bitmaprenderer` o `drawImage`:* la caché de imágenes de la GPU (contexto).
- **Consecuencias:** el resultado de `render` cambia de tipo (`RenderedPage` en lugar de `ImageBitmap`) y el contrato suma `recycle`. Quien pinta una página devuelve sus píxeles; si no lo hace, nada falla, pero vuelve la basura. Las teselas de detalle (T-20) usan el mismo camino.
- **Se confirma** sobre la app que corre: `pnpm test:memoria` (RNF-03 y fluidez) y CA4 (contenido idéntico al render del motor).
