/**
 * Content Security Policy del build web (constitución §1 y §2, RNF-04).
 *
 * Solo el propio origen: ningún origen remoto. `wasm-unsafe-eval` permite compilar
 * el `.wasm` de PDFium, que se sirve desde la propia app (ADR-002). La CSP del
 * escritorio vive en `src-tauri/tauri.conf.json` y añade solo el canal IPC local
 * de Tauri; `csp.test.ts` comprueba las dos.
 */
export const CSP_WEB = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');
