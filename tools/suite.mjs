// Suite completa (`pnpm test`, AGENTS.md): cada paso con plazo; su salida, entera, en .arnes/.
// Corre todos los pasos aunque alguno falle y termina con un resumen. Objetivo: ≤ 8 min en el PC del
// mantenedor (CA20 pide < 10). La medida de memoria del escritorio va aparte: `pnpm test:memoria`.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESULT_FILE } from './playwright-hang-reporter.mjs';
import { processTable, runWithTimeout } from './with-timeout.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Navegadores de Playwright, su runner y el webServer (`vite preview`).
const PLAYWRIGHT_PROCESSES =
  /ms-playwright|@playwright[\\/]test[\\/]cli\.js|playwright[\\/]cli\.js|vite(\.js)?["']?\s+preview/i;
/** Si Playwright no sale este tiempo después de que su reporter dé todos los tests por terminados
 *  (tools/playwright-hang-reporter.mjs), se mata el árbol y el resultado sale del reporter. */
const EXIT_GRACE_MS = 20_000;

/** Vigilante del paso de Playwright: con todos los tests terminados y Playwright aún vivo
 *  EXIT_GRACE_MS después, da el resultado del reporter. */
function playwrightWatch(isLeftover) {
  let doneAt = 0;
  return {
    everyMs: 1000,
    check() {
      if (!existsSync(RESULT_FILE)) return null;
      doneAt ||= Date.now();
      if (Date.now() - doneAt < EXIT_GRACE_MS) return null;
      let result;
      try {
        result = JSON.parse(readFileSync(RESULT_FILE, 'utf8'));
      } catch {
        return null;
      }
      return {
        code: result.status === 'passed' ? 0 : 1,
        reason:
          `Playwright no salió ${EXIT_GRACE_MS / 1000} s después de terminar todos los tests ` +
          `(${result.expected} bien, ${result.unexpected} mal, ${result.flaky} inestables, ` +
          `${result.skipped} saltados: ${result.status}); se toma ese resultado`,
      };
    },
    // Los de Playwright que ya no cuelgan del árbol (su padre murió) también se listan.
    extra: () => [
      'Procesos de navegador y del webServer de esta pasada, fuera del árbol o dentro:',
      ...describe(processTable().filter(isLeftover)),
    ],
  };
}

const describe = (processes) =>
  processes.map(
    (p) => `  ${p.pid} (padre ${p.ppid}) ${p.name}: ${p.command.replace(/\s+/g, ' ').slice(0, 300)}`,
  );

const STEPS = [
  { name: 'rapida', seconds: 180, command: ['pnpm', 'test:rapido'] },
  { name: 'build-web', seconds: 180, command: ['pnpm', 'build'] },
  // globalTimeout de Playwright: 420 s (playwright.config.ts), por debajo de este plazo. La suite
  // corre en local: Chromium y Firefox. WebKit va solo en la CI, que lanza Playwright con CI=true
  // (playwright.config.ts, `projects`). El vigilante de cierre sigue para los dos.
  // Primero todo menos las medidas de tiempo, con los workers en paralelo; después las medidas
  // (etiqueta @tiempo, tests/e2e/base.ts), con un solo worker y nada más corriendo, en su propia
  // carpeta de resultados: la segunda pasada vaciaría la de la primera.
  {
    name: 'playwright',
    seconds: 480,
    command: ['pnpm', 'exec', 'playwright', 'test', '--grep-invert', '@tiempo'],
    leftovers: PLAYWRIGHT_PROCESSES,
    watch: playwrightWatch,
  },
  {
    name: 'playwright-tiempos',
    seconds: 240,
    command: [
      'pnpm',
      'exec',
      'playwright',
      'test',
      '--grep',
      '@tiempo',
      '--workers=1',
      '--output',
      '.arnes/playwright-tiempos',
    ],
    leftovers: PLAYWRIGHT_PROCESSES,
    watch: playwrightWatch,
  },
  { name: 'licencias', seconds: 240, command: ['node', 'tools/licenses.mjs'] },
  { name: 'tauri-build', seconds: 900, command: ['pnpm', 'tauri', 'build', '--no-bundle'] },
  // Sobre la app de escritorio recién compilada (WebView2, por CDP): la fase de escritura de H0
  // (CA3, CA5) y, detrás, las comprobaciones de la spec 001 (CA2, CA4, CA12, CA14, CA17, CA22).
  {
    name: 'escritorio',
    seconds: 240,
    command: ['node', 'tools/desktop-checks.mjs', '--write'],
    requires: 'tauri-build',
    skipIf: () =>
      process.platform !== 'win32'
        ? 'solo Windows (WebView2)'
        : process.env.CI
          ? 'en la CI no se mide el escritorio'
          : null,
  },
  // Guardar en la app de escritorio (spec 002, tramo 3): mismo fichero, Guardar como, fallos de
  // escritura, contraseña, caída del Worker, cierre con cambios y el gancho de pausa de Rust.
  {
    name: 'escritorio-guardar',
    seconds: 300,
    command: ['node', 'tools/desktop-save-checks.mjs'],
    requires: 'tauri-build',
    skipIf: () =>
      process.platform !== 'win32'
        ? 'solo Windows (WebView2)'
        : process.env.CI
          ? 'en la CI no se mide el escritorio'
          : null,
  },
];

mkdirSync(join(ROOT, '.arnes'), { recursive: true });
const start = Date.now();
const results = [];
// `--only build-web,playwright`: solo esos pasos (para diagnosticar uno sin la suite entera).
const only = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1].split(',')
  : null;
