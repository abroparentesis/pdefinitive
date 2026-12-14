// T-36 (spec 001): CA19 y la instancia única de Linux (CA2), en Ubuntu (WSL2 con WSLg, WebKitGTK).
// Una vez, fuera de la suite, desde la raíz del repositorio y después de
// `pnpm tauri build --no-bundle`:
//   node tools/linux-check.mjs [--pdf RUTA] [--output .arnes/h1-linux-check.json]
// Cliente W3C WebDriver mínimo sobre fetch contra tauri-driver (que lanza WebKitWebDriver), sin
// dependencias npm. Trabaja sobre copias en un temporal (los PDF de corpus/ y fixtures/ no se tocan)
// y con su propia carpeta de datos (PDEFINITIVE_DATA_DIR).
// Pasos:
//   1. abre la copia del PDF de 1.000 páginas por argumento: tiempo de primera página;
//   2. la recorre entera;
//   3. un segundo lanzamiento con otro PDF lo abre como segunda pestaña, sin quedar otro proceso;
//   4. crea un Highlight con el gancho de pruebas y guarda sobre la copia abierta por argumento (una
//      ruta que D-01 permite), con el hash de D-04;
//   5. cierra la app, la relanza con la copia guardada y comprueba la anotación.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') throw new Error('linux-check solo funciona en Linux (WebKitGTK)');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const BIN = join(ROOT, 'src-tauri', 'target', 'release', 'pdefinitive');
const PDF = option('--pdf', join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf'));
const OUTPUT = option('--output', join(ROOT, '.arnes', 'h1-linux-check.json'));
const DRIVER_PORT = 4444;
const DRIVER = `http://127.0.0.1:${DRIVER_PORT}`;
const SCROLL_PX_S = 8000; // recorrido entero en unos minutos, no en un cuarto de hora

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (text) => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`);

// --- Cliente W3C mínimo ---

async function wd(method, path, body) {
  const response = await fetch(`${DRIVER}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json();
  if (!response.ok || json.value?.error) {
    throw new Error(
      `${method} ${path}: ${json.value?.error ?? response.status} ${json.value?.message ?? ''}`,
    );
  }
  return json.value;
}

async function newSession(pdf) {
  const { sessionId } = await wd('POST', '/session', {
    capabilities: { alwaysMatch: { 'tauri:options': { application: BIN, args: [pdf] } } },
  });
  await wd('POST', `/session/${sessionId}/timeouts`, { script: 900_000, pageLoad: 60_000 });
  const run = (script, ...a) => wd('POST', `/session/${sessionId}/execute/sync`, { script, args: a });
  // El último argumento de un script asíncrono es la función que lo termina.
  const runAsync = (body, ...a) =>
    wd('POST', `/session/${sessionId}/execute/async`, {
      script: `const done = arguments[arguments.length - 1];
        (async () => { ${body} })().then((v) => done({ ok: v }), (e) => done({ error: String(e?.stack ?? e) }));`,
      args: a,
    }).then((r) => {
      if (r?.error) throw new Error(r.error);
      return r?.ok;
    });
  return { id: sessionId, run, runAsync };
}

async function until(what, fn, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // aún cargando
    }
    if (Date.now() > end) throw new Error(`tiempo agotado esperando ${what}`);
    await sleep(250);
  }
}

const painted = (session, n) =>
  until(`la página ${n} pintada`, () =>
    session.run(`return !!document.querySelector('[data-page="${n}"][data-state="painted"]')`),
  );

/** La primera página pintada, sea cual sea: al reabrir un reciente, la app vuelve a su posición (CA12). */
const paintedAny = (session) =>
  until('una página pintada', () =>
    session.run(
      `return Number(document.querySelector('[data-page][data-state="painted"]')?.dataset.page ?? 0)`,
    ),
  );

/** Primera página tras arrancar (marcas de main.ts y App.svelte). */
const firstPage = (session) =>
  session.run(`const one = (n) => performance.getEntriesByName(n)[0];
    return {
      open_to_first_page_ms: Math.round(one('pdefinitive:open→first-page')?.duration ?? -1),
      startup_to_first_page_ms: Math.round(one('pdefinitive:first-page')?.startTime ?? -1),
      view: innerWidth + 'x' + innerHeight,
      dpr: devicePixelRatio,
    };`);

