// Pruebas sobre la app de escritorio que corre. Solo Windows (WebView2, por CDP).
//   node tools/measure-desktop.mjs [--mode release|dev] [--phase all|performance|write|empty]
//                                  [--pdf RUTA] [--dump] [--output .arnes/h0-desktop-<mode>.json]
//                                  [--exe RUTA] [--sharpest] [--scale N] [--window ANCHOxALTO]
//                                  [--pages N] [--zoom N] [--panel] [--night-search TEXTO] [--ca5]
//                                  [--gpu low-power|high-performance] [--browser-args "…"]
// release: src-tauri/target/release/pdefinitive.exe (antes: `pnpm tauri build --no-bundle`), u otro
// ejecutable con --exe.
// dev: `pnpm tauri dev` con el PDF como argumento de la app (solo la fase de rendimiento).
// Fase de rendimiento, «performance» (`pnpm test:memoria`; CA1, CA2; RNF-03): abre el PDF por
//   argumento («Abrir con») donde Windows abra la ventana; con --sharpest la lleva a la pantalla de
//   mayor escala, con --scale fuerza esa escala (devicePixelRatio) en la WebView2 y con --window
//   redimensiona la ventana en cuanto aparece (área de cliente en píxeles físicos, aunque no quepa en
//   la pantalla). Mide la primera página y recorre el documento tres veces, entero o, con --pages N,
//   hasta la página N: ida (hacia abajo), reposo, vuelta e ida, y otro reposo. Cuenta las páginas del
//   DOM, la fluidez de cada recorrido (cuadros, tareas largas y tiempo en las llamadas de píxeles del
//   lienzo) y cuánto tarda en verse nítido lo visible al parar. Suma los Private Bytes del árbol de
//   procesos (la app y sus WebView2): abierto, cada 2 s y, en cada reposo, a 20 s y 60 s del último
//   desplazamiento. RNF-03 falla si algún pico llega a 700 MB, si el reposo final a 60 s llega a
//   400 MB o si supera al reposo tras el primer recorrido en más de un 5 % (la memoria crece al
//   repetir). Por la resolución de cada página (tasks.md, «Pintado a zum alto»), falla además si al
//   parar lo visible tarda más de 200 ms en estar a resolución completa, si en reposo la tiene alguna
//   página que no se ve o si, desplazándose a velocidad normal, se ve una página sin ella. Sin corpus/
//   (y sin --pdf) la fase se salta, como los tests del corpus.
//   Con --dump, además, qué asignadores de Chromium retienen la memoria.
//   Con --zoom N, a ese zum; con --panel, con el panel de miniaturas abierto; con --night-search TEXTO,
//   con las páginas invertidas (modo noche, I) y esa búsqueda hecha (Ctrl+F), con sus resaltados. Con --ca5 (CA5, medida
//   puntual, fuera de la suite y de test:memoria), a 400 %, con el panel abierto y sus miniaturas
//   recorridas enteras antes de los recorridos del documento: solo cuentan el pico y el reposo final
//   a 60 s.
//   Con --gpu low-power o high-performance, en la GPU integrada o en la dedicada, la que sea la de la
//   pantalla (test:memoria mide con la integrada). Esta fase y la vacía anotan la GPU
//   y el backend de Skia que usó la WebView2. --browser-args, argumentos de más para comparaciones A/B.
// Fase sin documento, «empty» (solo con --phase empty): la app sin ningún documento abierto (la
//   pantalla vacía), con --scale y --window como la de rendimiento. Private Bytes al aparecer y a 20 s
//   y 60 s; con --dump, los asignadores a 60 s. Es lo que cuesta WebView2 de base con esa ventana:
//   la referencia con la que comparar RNF-03.
// Fase de escritura, «write» (CA3, CA5): abre una copia del fixture en un temporal, la recorre, la
//   anota y la guarda por la ruta de la app (Platform → IPC → escritura atómica en Rust). Comprueba
//   en disco el prefijo incremental y el Highlight con pdf.js, la reabre en la app y registra toda
//   petición de red (Network.requestWillBeSent de la página y del Worker): falla ante un origen no
//   local. Comprueba también que WebView2 guarda sus datos en la carpeta del identifier de
//   tauri.conf.json.
// Pantalla: las fases de rendimiento y sin documento guardan al empezar la escala (devicePixelRatio),
//   la resolución de la pantalla y si hay más de una. Si cambia algo mientras miden (se conecta o se
//   desconecta un monitor, la ventana pasa a otra pantalla, cambia la escala de Windows), la medida no
//   vale: aborta con «MEDIDA NO VÁLIDA» y el código de salida 3, y hay que repetirla.
// Al final de cada fase mata el árbol de procesos y comprueba que no queda nada. La app guarda sus
// recientes y ajustes en una carpeta temporal (`PDEFINITIVE_DATA_DIR`), no en la del usuario.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  CdpClient,
  appPage,
  ROOT,
  launch as launchApp,
  memoryDump as dumpMemory,
  placeOnSharpestMonitor,
  processTree,
  processTreeWithVideo,
  resizeWindow,
  shutdown,
  sleep,
  waitForCdp,
} from './cdp.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const mode = option('--mode', 'release');
const exe = option('--exe') ? resolve(option('--exe')) : undefined; // otro build de release (A/B)
const phase = option('--phase', 'all');
const pdf = resolve(option('--pdf', join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf')));
const output = resolve(ROOT, option('--output', `.arnes/h0-desktop-${mode}.json`));
const MAX_PAGES_IN_DOM = 10;
// Medida no válida porque cambió la pantalla: la ventana se repinta a otra escala y la memoria de la
// GPU y del renderizador cambia por sí sola (el 2026-12-15, al desconectar la base con el monitor, el
// reposo final de pc subió un 13 %). No es un fallo de la app: la medida se repite.
const INVALID_EXIT_CODE = 3;
class DisplayChanged extends Error {}
// Solo para comprobar este aborto: con PDEFINITIVE_FAKE_DISPLAY_CHANGE=1, tras el segundo recorrido se
// emula otra escala (CDP, Emulation.setDeviceMetricsOverride). Una medida así no vale nunca.
const fakeDisplayChange = process.env.PDEFINITIVE_FAKE_DISPLAY_CHANGE === '1';
// Los muestreos de memoria en marcha (setInterval), para pararlos también si la medida se aborta.
const samplers = new Set();
// RNF-03 (brief.md): Private Bytes de todo el árbol, medidos con la GPU integrada (test:memoria usa
// --gpu low-power). Con una dedicada, Windows suma memoria de la tarjeta y la cifra no es comparable;
// la memoria de vídeo dedicada y la diferencia se informan solo como diagnóstico (`memory`).
const REST_MAX_MB = 400;
const PEAK_MAX_MB = 700;
// La memoria no crece al repetir: el reposo final, como mucho un 5 % sobre el reposo tras el primer
// recorrido (tasks.md, «Suite y medida»).
const MAX_REST_GROWTH = 0.05;
const scale = option('--scale');
// --gpu low-power|high-performance: la WebView2 en la GPU integrada o en la dedicada, la elija
// Windows como la elija (en un portátil, según el monitor al que vaya la ventana). test:memoria mide
// con la integrada (tasks.md, «Suite y medida»). Sin --gpu, la que dé Windows.
const GPU_SWITCHES = {
  'low-power': '--force_low_power_gpu',
  'high-performance': '--force_high_performance_gpu',
};
const gpuChoice = option('--gpu');
if (gpuChoice && !GPU_SWITCHES[gpuChoice])
  throw new Error(`--gpu: low-power o high-performance, no ${gpuChoice}`);
// --browser-args "…": argumentos de más para la WebView2, solo para comparaciones A/B (diagnóstico).
// Se suman a los de tauri.conf.json; uno que ya esté allí (p. ej. --disable-features) lo sustituiría.
const extraBrowserArgs = (option('--browser-args') ?? '').split(' ').filter(Boolean);
const browserArgs = [
  ...(scale ? [`--force-device-scale-factor=${scale}`] : []),
  ...(gpuChoice ? [GPU_SWITCHES[gpuChoice]] : []),
  ...extraBrowserArgs,
];
// --window ANCHOxALTO: área de cliente de la ventana en píxeles físicos (alta densidad, 2880x1800
// con --scale 2: 1.440 × 900 px CSS, donde una Carta a 150 % mide 2.448 × 3.168 px).
const windowSize = option('--window')?.split('x').map(Number);
// --pages N: cada recorrido llega hasta la página N, no hasta el final.
const pagesLimit = option('--pages') ? Number(option('--pages')) : null;
// CA5 (spec 001, T-26), medida puntual fuera de la suite y de test:memoria: zum máximo, panel de
// miniaturas abierto y recorrido entero antes de los recorridos del documento. Solo cuentan el pico
// (< 700 MB) y el reposo final a 60 s (< 400 MB); las reglas de resolución son de test:memoria.
const ca5 = args.includes('--ca5');
// --zoom N: ese porcentaje (escrito en la lista del zum) antes de medir. --panel: el panel lateral
// abierto, en Miniaturas.
const zoomPercent = option('--zoom') ? Number(option('--zoom')) : ca5 ? 400 : null;
const withPanel = ca5 || args.includes('--panel');
// --night-search TEXTO: modo noche y búsqueda activos durante los recorridos (tramo 3: no pueden subir
// el reposo de alta densidad por encima de 370 MB).
const nightSearch = option('--night-search');
// Resolución de cada página (tasks.md, «Pintado a zum alto»).
const SHARP_MAX_MS = 200;
const NORMAL_SPEED_PX_S = 1200; // desplazamiento a velocidad normal, en px CSS por segundo
const NORMAL_SCROLL_S = 10;
// Lo mismo que el CA3 de la web (tests/e2e/annotate.spec.ts): espacio de usuario PDF de la página 1.
const RECT = { left: 72, bottom: 715, right: 330, top: 770 };
const YELLOW = { r: 255, g: 220, b: 0 };
// CA5: lo único que puede pedir la app. Tauri sirve la interfaz en tauri.localhost y el IPC va por
// ipc.localhost; data: y blob: no salen del proceso.
const LOCAL_ORIGIN = /^(data:|blob:|about:)|^https?:\/\/(tauri|ipc)\.localhost(\/|:|$)/;

/**
 * Carpeta de datos de WebView2 que usa la app que corre (--user-data-dir de su proceso navegador)
 * frente a la esperada por el identifier de tauri.conf.json: %LOCALAPPDATA%\<identifier>\EBWebView.
 */
function dataFolder(root) {
  const { identifier } = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const expected = join(process.env.LOCALAPPDATA ?? '', identifier, 'EBWebView');
  const browserProcess = processTree(root).find(
    (p) => /msedgewebview2/i.test(p.Name) && !/--type=/.test(p.CommandLine ?? ''),
  );
  const used = /--user-data-dir="?([^"]+?)"?(?:\s+--|\s*$)/.exec(browserProcess?.CommandLine ?? '')?.[1];
  const ok = !!used && resolve(used).toLowerCase() === resolve(expected).toLowerCase();
  return { identifier, expected, used: used ?? null, exists: existsSync(expected), ok };
}

