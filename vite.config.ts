/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { CSP_WEB } from './src/platform/csp.ts';

// La CLI de Tauri define TAURI_ENV_PLATFORM al lanzar `beforeDevCommand` y `beforeBuildCommand`.
const forTauri = Boolean(process.env.TAURI_ENV_PLATFORM);

/** En el build web, la CSP va en una etiqueta <meta>. En Tauri la pone el propio Tauri
 *  (tauri.conf.json): una segunda política en <meta> se intersecaría con la suya y
 *  bloquearía el IPC. */
function webCsp(): Plugin {
  return {
    name: 'pdefinitive-csp-web',
    apply: 'build',
    transformIndexHtml() {
      if (forTauri) return [];
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP_WEB },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

export default defineConfig({
  plugins: [svelte(), webCsp()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: 'localhost',
    watch: { ignored: ['**/src-tauri/**', '**/corpus/**', '**/.arnes/**'] },
  },
  // 127.0.0.1 y no localhost, que aquí es solo ::1: Firefox prueba antes la otra dirección, y Windows
  // tarda 2 s en rechazarla. Lo pagaba cada test de Playwright en Firefox (playwright.config.ts).
  preview: { port: 4173, strictPort: true, host: '127.0.0.1' },
  // El .wasm se resuelve con `?url` desde el Worker; el paquete no debe preempaquetarse.
  optimizeDeps: { exclude: ['@embedpdf/pdfium'] },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // PDFium en WASM pesa ~4,6 MB: no es un aviso útil.
    chunkSizeWarningLimit: 6000,
  },
  test: {
    include: ['src/**/*.test.ts', 'tools/**/*.test.mjs'],
    environment: 'node',
    testTimeout: 20000,
  },
});
