import { availableParallelism, freemem } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

// Workers según la memoria del PC (CA20): uno por cada GB libre al arrancar, sin pasar de los núcleos
// físicos (la mitad de los lógicos). Medido en el PC del mantenedor (16 GB, 8 lógicos): los
// navegadores ocupan 1,3 GB con 2 workers y 2,2 GB con 4; la pasada, 121 s y 103 s.
// Los tests que miden un tiempo (etiqueta @tiempo, tests/e2e/base.ts) van en otra pasada, con un solo
// worker: la suite y la CI la lanzan aparte (tools/suite.mjs, .github/workflows/ci.yml).
const workers = Math.max(
  1,
  Math.min(Math.floor(freemem() / 1024 ** 3), Math.floor(availableParallelism() / 2)),
);

// Corre sobre el build web (`pnpm build` antes): `vite preview` sirve dist/ tal cual se publica.
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: '.arnes/playwright',
  timeout: 180_000,
  // Por debajo del plazo del paso en la suite (480 s, tools/suite.mjs): si la pasada se cuelga, el
  // reporter de cuelgues lista los tests sin terminar antes de que la suite mate el árbol.
  globalTimeout: 420_000,
  expect: { timeout: 10_000 },
  workers,
  reporter: [
    ['list'],
    ['./tools/playwright-hang-reporter.mjs'],
    // En la CI, además, cada fallo como anotación del job: se lee sin descargar el log ni el informe.
    ...(process.env.CI
      ? ([['html', { open: 'never', outputFolder: 'playwright-report' }], ['github']] as const)
      : []),
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173', // la dirección de `preview` en vite.config.ts
    locale: 'es-ES',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm preview',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  // WebKit, solo en la CI (Ubuntu, con la imagen oficial de Playwright). El WebKit de Playwright para
  // Windows deja procesos vivos al cerrar y llegó a dejar de componer fotogramas (decisión del
  // mantenedor, 2026-12-08; spec 001, «Cómo se comprueban»). En local, Chromium y Firefox.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    ...(process.env.CI ? [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }] : []),
  ],
});