/**
 * Memoria del árbol de la app (pdefinitive.exe y sus msedgewebview2.exe), en MB, en tres columnas:
 * `private_mb`, los Private Bytes; `video_mb`, la memoria de vídeo dedicada que Windows atribuye a
 * esos procesos (en una GPU dedicada, la carga en sus Private Bytes; en una integrada es 0); y
 * `minus_video_mb`, la diferencia. `mb`, la cifra de RNF-03, son los Private Bytes; las otras dos
 * columnas son diagnóstico.
 */
function memory(root) {
  // La app y sus WebView2. En `dev` el árbol incluye además pnpm, node y cargo: no cuentan.
  const processes = processTreeWithVideo(root).filter((p) => /pdefinitive|msedgewebview2/i.test(p.Name));
  const mb = (bytes) => Math.round(bytes / 1048576);
  const breakdown = {};
  const videoBreakdown = {};
  for (const p of processes) {
    const type = /pdefinitive/i.test(p.Name)
      ? 'app'
      : (/--type=([\w-]+)/.exec(p.CommandLine ?? '')?.[1] ?? 'browser');
    breakdown[type] = (breakdown[type] ?? 0) + mb(Number(p.PrivatePageCount));
    if (p.Dedicated > 0) videoBreakdown[type] = (videoBreakdown[type] ?? 0) + mb(p.Dedicated);
  }
  const privateBytes = processes.reduce((s, p) => s + Number(p.PrivatePageCount), 0);
  const video = processes.reduce((s, p) => s + p.Dedicated, 0);
  const figures = {
    private_mb: mb(privateBytes),
    video_mb: mb(video),
    minus_video_mb: mb(privateBytes - video),
  };
  return {
    mb: figures.private_mb,
    ...figures,
    processes: processes.length,
    breakdown,
    video_breakdown: videoBreakdown,
  };
}

