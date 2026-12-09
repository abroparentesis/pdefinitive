import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, ROOT, expect, openPdf, test, waitPainted } from './base';

// El resto de CA5 lo comprueba la fixture automática de base.ts en todos los tests.

test('CA5: the PDFium .wasm is served from the same origin', async ({ page, requests, baseURL }) => {
  await page.goto('/');
  await openPdf(page, join(FIXTURES, 'varias-paginas.pdf'));
  await waitPainted(page, 1);
  const wasm = requests.filter((u) => u.endsWith('.wasm'));
  expect(wasm).toHaveLength(1);
  expect(new URL(wasm[0]).origin).toBe(new URL(baseURL!).origin);
});

test('CA5: the web build CSP allows no remote origins', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(csp).not.toMatch(/https?:|\*|wss?:/);
});

test('CA5: the build does not contain the CDN URL shipped with the PDFium package', () => {
  const assets = join(ROOT, 'dist', 'assets');
  for (const file of readdirSync(assets).filter((f) => f.endsWith('.js'))) {
    expect(readFileSync(join(assets, file), 'utf8'), file).not.toContain('cdn.jsdelivr.net');
  }
});
