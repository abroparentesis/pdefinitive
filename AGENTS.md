# AGENTS.md — Pdefinitive

## Proyecto
Lector de PDF libre (MIT) para Windows, Mac, Linux y web: leer, buscar, subrayar, anotar, rellenar, firma visual y organizar páginas, guardando todo en el propio PDF. Offline y sin telemetría.
Documentos rectores: `docs/constitucion.md`, `docs/brief.md`, `docs/adr.md`. Léelos antes de diseñar nada.

## Comandos (PowerShell, en el PC Windows del mantenedor)
- Web en desarrollo: `pnpm dev`
- Escritorio en desarrollo: `pnpm tauri dev` (no termina solo; se comprueba que arranca, no por código de salida)
- Suite rápida, tras cada cambio (< 1 min): `pnpm test:rapido` → lint, `tsc --noEmit`, vitest.
- Suite completa, al cerrar una funcionalidad (≤ 8 min en este PC; CA20 pide < 10): `pnpm test` → la rápida, más build web, Playwright sobre el build web en Chromium y Firefox (WebKit corre solo en la CI de Linux, con la imagen oficial de Playwright; en Windows deja procesos vivos al cerrar; los tests que miden un tiempo, etiqueta `@tiempo`, van en una pasada aparte con un solo worker), comprobación de licencias (ADR-005), `pnpm tauri build --no-bundle` y comprobaciones de la app de escritorio (`tools/desktop-checks.mjs`, con la fase de escritura de `tools/measure-desktop.mjs`, y las de guardar, `tools/desktop-save-checks.mjs`; solo Windows, en la CI se salta).
- Memoria del escritorio, al cerrar una funcionalidad, después de `pnpm test` (unos 6 min, 10 como mucho; solo Windows): `pnpm test:memoria` → `tools/memoria.mjs`, la fase de rendimiento de `tools/measure-desktop.mjs` sobre el build de release, con la GPU integrada, elegida desde la app (`--gpu low-power`; RNF-03 se mide con ella; si el PC no tiene integrada, con la única que haya, y el resumen lo dice): la pantalla del PC y alta densidad (WebView2 a escala 2, 1.440 × 900 px CSS: Windows con pantallas 4K o al 200 %). Recorridos hasta la página 200 del PDF de 1.005 páginas. En cada configuración, primera página, un recorrido de ida, reposo de 60 s, vuelta e ida y otro reposo de 60 s, con su memoria (RNF-03: el reposo final se compara con el primero), su fluidez y la resolución de cada página.
- Lint y formato: `pnpm lint`

## Estructura
- `src/engine/`: Worker con PDFium (ADR-002). Único sitio que importa `@embedpdf/pdfium`.
- `src/platform/`: interfaz `Platform` y sus implementaciones `tauri.ts` y `web.ts` (ADR-001, ADR-004).
- `src/ui/`: componentes Svelte 5.
- `src-tauri/`: configuración de Tauri; Rust mínimo.
- `specs/NNN-nombre/`: `spec.md` y `tasks.md` de cada funcionalidad.
- `fixtures/`: PDF pequeños de prueba, generados por script o de dominio público, en el repositorio.
- `corpus/`: PDF reales del mantenedor, fuera de git (`.gitignore`). Los tests que lo usan se saltan si no existe.

## Estilo
- Código, identificadores y commits en inglés, salvo los comentarios del código, que van en español. Documentación, specs y comunicación en español.
- Los commits van sin líneas Co-Authored-By ni Claude-Session.
- Textos de interfaz por i18n (es/en) desde el primer componente.
- Rutas a través de `Platform`; nunca rutas absolutas ni separadores fijos.

## Reglas innegociables
- Ciclo por funcionalidad: spec breve (objetivo, requisitos, criterios de aceptación) → tareas → implementación con tests → validación. Sin spec aprobada no hay código de producción.
- Un criterio solo cuenta si se ejerce sobre la app que corre: Playwright sobre el build web o la app de escritorio. Cada funcionalidad cierra con un recorrido de extremo a extremo.
- Implementa las tareas de una funcionalidad completa, tests primero, `pnpm test:rapido` tras cada cambio, y PÁRATE al terminarla. Para antes si aparece una decisión cara de revertir o una contradicción con la spec.
- Los tests nunca modifican un PDF de `fixtures/` ni de `corpus/`: trabajan sobre una copia en un temporal.
- Ninguna petición de red en el código de la app. Ninguna dependencia nueva sin comprobar su licencia (ADR-005); dilo en el reporte.
- Interfaz limpia (constitución §4): ningún botón fijo nuevo sin que la spec lo justifique.
- Sin artefactos de proceso que no cambien una decisión ni detecten un fallo. Cierre: nota breve en `changelog.md` (qué se hizo, qué se probó, qué queda abierto).
- ADR solo para lo caro de revertir (constitución §7).
- **Nunca escribas ficheros con heredocs de shell** (`<<EOF` y similares): usa las herramientas de escritura de ficheros. Para cambios repetitivos, un script.

## Suite completa y procesos largos
- `pnpm test` completo y `pnpm test:memoria` los lanza el mantenedor. Claude Code solo los lanza si se le pide expresamente: `pnpm test *> log`, sin tocar ni ejecutar nada hasta que termine, y entrega el log sin resumir. Nunca por iniciativa propia en mitad de una tarea.
- Las salidas largas van a un fichero en `.arnes\`; se lee solo el resumen o los fallos. Nunca se vuelca entero un log ni un JSON.
- Los procesos largos se lanzan con plazo (`node tools/with-timeout.mjs SEGUNDOS --output .arnes\<fichero> -- <orden>`), que mata el árbol entero si se agota. Después de parar algo, comprueba que no queda ningún `node.exe`, `pdefinitive.exe` ni WebView2 de la app.

## Reporte de cierre para el chat
Al terminar una tarea o funcionalidad, o al quedar bloqueado, entrega un único bloque con este formato exacto:

```text
=== REPORTE CLAUDE CODE ===
[FASE / TAREA]: <ID de la tarea o nombre según la spec>
[ESTADO]: <COMPLETADO | PARCIAL | BLOQUEADO>

[TRAZABILIDAD SDD]:
- Spec: <ruta de la spec>
- Criterios cubiertos: <IDs>
- Criterios pendientes: <IDs, o "Ninguno">
- Archivos creados/modificados: <rutas>

[VERIFICACIÓN AUTOMÁTICA]:
- pnpm test:rapido: <resultado exacto>
- pnpm test completo: <"Pendiente: lo lanza el mantenedor", o resultado del log>
- pnpm test:memoria: <"Pendiente: lo lanza el mantenedor", o resultado>
- Lint: <resultado exacto>
- Recorrido E2E: <cuál y resultado, o "No aplica todavía">

[PENDIENTE DE INTERVENCIÓN HUMANA EN PC]:
- <lanzar pnpm test, revisión visual, abrir un PDF guardado en Edge/Adobe… o "Ninguna">

[CONTEXTO PARA SIGUIENTE PASO]:
- <decisiones tomadas, dependencias nuevas y su licencia, dudas, deuda técnica>
===========================
```

Si cambiaste una spec o una ADR, dilo: el mantenedor revisa esos ficheros completos, no el resumen.