/** La GPU que usa la WebView2 y el backend de Skia, de SystemInfo (lo mismo que edge://gpu). */
async function gpuInUse(browser) {
  const session = await browser.newBrowserCDPSession();
  try {
    const { gpu } = await session.send('SystemInfo.getInfo');
    const renderer = gpu.auxAttributes?.glRenderer ?? '';
    // «ANGLE (<fabricante>, <adaptador> (0x<id>) Direct3D11 …)» → el nombre del adaptador.
    const adapter = /^ANGLE \([^,]+, (.+?) \(0x/.exec(renderer)?.[1] ?? renderer;
    return { adapter, skia: gpu.auxAttributes?.skiaBackendType ?? null };
  } finally {
    await session.detach();
  }
}

/** Volcado `memory-infra` de la WebView2 (cdp.mjs, `memoryDump`). */
async function memoryDump(browser) {
  const session = await browser.newBrowserCDPSession();
  try {
    return await dumpMemory(session);
  } finally {
    await session.detach();
  }
}

// Recientes y ajustes de la app durante la medida: en un temporal, que se borra al terminar.
const dataDir = mkdtempSync(join(tmpdir(), 'pdefinitive-data-'));

/** Arranca la app con `file` como argumento, como «Abrir con». */
/** Empieza a vigilar la pantalla desde la página (cada segundo y al redimensionarse): escala,
 *  resolución en px CSS y si hay más de una pantalla. Devuelve la de partida. */
const watchDisplay = (page) =>
  page.evaluate(() => {
    const now = () => ({
      dpr: devicePixelRatio,
      screen: `${screen.width}x${screen.height}`,
      extended: screen.isExtended ?? null,
    });
    const start = now();
    const changes = [];
    const check = () => {
      const current = now();
      if (JSON.stringify(current) !== JSON.stringify(changes.at(-1)?.display ?? start))
        changes.push({ at_s: Math.round(performance.now() / 1000), display: current });
    };
    window.__display = { start, changes };
    addEventListener('resize', check);
    screen.addEventListener?.('change', check);
    setInterval(check, 1000);
    return start;
  });

/** Si la pantalla cambió desde que se empezó a vigilar, la medida no vale: lanza DisplayChanged. */
async function checkDisplay(page, where) {
  const { start, changes } = await page.evaluate(() => window.__display);
  if (!changes.length) return;
  const describe = (d) =>
    `escala ${d.dpr}, pantalla de ${d.screen} px CSS` +
    (d.extended === null ? '' : d.extended ? ', varias pantallas' : ', una sola pantalla');
  throw new DisplayChanged(
    `la pantalla cambió durante la medida (visto en: ${where}): ${describe(start)} → ` +
      changes.map((c) => describe(c.display)).join(' → '),
  );
}

async function launch(file) {
  return launchApp({ args: [file], dataDir, mode, exe, browserArgs });
}

async function performancePhase() {
  if (!existsSync(pdf)) {
    if (args.includes('--pdf')) throw new Error(`No existe el PDF ${pdf}`);
    console.log(`Fase de rendimiento saltada: no existe ${pdf} (corpus/ no está en git).`);
    return { pdf, skipped: true };
  }
  const app = await launch(pdf);
  // Con --sharpest, en la pantalla de mayor escala, movida en cuanto aparece la ventana. Por defecto
  // donde la abre Windows (la principal): llevarla a otra pantalla, sobre todo si la mueve otra GPU
  // (portátil con dos), sube el proceso GPU unos 100 MB por sí solo y la medida no sería comparable.
  const placing = args.includes('--sharpest')
    ? placeOnSharpestMonitor(app.pid)
    : windowSize
      ? resizeWindow(app.pid, { width: windowSize[0], height: windowSize[1] }).then(() => null)
      : Promise.resolve(null);
  const result = { pdf };
  let browser;
  try {
    await runPerformancePhase(app, result, placing, (b) => (browser = b));
  } finally {
    // Si la medida se aborta (pantalla cambiada), el muestreo de memoria sigue en marcha.
    for (const timer of samplers) clearInterval(timer);
    samplers.clear();
    await browser?.close().catch(() => {});
    result.leftover_processes = await shutdown(app);
  }
  return result;
}

async function runPerformancePhase(app, result, placing, keepBrowser) {
  await waitForCdp(mode === 'release' ? 60_000 : 900_000, app.cdpPort);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${app.cdpPort}`);
  keepBrowser(browser);
  const page = await appPage(browser);
  await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 60_000 });
  result.moved_to_scale = await placing;
  result.gpu = await gpuInUse(browser);
  Object.assign(
    result,
    await page.evaluate(() => {
      const one = (n) => performance.getEntriesByName(n)[0];
      return {
        open_to_first_page_ms: Math.round(one('pdefinitive:open→first-page').duration),
        startup_to_engine_ready_ms: Math.round(one('pdefinitive:engine-ready')?.startTime ?? -1),
        startup_to_first_page_ms: Math.round(one('pdefinitive:first-page').startTime),
        pages_in_dom: document.querySelectorAll('[data-page]').length,
        dpr: devicePixelRatio,
        view: `${innerWidth}x${innerHeight}`,
      };
    }),
  );
  result.display = await watchDisplay(page);
  await sleep(1500);
  // Tamaño del lienzo de la página visible (con --window, ya redimensionada y repintada).
  result.canvas = await page.evaluate(() => {
    const c = document.querySelector('[data-state="painted"] canvas');
    return c ? { width: c.width, height: c.height, mp: Math.round((c.width * c.height) / 1e4) / 100 } : null;
  });

  // Zum y panel pedidos, por la interfaz, como lo haría el usuario (es o en, según el sistema).
  if (zoomPercent) {
    await page.getByRole('button', { name: /^(Zum|Zoom)/ }).click();
    const field = page.getByRole('textbox', { name: /^(Porcentaje|Percentage)$/ });
    await field.fill(String(zoomPercent));
    await field.press('Enter');
    await page.locator('[data-page][data-state="painted"]').first().waitFor({ timeout: 60_000 });
    await sleep(1500);
  }
  result.zoom = (await page.getByRole('button', { name: /^(Zum|Zoom)/ }).textContent())?.trim();
  if (withPanel) {
    await page.locator('.viewer').focus();
    await page.keyboard.press('F4');
    await page.locator('[data-thumb] canvas[data-state="painted"]').first().waitFor({ timeout: 60_000 });
    await sleep(1500);
  }
  result.panel = withPanel;
  if (nightSearch) {
    // Por la interfaz: I con el foco en el área de lectura, y Ctrl+F con el texto.
    await page.locator('.viewer').focus();
    await page.keyboard.press('i');
    await page.locator('[data-page][data-inverted]').first().waitFor({ timeout: 60_000 });
    await page.keyboard.press('Control+F');
    await page.keyboard.type(nightSearch);
    await page.locator('[data-match="current"]').first().waitFor({ timeout: 60_000 });
    await sleep(3000); // recorre el documento entero (menos de 1 s en el de 1.005 páginas)
    await page.locator('.viewer').focus();
    result.night_search = {
      query: nightSearch,
      count: (await page.getByRole('search').getByRole('status').textContent())?.trim(),
      highlights_mounted: await page.locator('[data-match]').count(),
    };
  }

  // Fluidez: tareas largas del hilo principal y tiempo en las llamadas que mueven píxeles al lienzo
  // (y entre lienzos), sea cual sea el camino de pintado del build que se mide.
  await page.evaluate(() => {
    const f = { longTasks: [], pixelMs: 0, pixelCalls: 0, pixelMaxMs: 0 };
    window.__fluency = f;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) f.longTasks.push(e.duration);
    }).observe({ type: 'longtask' });
    const wrap = (proto, name) => {
      const original = proto?.[name];
      if (!original) return;
      proto[name] = function (...a) {
        const t = performance.now();
        try {
          return original.apply(this, a);
        } finally {
          const d = performance.now() - t;
          f.pixelMs += d;
          f.pixelCalls++;
          f.pixelMaxMs = Math.max(f.pixelMaxMs, d);
        }
      };
    };
    for (const name of ['drawImage', 'getImageData', 'putImageData']) {
      wrap(window.CanvasRenderingContext2D?.prototype, name);
      wrap(window.OffscreenCanvasRenderingContext2D?.prototype, name);
    }
    wrap(window.ImageBitmapRenderingContext?.prototype, 'transferFromImageBitmap');
  });

  // Muestras de memoria, cada una con su tramo: open, pass1, pass2, pass3 o rest (reposo).
  let segment = 'open';
  const samples = [];
  const samplesStart = Date.now();
  const sample = () => {
    const s = { segment, s: Math.round((Date.now() - samplesStart) / 1000), ...memory(app.pid) };
    samples.push(s);
    return s;
  };
  result.memory_open = sample();
  const sampler = setInterval(sample, 2000);
  samplers.add(sampler);

  // Un recorrido hacia abajo (ida), hasta el final o hasta que se vea la página `pagesLimit`, o hacia
  // arriba (vuelta), hasta el principio, contando las páginas del DOM. Termina cuando lo visible está
  // a resolución completa, y anota cuánto tardó desde que paró el desplazamiento.
  const scrollThrough = async (direction) => {
    const t0 = Date.now();
    const pass = await page.evaluate(
      async ({ direction, limit }) => {
        const f = window.__fluency;
        Object.assign(f, { longTasks: [], pixelMs: 0, pixelCalls: 0, pixelMaxMs: 0 });
        let max = document.querySelectorAll('[data-page]').length;
        const observer = new MutationObserver(() => {
          max = Math.max(max, document.querySelectorAll('[data-page]').length);
        });
        observer.observe(document.body, { childList: true, subtree: true });
        const viewer = document.querySelector('.viewer');
        // Fluidez: duración de cada cuadro durante el recorrido.
        const frames = [];
        let last = performance.now();
        const frame = () =>
          new Promise((r) =>
            requestAnimationFrame((t) => {
              frames.push(t - last);
              last = t;
              r();
            }),
          );
        const shown = (n) => {
          const p = document.querySelector(`[data-page="${n}"]`);
          return !!p && p.offsetTop < viewer.scrollTop + viewer.clientHeight;
        };
        const remaining = () =>
          direction === 'down'
            ? viewer.scrollTop + viewer.clientHeight < viewer.scrollHeight - 1 && !(limit && shown(limit))
            : viewer.scrollTop > 0;
        let steps = 0;
        const start = performance.now();
        while (remaining()) {
          viewer.scrollTop += (direction === 'down' ? 0.9 : -0.9) * viewer.clientHeight;
          await frame();
          await frame();
          steps++;
        }
        observer.disconnect();
        const stop = performance.now();
        // Nítido: toda página visible pintada a resolución completa.
        const sharp = () => {
          const v = viewer.getBoundingClientRect();
          const seen = [...document.querySelectorAll('[data-page]')].filter((p) => {
            const r = p.getBoundingClientRect();
            return r.bottom > v.top && r.top < v.bottom;
          });
          return (
            seen.length > 0 &&
            seen.every((p) => p.dataset.resolution === 'full' && p.dataset.state === 'painted')
          );
        };
        while (!sharp() && performance.now() - stop < 30_000)
          await new Promise((r) => requestAnimationFrame(r));
        frames.sort((a, b) => a - b);
        return {
          direction,
          steps,
          last_page: Number(
            [...document.querySelectorAll('[data-page]')].at(-1)?.getAttribute('data-page') ?? 0,
          ),
          scroll_ms: Math.round(stop - start),
          sharp_after_stop_ms: sharp() ? Math.round(performance.now() - stop) : null,
          max,
          frame_p95_ms: Math.round((frames[Math.floor(frames.length * 0.95)] ?? 0) * 10) / 10,
          frame_max_ms: Math.round(frames.at(-1) ?? 0),
          frames_over_50ms: frames.filter((d) => d > 50).length,
          long_tasks: f.longTasks.length,
          long_tasks_ms: Math.round(f.longTasks.reduce((a, b) => a + b, 0)),
          pixel_calls: f.pixelCalls,
          pixel_ms: Math.round(f.pixelMs),
          pixel_max_ms: Math.round(f.pixelMaxMs * 10) / 10,
        };
      },
      { direction, limit: pagesLimit },
    );
    // Fin del desplazamiento, para contar el reposo.
    const end = t0 + pass.scroll_ms;
    return { ...pass, seconds: (end - t0) / 1000, end };
  };

  // Páginas montadas que guardan el lienzo a resolución completa, y cuáles de ellas se ven.
  const resolutionNow = () =>
    page.evaluate(() => {
      const v = document.querySelector('.viewer').getBoundingClientRect();
      const pages = [...document.querySelectorAll('[data-page]')].map((p) => {
        const r = p.getBoundingClientRect();
        return { full: p.dataset.resolution === 'full', seen: r.bottom > v.top && r.top < v.bottom };
      });
      return {
        mounted: pages.length,
        visible: pages.filter((p) => p.seen).length,
        full: pages.filter((p) => p.full).length,
        full_not_visible: pages.filter((p) => p.full && !p.seen).length,
      };
    });

  // A velocidad normal (NORMAL_SPEED_PX_S, hacia arriba): cuadros en los que se ve alguna página sin
  // la resolución completa. Los del primer medio segundo van aparte: en reposo solo queda lo visible
  // y la página que entra primero puede no llegar a tiempo.
  const normalScroll = () =>
    page.evaluate(
      async ({ speed, seconds }) => {
        const viewer = document.querySelector('.viewer');
        const unsharp = () => {
          const v = viewer.getBoundingClientRect();
          return [...document.querySelectorAll('[data-page]')].some((p) => {
            const r = p.getBoundingClientRect();
            const seen = r.bottom > v.top && r.top < v.bottom;
            return seen && (p.dataset.resolution !== 'full' || p.dataset.state !== 'painted');
          });
        };
        const start = performance.now();
        let last = start;
        const from = viewer.scrollTop;
        let top = from;
        const counts = { frames: 0, unsharp_frames: 0, unsharp_frames_first_500ms: 0, px: 0 };
        while (performance.now() - start < seconds * 1000 && top > 0) {
          const t = await new Promise((r) => requestAnimationFrame(r));
          top = Math.max(0, top - (speed * (t - last)) / 1000);
          last = t;
          viewer.scrollTop = top;
          counts.frames++;
          if (unsharp()) counts[t - start < 500 ? 'unsharp_frames_first_500ms' : 'unsharp_frames']++;
        }
        counts.px = Math.round(from - viewer.scrollTop);
        return counts;
      },
      { speed: NORMAL_SPEED_PX_S, seconds: NORMAL_SCROLL_S },
    );

  // Recorrido 1 (ida), reposo de 60 s, recorridos 2 y 3 (vuelta e ida) y otro reposo de 60 s. Una fuga
  // se ve en reposo: el segundo reposo se compara con el primero. Los picos de cada recorrido se
  // anotan, pero entre ida y vuelta varían por ruido y solo cuentan contra el tope.
  const passes = [];
  const pass = async (direction) => {
    const n = passes.length + 1;
    segment = `pass${n}`;
    passes.push(await scrollThrough(direction));
    await sleep(1500);
    result[`memory_after_pass${n}`] = sample();
    if (args.includes('--dump')) result[`dump_after_pass${n}`] = await memoryDump(browser);
    if (fakeDisplayChange && n === 2) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 0,
        height: 0,
        deviceScaleFactor: result.dpr + 0.25,
        mobile: false,
      });
      await sleep(1500);
    }
    await checkDisplay(page, `recorrido ${n}`);
  };
  // Reposo: medidas a 20 s y a 60 s del último desplazamiento, sin tocar nada.
  const rest = async (name, atTwenty) => {
    segment = name;
    const lastEnd = passes.at(-1).end;
    const waitUntil = (s) => sleep(Math.max(0, lastEnd + s * 1000 - Date.now()));
    await waitUntil(20);
    result[`memory_${name}_20s`] = sample();
    await checkDisplay(page, `${name}, 20 s`);
    await atTwenty?.();
    await waitUntil(60);
    result[`memory_${name}_60s`] = sample();
    await checkDisplay(page, `${name}, 60 s`);
    if (args.includes('--dump')) result[`dump_${name}_60s`] = await memoryDump(browser);
  };
  // CA5: el panel de miniaturas recorrido entero, de arriba abajo, contando las que hay en el DOM.
  if (ca5) {
    segment = 'panel';
    result.panel_walk = await page.evaluate(async () => {
      const list = document.querySelector('.thumbs');
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      let max = 0;
      const start = performance.now();
      while (list.scrollTop + list.clientHeight < list.scrollHeight - 1) {
        list.scrollTop += list.clientHeight * 0.9;
        await frame();
        await frame();
        max = Math.max(max, list.querySelectorAll('[data-thumb]').length);
      }
      return {
        seconds: Math.round((performance.now() - start) / 100) / 10,
        max_in_dom: max,
        last: Number(list.querySelector('[data-thumb]:last-of-type')?.getAttribute('data-thumb') ?? 0),
      };
    });
    await sleep(1500);
  }
  await pass('down');
  await rest('rest1');
  await pass('up');
  await pass('down');
  await rest('rest', async () => (result.resolution_at_rest = await resolutionNow()));
  clearInterval(sampler);
  result.js_heap_mb = await page.evaluate(() =>
    Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576),
  );
  // Después de las medidas de memoria, para no tocarlas.
  result.normal_scroll = await normalScroll();

  result.scroll = passes.map(({ end: _end, ...rest }) => rest);
  const peak = (...segments) =>
    samples.filter((m) => segments.includes(m.segment)).reduce((a, b) => (b.mb > a.mb ? b : a));
  result.memory_peak_pass = passes.map((_, i) => peak(`pass${i + 1}`));
  result.memory_peak = peak('open', 'panel', 'pass1', 'rest1', 'pass2', 'pass3', 'rest');
  // El pico de cada columna, muestra a muestra: el de la diferencia puede caer en otra muestra que el
  // de los Private Bytes.
  const peakOf = (key, ...segments) =>
    Math.max(...samples.filter((m) => segments.includes(m.segment)).map((m) => m[key]));
  const peakColumns = (...segments) =>
    ['private_mb', 'video_mb', 'minus_video_mb'].map((k) => peakOf(k, ...segments));
  result.curve_s_segment_total_gpu = samples.map((m) => [
    m.s,
    m.segment,
    m.mb,
    m.breakdown['gpu-process'] ?? 0,
  ]);
  result.ca2_pages_ok = Math.max(...passes.map((p) => p.max)) <= MAX_PAGES_IN_DOM;
  const growth = result.memory_rest_60s.mb / result.memory_rest1_60s.mb - 1;
  result.rnf03 = {
    rest1_60s_mb: result.memory_rest1_60s.mb,
    rest_60s_mb: result.memory_rest_60s.mb,
    rest_growth: Math.round(growth * 1000) / 1000,
    peak_mb: result.memory_peak.mb,
    peak_pass_mb: result.memory_peak_pass.map((m) => m.mb),
    rest_ok: result.memory_rest_60s.mb < REST_MAX_MB,
    peak_ok: result.memory_peak.mb < PEAK_MAX_MB,
    rest_growth_ok: growth <= MAX_REST_GROWTH,
    // Diagnóstico: las mismas muestras en sus tres columnas (Private Bytes, vídeo dedicada, diferencia).
    columns: Object.fromEntries(
      [
        ['peak_pass', result.memory_peak_pass],
        ['rest1_60s', [result.memory_rest1_60s]],
        ['rest_60s', [result.memory_rest_60s]],
      ].map(([k, ms]) => [k, ms.map((m) => [m.private_mb, m.video_mb, m.minus_video_mb])]),
    ),
    // Picos de cada columna por separado, por recorrido y en toda la medida.
    column_peaks: {
      pass: passes.map((_, i) => peakColumns(`pass${i + 1}`)),
      all: peakColumns('open', 'panel', 'pass1', 'rest1', 'pass2', 'pass3', 'rest'),
    },
  };
  result.rnf03_memory_ok = result.rnf03.rest_ok && result.rnf03.peak_ok && result.rnf03.rest_growth_ok;
  if (ca5) result.ca5_ok = result.rnf03.rest_ok && result.rnf03.peak_ok;
  // Resolución de cada página (tasks.md, «Pintado a zum alto»).
  const sharpMs = passes.map((p) => p.sharp_after_stop_ms);
  result.resolution = {
    sharp_after_stop_ms: sharpMs,
    sharp_ok: sharpMs.every((ms) => ms !== null && ms <= SHARP_MAX_MS),
    at_rest_ok: result.resolution_at_rest.full_not_visible === 0,
    normal_scroll_ok: result.normal_scroll.unsharp_frames === 0,
  };
}

async function emptyPhase() {
  const app = await launchApp({ args: [], dataDir, mode, exe, browserArgs });
  const placing = windowSize
    ? resizeWindow(app.pid, { width: windowSize[0], height: windowSize[1] })
    : Promise.resolve(null);
  const result = {};
  let browser;
  try {
    await waitForCdp(mode === 'release' ? 60_000 : 900_000, app.cdpPort);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${app.cdpPort}`);
    const page = await appPage(browser);
    await page.locator('.empty button.primary').waitFor({ timeout: 60_000 });
    await placing;
    await sleep(1500); // ya redimensionada y repintada
    result.gpu = await gpuInUse(browser);
    const start = Date.now();
    Object.assign(
      result,
      await page.evaluate(() => ({ dpr: devicePixelRatio, view: `${innerWidth}x${innerHeight}` })),
    );
    result.display = await watchDisplay(page);
    result.memory_shown = memory(app.pid);
    await sleep(Math.max(0, start + 20_000 - Date.now()));
    result.memory_20s = memory(app.pid);
    await checkDisplay(page, 'sin documento, 20 s');
    await sleep(Math.max(0, start + 60_000 - Date.now()));
    result.memory_60s = memory(app.pid);
    await checkDisplay(page, 'sin documento, 60 s');
    if (args.includes('--dump')) result.dump_60s = await memoryDump(browser);
  } finally {
    await browser?.close().catch(() => {});
    result.leftover_processes = await shutdown(app);
  }
  return result;
}