for (const step of STEPS.filter((s) => !only || only.includes(s.name))) {
  const output = join('.arnes', `suite-${step.name}.log`);
  const previous = step.requires && results.find((r) => r.name === step.requires);
  const reason = step.skipIf?.() ?? (previous && previous.code !== 0 ? `falló ${step.requires}` : null);
  if (reason) {
    console.log(`▶ ${step.name}: SALTADO (${reason})`);
    results.push({ ...step, skipped: reason, s: 0, output: '' });
    continue;
  }
  // Procesos que ya estaban antes del paso: no son suyos (p. ej., uno de una pasada anterior que no
  // se dejó terminar). Se cuentan aparte.
  const before = new Set(step.leftovers ? processTable().map((p) => p.pid) : []);
  const ours = (p) => p.pid !== process.pid && step.leftovers.test(p.command) && !before.has(p.pid);
  if (step.watch) rmSync(RESULT_FILE, { force: true });
  const t0 = Date.now();
  console.log(`▶ ${step.name} (plazo ${step.seconds} s) → ${output}`);
  const { code, timedOut, cutShort } = await runWithTimeout({
    seconds: step.seconds,
    command: step.command,
    output,
    cwd: ROOT,
    watch: step.watch?.(ours),
  });
  const s = Math.round((Date.now() - t0) / 1000);
  // Procesos del paso que siguen vivos al terminar (o tras matar el árbol): quedan registrados.
  const table = step.leftovers ? processTable() : [];
  const alive = table.filter(ours);
  const older = table.filter(
    (p) => p.pid !== process.pid && step.leftovers?.test(p.command) && before.has(p.pid),
  );
  results.push({ ...step, code, timedOut, cutShort, s, output, alive: alive.length });
  console.log(
    `  ${code === 0 ? 'OK' : timedOut ? 'PLAZO AGOTADO' : `FALLO (${code})`} en ${s} s` +
      (cutShort ? ` (${cutShort})` : ''),
  );
  if (step.leftovers) {
    const lines = [
      `Procesos de navegador y del webServer de este paso vivos al terminar: ${alive.length}`,
      ...describe(alive),
      `Procesos así que ya estaban antes del paso: ${older.length}`,
      ...describe(older),
    ];
    console.log(lines.map((l) => `  ${l}`).join('\n'));
    appendFileSync(join(ROOT, output), `\n${lines.join('\n')}\n`);
  }
}
const total = Math.round((Date.now() - start) / 1000);
console.log(`\nResumen (${total} s):`);
for (const r of results) {
  const status = r.skipped ? 'SALTO' : r.code === 0 ? 'OK   ' : 'FALLO';
  const alive = r.alive ? `  (${r.alive} procesos vivos al terminar)` : '';
  const cut = r.cutShort ? '  (Playwright no salió: árbol terminado, resultado del reporter)' : '';
  console.log(`  ${status} ${r.name.padEnd(12)} ${r.s} s  ${r.skipped ?? r.output}${alive}${cut}`);
}
// Un paso saltado por plataforma o por la CI no es un fallo; uno saltado porque falló el anterior,
// ya cuenta como fallo en ese anterior.
process.exitCode = results.every((r) => r.skipped || r.code === 0) ? 0 : 1;