/** Recarga con `?harness` (el gancho de pruebas) y espera a que vuelva a haber una página pintada. */
async function toHarness(session) {
  const url = new URL(await wd('GET', `/session/${session.id}/url`));
  url.search = '?harness';
  await wd('POST', `/session/${session.id}/url`, { url: url.href });
  await until('el gancho de pruebas', () => session.run('return !!window.__harness'));
  await paintedAny(session);
}

const appProcesses = () => {
  try {
    return execFileSync('pgrep', ['-x', 'pdefinitive'], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter(Boolean);
  } catch {
    return []; // pgrep sale con 1 si no hay ninguno
  }
};

// --- Comprobación ---

const work = mkdtempSync(join(tmpdir(), 'pdefinitive-linux-'));
const thousand = join(work, 'mil.pdf');
const second = join(work, 'segundo.pdf');
copyFileSync(PDF, thousand);
copyFileSync(join(ROOT, 'fixtures', 'varias-paginas.pdf'), second);
const env = { ...process.env, PDEFINITIVE_DATA_DIR: join(work, 'datos') };
const result = { pdf: PDF, bin: BIN, dbus: process.env.DBUS_SESSION_BUS_ADDRESS ?? null, checks: {} };
const driverBin = join(homedir(), '.cargo', 'bin', 'tauri-driver');
const driver = spawn(driverBin, ['--port', String(DRIVER_PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let driverLog = '';
driver.stdout.on('data', (d) => (driverLog += d));
driver.stderr.on('data', (d) => (driverLog += d));
let failed = false;
const check = async (name, fn) => {
  const t0 = Date.now();
  try {
    const value = await fn();
    result.checks[name] = { ok: true, s: (Date.now() - t0) / 1000, value };
    log(`OK    ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s) ${JSON.stringify(value ?? '')}`);
  } catch (error) {
    failed = true;
    result.checks[name] = { ok: false, s: (Date.now() - t0) / 1000, error: String(error?.message ?? error) };
    log(`FALLO ${name}: ${error?.message ?? error}`);
    throw error;
  }
};

let session = null;
try {
  await until('tauri-driver', () => fetch(`${DRIVER}/status`).then((r) => r.ok), 20_000);
  result.versions = {
    webkitgtk: execFileSync('sh', ['-c', "dpkg-query -W -f '${Version}' libwebkit2gtk-4.1-0"], {
      encoding: 'utf8',
    }),
    kernel: execFileSync('uname', ['-r'], { encoding: 'utf8' }).trim(),
  };

  await check('primera-pagina (CA19)', async () => {
    const t0 = Date.now();
    session = await newSession(thousand);
    await painted(session, 1);
    return { ...(await firstPage(session)), launch_to_painted_ms: Date.now() - t0 };
  });
  await toHarness(session);

  await check('recorrido-entero (CA19)', () =>
    session.runAsync(
      `const speed = arguments[0];
      const v = document.querySelector('.viewer');
      const seen = new Set();
      let maxInDom = 0;
      const note = () => {
        const pages = document.querySelectorAll('[data-page]');
        maxInDom = Math.max(maxInDom, pages.length);
        for (const p of document.querySelectorAll('[data-page][data-state="painted"]')) seen.add(Number(p.dataset.page));
      };
      const observer = new MutationObserver(note);
      observer.observe(v, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
      const t0 = performance.now();
      await new Promise((resolve) => {
        let last = performance.now();
        const step = (now) => {
          v.scrollTop += ((now - last) / 1000) * speed;
          last = now;
          if (v.scrollTop + v.clientHeight < v.scrollHeight - 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
      const pageCount = await window.__harness.engine.pageSizes(window.__harness.docId()).then((s) => s.length);
      const end = performance.now() + 30000;
      while (!document.querySelector('[data-page="' + pageCount + '"][data-state="painted"]')) {
        if (performance.now() > end) throw new Error('la última página no se pintó');
        await new Promise((r) => setTimeout(r, 100));
      }
      note();
      observer.disconnect();
      return { pages: pageCount, painted_on_the_way: seen.size, max_pages_in_dom: maxInDom, seconds: Math.round(performance.now() - t0) / 1000 };`,
      SCROLL_PX_S,
    ),
  );

  await check('instancia-unica (CA2, Linux)', async () => {
    const before = appProcesses();
    const t0 = Date.now();
    const code = await new Promise((resolve, reject) => {
      const child = spawn(BIN, [second], { env, stdio: 'ignore' });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('el segundo lanzamiento no terminó en 20 s'));
      }, 20_000);
      child.on('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    const tabs = await until('la segunda pestaña', async () => {
      const list = await session.run('return window.__harness.tabs().map((t) => t.name)');
      return list.length === 2 ? list : null;
    });
    await painted(session, 1);
    const after = appProcesses();
    if (code !== 0) throw new Error(`el segundo lanzamiento salió con ${code}`);
    if (!tabs.includes('segundo.pdf')) throw new Error(`pestañas: ${tabs}`);
    if (after.length !== 1 || before.join() !== after.join())
      throw new Error(`procesos: ${before} → ${after}`);
    return { second_exit_code: code, second_exit_ms: Date.now() - t0, tabs, processes: after.length };
  });

  await check('highlight-y-guardado (CA19, D-01, D-04)', async () => {
    const saved = await session.runAsync(
      `const path = arguments[0];
      const { engine, tabs } = window.__harness;
      const id = tabs().find((t) => t.name === 'mil.pdf').docId;
      const highlight = { subtype: 'Highlight', name: 'pdefinitive-linux', color: { r: 255, g: 220, b: 0 }, quads: [{ left: 72, bottom: 600, right: 400, top: 640 }] };
      const bytes = await engine.saveChanges(id, [{ kind: 'create', page: 0, annotation: highlight }]);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const sha256 = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
      const length = bytes.length;
      await window.__TAURI_INTERNALS__.invoke('write_atomic', bytes, {
        headers: { 'x-path': encodeURIComponent(path), 'x-sha256': sha256 },
      });
      return { saved: length };`,
      thousand,
    );
    const size = statSync(thousand).size;
    if (size !== saved.saved) throw new Error(`en disco ${size} bytes; guardados ${saved.saved}`);
    return { ...saved, original: statSync(PDF).size };
  });

  await wd('DELETE', `/session/${session.id}`);
  session = null;
  await until('que la app se cierre', () => appProcesses().length === 0, 20_000);

  await check('reabrir-con-la-anotacion (CA19)', async () => {
    const t0 = Date.now();
    session = await newSession(thousand);
    const shown = await paintedAny(session); // en la posición guardada al cerrar (recientes)
    const timing = await firstPage(session);
    const launchToPainted = Date.now() - t0;
    await toHarness(session);
    const annotations = await session.runAsync(
      `const { engine, docId } = window.__harness;
      return engine.annotations(docId(), 0);`,
    );
    const highlights = annotations.filter((a) => a.subtype === 'Highlight');
    if (highlights.length !== 1)
      throw new Error(`anotaciones de la página 1: ${JSON.stringify(annotations)}`);
    return { annotations, reopened_at_page: shown, ...timing, launch_to_painted_ms: launchToPainted };
  });
} catch {
  // ya registrado en su comprobación
} finally {
  if (session) await wd('DELETE', `/session/${session.id}`).catch(() => {});
  driver.kill('SIGTERM');
  await sleep(1000);
  result.leftover_processes = appProcesses().length;
  if (result.leftover_processes > 0) execFileSync('pkill', ['-x', 'pdefinitive']);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(dirname(OUTPUT), { recursive: true });
  result.driver_log_tail = driverLog.split('\n').slice(-20).join('\n');
  writeFileSync(OUTPUT, JSON.stringify(result, null, 2));
  log(`Procesos de la app que quedan: ${result.leftover_processes}. Detalle: ${OUTPUT}`);
  if (failed || result.leftover_processes > 0) {
    console.error('FALLO en la comprobación de Linux');
    process.exitCode = 1;
  }
}