async function writePhase() {
  // Los tests nunca tocan fixtures/: copia en un temporal, con un nombre no ASCII (pasa por x-path).
  const tempDir = mkdtempSync(join(tmpdir(), 'pdefinitive-ca3-'));
  const copy = join(tempDir, 'copy á.pdf');
  copyFileSync(join(ROOT, 'fixtures', 'varias-paginas.pdf'), copy);
  const original = readFileSync(copy);
  const app = await launch(copy);
  const result = { pdf: copy };
  let cdp;
  try {
    await waitForCdp(60_000, app.cdpPort);
    result.data_folder = dataFolder(app.pid);
    const targets = await (await fetch(`http://127.0.0.1:${app.cdpPort}/json/list`)).json();
    const target = targets.find((o) => o.type === 'page' && /tauri\.localhost/.test(o.url));
    cdp = await CdpClient.connect(app.cdpPort);
    const { sessionId: pageSession } = await cdp.send('Target.attachToTarget', {
      targetId: target.id,
      flatten: true,
    });

    // CA5: toda petición de la página y del Worker del motor, vigilado desde que nace.
    const requests = [];
    cdp.listen((method, p, session) => {
      if (method === 'Network.requestWillBeSent') {
        requests.push({ url: p.request.url, from: session === pageSession ? 'page' : 'worker' });
      } else if (method === 'Target.attachedToTarget' && session === pageSession) {
        cdp
          .send('Network.enable', {}, p.sessionId)
          .finally(() => cdp.send('Runtime.runIfWaitingForDebugger', {}, p.sessionId));
      }
    });
    await cdp.send('Network.enable', {}, pageSession);
    await cdp.send(
      'Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
      pageSession,
    );
    const evaluate = async (expression) => {
      const r = await cdp.send(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        pageSession,
      );
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      }
      return r.result.value;
    };
    const waitFor = async (expression, timeoutMs = 30_000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const ready = await evaluate(expression).catch(() => false); // durante la recarga no hay contexto
        if (ready) return;
        if (Date.now() > deadline) throw new Error(`plazo agotado esperando: ${expression}`);
        await sleep(200);
      }
    };
    const firstPainted = `!!window.__harness && !!document.querySelector('[data-page="1"][data-state="painted"]')`;

    // Abrir: la app se recarga con el gancho de pruebas (?harness) y la red ya vigilada; vuelve a
    // abrir el fichero de arranque.
    await cdp.send('Page.navigate', { url: `${new URL(target.url).origin}/?harness` }, pageSession);
    await waitFor(firstPainted);

    // Recorrer el documento entero.
    const last = await evaluate(`(async () => {
      const viewer = document.querySelector('.viewer');
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      while (viewer.scrollTop + viewer.clientHeight < viewer.scrollHeight - 1) {
        viewer.scrollTop += viewer.clientHeight * 0.9;
        await frame();
        await frame();
      }
      return Array.from(document.querySelectorAll('[data-page]')).pop()?.dataset.page;
    })()`);
    await waitFor(`!!document.querySelector('[data-page="${last}"][data-state="painted"]')`);
    result.scroll_last_page = Number(last);

    // Anotar y guardar por la ruta de la app: Platform.saveAs → IPC → escritura atómica.
    // Solo se sustituye la respuesta del diálogo nativo de «Guardar como» (la orden save_dialog,
    // que es un POST a ipc.localhost): devuelve la ruta de la copia, con el formato de respuesta del
    // IPC de Tauri. La copia ya está permitida (D-01) porque se abrió por argumento. La orden
    // write_atomic pasa sin tocar.
    let dialogs = 0;
    cdp.listen((method, p, session) => {
      if (method !== 'Fetch.requestPaused' || session !== pageSession) return;
      if (p.request.method !== 'POST') {
        cdp.send('Fetch.continueRequest', { requestId: p.requestId }, pageSession);
        return;
      }
      dialogs++;
      cdp.send(
        'Fetch.fulfillRequest',
        {
          requestId: p.requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Tauri-Response', value: 'ok' },
            { name: 'Access-Control-Allow-Origin', value: '*' },
            { name: 'Access-Control-Expose-Headers', value: 'Tauri-Response' },
          ],
          body: Buffer.from(JSON.stringify(copy)).toString('base64'),
        },
        pageSession,
      );
    });
    await cdp.send(
      'Fetch.enable',
      { patterns: [{ urlPattern: '*://ipc.localhost/save_dialog*' }] },
      pageSession,
    );
    result.save = await evaluate(`(async () => {
      const { engine, platform, docId } = window.__harness;
      const id = docId();
      // D-02: el resaltado, aplicado a los bytes guardados en un documento aparte.
      const highlight = { subtype: 'Highlight', name: 'pdefinitive-medida', color: ${JSON.stringify(YELLOW)}, quads: [${JSON.stringify(RECT)}] };
      const bytes = await engine.saveChanges(id, [{ kind: 'create', page: 0, annotation: highlight }]);
      const target = { key: '', name: 'copy á.pdf', folder: null, size: 0, modified: 0, ref: null };
      return { ok: (await platform.saveAs(target, async () => bytes)) !== null, bytes: bytes.length };
    })()`);
    await cdp.send('Fetch.disable', {}, pageSession);
    result.save.dialogs_replaced = dialogs;

    // En disco: incremental (el original, intacto, al principio), sin temporales, y pdf.js lo lee.
    const onDisk = readFileSync(copy);
    result.bytes = { original: original.length, saved: onDisk.length };
    result.original_prefix_intact =
      onDisk.length > original.length && onDisk.subarray(0, original.length).equals(original);
    result.files_in_folder = readdirSync(tempDir);
    const task = getDocument({
      data: new Uint8Array(onDisk),
      standardFontDataUrl: join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/',
    });
    const pdfjsAnnotations = await (await (await task.promise).getPage(1)).getAnnotations();
    await task.destroy();
    const highlight = pdfjsAnnotations.find((a) => a.subtype === 'Highlight');
    result.pdfjs = highlight
      ? { color: Array.from(highlight.color), rect: highlight.rect.map((v) => Math.round(v)) }
      : null;

    // Reabrir en la app (vuelve a leer el fichero de arranque, ya anotado): la anotación está.
    // La marca distingue el documento recargado del anterior, que también tenía la página pintada.
    await evaluate('window.__beforeReload = true');
    await cdp.send('Page.reload', {}, pageSession);
    await waitFor(`!window.__beforeReload && ${firstPainted}`);
    result.annotations_on_reopen = await evaluate(
      // Solo el tipo: la spec 002 añadió identidad, color y cajas a cada anotación.
      `window.__harness.engine.annotations(window.__harness.docId(), 0).then((list) => list.map((a) => a.subtype))`,
    );

    result.ca3_ok =
      result.save?.ok === true &&
      result.save.dialogs_replaced === 1 &&
      result.original_prefix_intact &&
      result.files_in_folder.length === 1 &&
      JSON.stringify(result.pdfjs) === JSON.stringify({ color: [255, 220, 0], rect: [72, 715, 330, 770] }) &&
      JSON.stringify(result.annotations_on_reopen) === JSON.stringify(['Highlight']);

    // CA5: ningún origen que no sea local de Tauri. Que se vean el .wasm (Worker) y el IPC prueba
    // que la vigilancia cubre las dos cosas.
    const byOrigin = {};
    for (const p of requests) {
      const origin = /^(data|blob|about):/.test(p.url) ? p.url.split(':')[0] + ':' : new URL(p.url).origin;
      byOrigin[`${origin} (${p.from})`] = (byOrigin[`${origin} (${p.from})`] ?? 0) + 1;
    }
    const foreign = requests.filter((p) => !LOCAL_ORIGIN.test(p.url)).map((p) => p.url);
    result.network = {
      requests: requests.length,
      by_origin: byOrigin,
      foreign,
      wasm_seen: requests.some((p) => /\.wasm(\?|$)/.test(p.url)),
      ipc_seen: requests.some((p) => /^https?:\/\/ipc\.localhost/.test(p.url)),
    };
    result.ca5_ok = foreign.length === 0 && result.network.wasm_seen && result.network.ipc_seen;
  } finally {
    cdp?.close();
    result.leftover_processes = await shutdown(app);
    rmSync(tempDir, { recursive: true, force: true });
  }
  return result;
}

