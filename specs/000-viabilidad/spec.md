# 000 — Viabilidad y esqueleto (H0)

> **Estado:** aprobada (2026-12-02).
> **Hito:** H0 (brief §6). Decide si ADR-001 y ADR-002 se confirman.

## Objetivo
Abrir, pintar y desplazarse por un PDF grande con PDFium en WASM, igual en web y en escritorio, y guardar una anotación estándar.

## Criterios de aceptación
- **CA1:** el build web (Playwright, Chromium y WebKit) y `pnpm tauri dev` abren `fixtures/` y `corpus/<PDF de 1.000 páginas>`. Primera página visible: humo < 2 s en test; anota la cifra real en el reporte.
- **CA2:** desplazamiento continuo virtualizado. Al recorrer el PDF de 1.000 páginas de principio a fin, nunca hay más de 10 páginas pintadas en el DOM. Memoria del escritorio con ese PDF abierto (Private Bytes del árbol de procesos): cifra en el reporte; objetivo < 400 MB.
- **CA3:** con la API del motor (todavía sin herramienta en la interfaz), crear un Highlight en la página 1, guardar en incremental en una copia temporal y reabrirla: la anotación existe. Compruébalo también con un lector independiente como dependencia solo de desarrollo (p. ej. pdfjs-dist) y deja la copia en `.arnes\h0-anotado.pdf` para que el mantenedor la abra en Edge.
- **CA4:** un PDF corrupto de `fixtures/` muestra un error y la app sigue funcionando (se puede abrir otro).
- **CA5:** ninguna petición de red: en Playwright, toda petición es del mismo origen; la CSP de Tauri no admite orígenes remotos; el `.wasm` se sirve en local.
- **CA6:** GitHub Actions compila Tauri para Windows, macOS y Ubuntu, corre `pnpm test:rapido` y Playwright sobre el build web en Ubuntu, y sube los artefactos.
- **CA7:** el script de licencias (ADR-005) pasa con todas las dependencias de producción, npm y cargo.
