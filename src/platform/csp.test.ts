import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CSP_WEB } from './csp';

// CA5 / RNF-04: ninguna CSP admite orígenes remotos. Solo el propio origen, esquemas locales y el
// canal IPC de Tauri (que la WebView atiende dentro del proceso; en Windows se ve como
// http://ipc.localhost). `ws://localhost:1420` es el servidor de desarrollo, solo en devCsp.
const LOCAL_SOURCES = new Set([
  "'self'",
  "'none'",
  "'unsafe-inline'",
  "'wasm-unsafe-eval'",
  'data:',
  'blob:',
  'ipc:',
  'http://ipc.localhost',
]);
const DEV_ONLY = new Set(['ws://localhost:1420']);

const config = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', '..', 'src-tauri', 'tauri.conf.json'), 'utf8'),
);

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([name, ...sources]) => [name, sources]),
  );
}

function expectLocal(csp: string, extra: Set<string> = new Set()) {
  const d = directives(csp);
  expect(d.get('default-src')).toEqual(["'self'"]);
  expect(d.get('object-src')).toEqual(["'none'"]);
  expect(d.get('script-src')).not.toContain("'unsafe-inline'");
  expect(d.get('script-src')).not.toContain("'unsafe-eval'");
  for (const [name, sources] of d) {
    for (const source of sources) {
      expect(LOCAL_SOURCES.has(source) || extra.has(source), `${name} ${source}`).toBe(true);
    }
  }
}

describe('CSP', () => {
  test('web: own origin only', () => {
    expectLocal(CSP_WEB);
    expect(directives(CSP_WEB).get('connect-src')).toEqual(["'self'"]);
  });

  test('Tauri (release): no remote origins', () => {
    expectLocal(config.app.security.csp);
  });

  test('Tauri (development): no remote origins, plus the local Vite server', () => {
    expectLocal(config.app.security.devCsp, DEV_ONLY);
  });
});