if (process.platform !== 'win32') throw new Error('measure-desktop solo funciona en Windows (WebView2)');
const result = { mode, phase, date: new Date().toISOString() };
try {
  if (phase === 'empty') result.empty = await emptyPhase();
  else if (phase !== 'write') result.performance = await performancePhase();
  if (phase !== 'performance' && phase !== 'empty') {
    if (mode !== 'release') throw new Error('la fase de escritura solo corre sobre el build de release');
    result.write = await writePhase();
  }
} catch (error) {
  if (!(error instanceof DisplayChanged)) throw error;
  result.invalid = error.message;
} finally {
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2));
  console.log(`Detalle: ${output}`);
}
/** Las tres columnas de una muestra de memoria: Private Bytes / vídeo dedicada / diferencia (diagnóstico). */
const columns = (m) => `${m.private_mb} / ${m.video_mb} / ${m.minus_video_mb}`;
if (result.empty) {
  const e = result.empty;
  console.log(
    `Sin documento (MB; GPU ${e.gpu.adapter} (${e.gpu.skia}), devicePixelRatio ${e.dpr}, vista ${e.view}): al aparecer ${e.memory_shown.mb} · ` +
      `20 s ${e.memory_20s.mb} · 60 s ${e.memory_60s.mb} · GPU a 60 s ${e.memory_60s.breakdown['gpu-process'] ?? '-'} · ` +
      `renderer a 60 s ${e.memory_60s.breakdown.renderer ?? '-'}`,
  );
  console.log(
    `Sin documento, a 60 s (MB; Private Bytes / vídeo dedicada / diferencia): ${columns(e.memory_60s)}`,
  );
}
const perf = result.performance?.skipped ? null : result.performance;
if (perf?.rnf03) {
  const r = perf.rnf03;
  const [p1, p2, p3] = r.peak_pass_mb;
  const growth = Math.round(r.rest_growth * 100);
  if (perf.zoom || perf.panel)
    console.log(
      `Zum ${perf.zoom} · panel ${perf.panel ? 'abierto' : 'plegado'}` +
        (perf.panel_walk
          ? ` · miniaturas recorridas hasta la ${perf.panel_walk.last} en ${perf.panel_walk.seconds} s, ` +
            `≤ ${perf.panel_walk.max_in_dom} en el DOM`
          : ''),
    );
  console.log(
    `GPU ${perf.gpu.adapter} (${perf.gpu.skia}) · ` +
      `Primera página ${perf.open_to_first_page_ms} ms · devicePixelRatio ${perf.dpr} · vista ${perf.view} · ` +
      `lienzo ${perf.canvas ? `${perf.canvas.width}×${perf.canvas.height} (${perf.canvas.mp} MP)` : '-'} · ` +
      `páginas en el DOM ≤ ${Math.max(...perf.scroll.map((p) => p.max))}`,
  );
  console.log(
    `RNF-03 (MB): abierto ${perf.memory_open.mb} · pico ${p1} (ida) · reposo tras ella 20 s ` +
      `${perf.memory_rest1_20s.mb} · 60 s ${r.rest1_60s_mb} · picos ${p2} (vuelta) · ${p3} (ida) · ` +
      `reposo final 20 s ${perf.memory_rest_20s.mb} · 60 s ${r.rest_60s_mb} ` +
      `(${growth >= 0 ? '+' : ''}${growth} % sobre el primero) · ` +
      `GPU en el pico ${perf.memory_peak.breakdown['gpu-process'] ?? '-'}`,
  );
  console.log(
    `Diagnóstico (MB; Private Bytes / vídeo dedicada / diferencia): ` +
      `abierto ${columns(perf.memory_open)} · pico ${columns(perf.memory_peak)} · reposo tras el primer ` +
      `recorrido ${columns(perf.memory_rest1_60s)} · reposo final ${columns(perf.memory_rest_60s)}`,
  );
  const z = perf.resolution_at_rest;
  const n = perf.normal_scroll;
  console.log(
    `Resolución: nítido al parar ${perf.resolution.sharp_after_stop_ms.join(' / ')} ms · en reposo, ` +
      `${z.full} a resolución completa de ${z.mounted} montadas (${z.visible} visibles) · a ` +
      `${NORMAL_SPEED_PX_S} px/s, ${n.unsharp_frames} cuadros con una página visible sin ella ` +
      `(${n.unsharp_frames_first_500ms} en el primer medio segundo) de ${n.frames}`,
  );
  for (const [i, p] of perf.scroll.entries()) {
    console.log(
      `Recorrido ${i + 1} (${p.direction === 'down' ? 'ida' : 'vuelta'}, hasta la ${p.last_page}, ${p.seconds} s): cuadro p95 ` +
        `${p.frame_p95_ms} ms, máximo ${p.frame_max_ms} ms, ${p.frames_over_50ms} de más de 50 ms · ` +
        `${p.long_tasks} tareas largas (${p.long_tasks_ms} ms) · píxeles en el hilo principal ` +
        `${p.pixel_ms} ms en ${p.pixel_calls} llamadas (máx. ${p.pixel_max_ms} ms)`,
    );
  }
}
// En CA5 solo cuentan el pico y el reposo a 60 s (y las miniaturas en el DOM).
const rules = perf && !ca5;
if (perf?.panel_walk) console.log(`CA5: ${perf.ca5_ok ? 'OK' : 'FALLO'}`);
const failures = [
  perf && !perf.ca2_pages_ok && 'CA2 (páginas en el DOM)',
  perf?.rnf03 && !perf.rnf03.rest_ok && `RNF-03 (reposo a 60 s ≥ ${REST_MAX_MB} MB)`,
  perf?.rnf03 && !perf.rnf03.peak_ok && `RNF-03 (pico ≥ ${PEAK_MAX_MB} MB)`,
  perf?.panel_walk && perf.panel_walk.max_in_dom > 30 && 'CA6 (más de 30 miniaturas en el DOM)',
  rules &&
    perf?.rnf03 &&
    !perf.rnf03.rest_growth_ok &&
    `RNF-03 (reposo final > reposo tras el primer recorrido + ${MAX_REST_GROWTH * 100} %)`,
  rules &&
    perf?.resolution &&
    !perf.resolution.sharp_ok &&
    `resolución (nítido al parar > ${SHARP_MAX_MS} ms)`,
  rules &&
    perf?.resolution &&
    !perf.resolution.at_rest_ok &&
    'resolución (en reposo, completa fuera de la vista)',
  rules &&
    perf?.resolution &&
    !perf.resolution.normal_scroll_ok &&
    `resolución (a ${NORMAL_SPEED_PX_S} px/s se ve una página sin la resolución completa)`,
  result.write && !result.write.ca3_ok && 'CA3 (escritura)',
  result.write && !result.write.ca5_ok && 'CA5 (red)',
  result.write && !result.write.data_folder?.ok && 'carpeta de datos (identifier de tauri.conf.json)',
  ...[result.performance, result.write, result.empty]
    .filter((r) => r?.leftover_processes?.length)
    .map(() => 'procesos sin terminar'),
].filter(Boolean);
if (failures.length) {
  console.error(`FALLO: ${failures.join(', ')}`);
  process.exitCode = 1;
}
if (result.invalid) {
  console.error(
    `MEDIDA NO VÁLIDA: ${result.invalid}. Repítela sin conectar ni desconectar pantallas ni cambiar ` +
      'la escala de Windows mientras mide.',
  );
  process.exitCode = INVALID_EXIT_CODE;
}
