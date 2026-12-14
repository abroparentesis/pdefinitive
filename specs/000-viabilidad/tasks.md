# 000 — Tareas

Cada tarea cierra con `pnpm test:rapido` al 100 %. Los pasos largos (Playwright, `tauri build`, `tauri dev`) se lanzan sueltos y con plazo (`tools/with-timeout.mjs`).

| ID | Tarea | Criterios |
|---|---|---|
| T-01 | Inventario de Códex (solo lectura): qué se copia, adapta o descarta. Copiar solo lo que H0 necesita. | — |
| T-02 | Esqueleto: git, LICENSE MIT, `.gitignore` (`corpus/`, `.arnes/`), pnpm + Vite + Svelte 5 + TypeScript, ESLint + Prettier, vitest; comandos `dev`, `tauri`, `test:rapido`, `test`, `lint`. | — |
| T-03 | `tools/with-timeout.mjs`: plazo que mata el árbol de procesos entero (código 124 al agotarse). Test con un proceso hijo que no termina. | — |
| T-04 | `tools/generate-fixtures.mjs` (pdf-lib, solo desarrollo): `fixtures/varias-paginas.pdf` y `fixtures/corrupto.pdf`, deterministas. | CA1, CA4 |
| T-05 | `src/engine/`: Worker con `@embedpdf/pdfium` y API tipada: abrir, número de páginas, tamaños de página, pintar a `ImageBitmap` con cancelación, crear Highlight, leer anotaciones, guardar incremental, cerrar. Un fallo cierra solo ese documento; el Worker se reinicia si muere. | CA1–CA4 |
| T-06 | `src/platform/`: interfaz `Platform` (abrir, guardar como, fichero de arranque; guardar, recientes, ajustes y firmas declarados y vacíos) con `web.ts` y `tauri.ts`. | CA1 |
| T-07 | `src/ui/`: abrir, error de apertura y desplazamiento continuo virtualizado (≤ 10 páginas en el DOM), textos por i18n es/en. Marcas de tiempo `performance` de la primera página. | CA1, CA2, CA4 |
| T-08 | `src-tauri/`: Tauri 2, diálogo, lectura y escritura atómica, CSP sin orígenes remotos, fichero de arranque por argumento. | CA1, CA5 |
| T-09 | Playwright sobre el build web (Chromium y WebKit): abrir fixtures y el PDF de 1.000 páginas (se salta sin `corpus/`), primera página < 2 s, ≤ 10 páginas al recorrerlo entero, Highlight + guardado incremental + reapertura + pdfjs-dist, PDF corrupto, peticiones solo del mismo origen. | CA1–CA5 |
| T-10 | Medida del escritorio: build `--no-bundle` con el PDF de 1.000 páginas por argumento; primera página y Private Bytes del árbol de procesos. `pnpm tauri dev` arranca y abre un fixture. | CA1, CA2 |
| T-11 | `tools/licenses.mjs` (ADR-005): dependencias de producción npm (`pnpm licenses`) y cargo (`cargo metadata`), falla ante una no admitida. | CA7 |
| T-12 | GitHub Actions: Tauri en Windows, macOS y Ubuntu; `pnpm test:rapido`; Playwright sobre el build web en Ubuntu; artefactos. | CA6 |
| T-13 | Cierre: `changelog.md` y reporte con cifras de CA1/CA2, resultado de CA3–CA7 y decisión sobre ADR-001/002. | — |

## Deuda registrada (no se implementa en H0)

| ID | Cuándo | Deuda |
|---|---|---|
| D-01 | Antes de H2 | `write_atomic` escribe en cualquier ruta que llegue en `x-path`. Limitarla a las rutas que abrió el usuario, por el diálogo o por argumento. |
| D-02 | F-11 | Guardar desde un documento abierto aparte. PDFium reescribe en el guardado incremental todo objeto que haya leído: tras recorrer el documento, el anexo ocupa casi tanto como el original (medido en H0: 97 % con el PDF de 1.005 páginas, 101 % con el fixture). Criterio de aceptación: un PDF firmado sigue con la firma válida tras anotarlo y guardar. |
| D-03 | Antes de H5 | El gancho de pruebas (`?harness`, que expone el motor, la plataforma y el documento abierto) no debe existir en el binario que se publique. Los builds de medida lo activan con un flag de build. Lo mismo vale para `PDEFINITIVE_DATA_DIR` (spec 001), la variable de entorno con que las pruebas cambian la carpeta de recientes y ajustes del escritorio: no debe existir en el binario que se publique. De la spec 002 (guardar), lo mismo: `PDEFINITIVE_SAVE_PAUSE` (Rust se detiene tras escribir el temporal o tras renombrar, para que la prueba mate la app; CA12), `PDEFINITIVE_SAVE_AS_DIR` (la orden `save_dialog` no abre el diálogo y contesta el nombre propuesto en esa carpeta, registrado como elegido igual que el del diálogo; CA9), la opción `breakEncryption` de `saveChanges` (el motor guarda sin el cifrado, para comprobar que no se escribe; CA14) y, en la web, `Platform.testing` y `fsaTesting.failNextWrite` (ficheros del OPFS en lugar de los selectores, y fallos de permiso y de cuota simulados; CA9, CA13). |
| D-04 | Antes de H2 | ADR-003 pide comprobar que el resultado abre antes de renombrar, y no se hace. `write_atomic` (`src-tauri/src/lib.rs`) escribe el temporal, lo vuelca a disco y renombra. Ni Rust, que no lee PDF (ADR-001), ni `Platform.saveAs` (`src/platform/tauri.ts`) abren el resultado: solo los tests lo reabren después de guardar. |
| D-05 | H1 | Ejecutar una vez la app de escritorio en Linux real (WSLg, WebKitGTK): abrir el PDF de 1.000 páginas, recorrerlo, anotar y guardar. Playwright WebKit no es WebKitGTK. En la spec 001, CA19. |
