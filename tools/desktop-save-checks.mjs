// Comprobaciones de guardar en la app de escritorio por CDP (spec 002, tramo 3: T-22 y T-24). Solo
// Windows (WebView2), sobre el build de release (antes: `pnpm tauri build --no-bundle`).
//   node tools/desktop-save-checks.mjs [--output .arnes/h2-desktop-save.json]
// Todo sobre copias en una carpeta temporal y con una carpeta de datos temporal (nunca la del usuario).
// El diálogo nativo de «Guardar como» no se abre nunca: con el gancho de Rust `PDEFINITIVE_SAVE_AS_DIR`
// (D-03), la orden `save_dialog` contesta el nombre propuesto en una carpeta temporal de la prueba y lo
// registra como elegido igual que el diálogo (D-01). Cada ruta que llega a `write_atomic` se apunta:
// todas deben estar en la carpeta temporal.
// Sesión principal (recargada con `?harness`):
//   guardar (CA8, CA22)          Ctrl+S en el mismo fichero: anexo incremental, sin temporales; lo
//                                creado y deshecho antes de guardar no llega al fichero (D-02); la
//                                capa de texto que se ve conserva sus nodos al marcar, guardar y
//                                repintar en reposo
//   guardar-otra-vez (CA8)       otro cambio y Ctrl+S: el fichero empieza por el guardado anterior
//   guardar-como (CA9)           Ctrl+Shift+S a un fichero nuevo: se escribe, el original no cambia y
//                                la pestaña y el reciente pasan al nuevo
//   bloqueado (CA12)             otra app tiene el fichero abierto sin compartir: no se escribe, se
//                                avisa, y al soltarlo (de verdad: se puede abrir para escribir) se
//                                guarda; en cada Ctrl+S, la app nunca da por guardado sin que cambie
//                                el hash
//   solo-lectura (CA12)          fichero de solo lectura: no se escribe y se avisa
//   cambiado-fuera (CA12, CA13)  cambiado por otra app: Guardar avisa y no escribe; su acción
//                                «Guardar como…» guarda en un fichero nuevo
//   contrasena (CA14)            con contraseña: se guarda cifrado con la misma; si el cifrado no se
//                                puede conservar (gancho de pruebas), no se escribe
//   cifrados (CA14)              cada cifrado habitual (RC4 de 40 y 128 bits, AES-128 y AES-256, con
//                                contraseña de usuario o solo de propietario): subrayado y nota, Ctrl+S,
//                                cerrar y reabrir; el original intacto, el mismo /Encrypt y /P, la nota
//                                igual en la app y en un documento nuevo del motor
//   mil-paginas (CA10)           el PDF de 1.000 páginas (corpus/; sin él, se salta): anexo < 64 KB
//   caida-con-cambios (CA17)     con dos pestañas con cambios cae el Worker: vuelven con sus cambios
//   cerrar-con-cambios (CA15)    cerrar la ventana con dos pestañas con cambios: Cancelar la deja viva
//                                pasado el plazo de gracia; luego No guardar y Guardar, y la app sale
// Sesiones con el gancho de pausa de Rust (D-03, `PDEFINITIVE_SAVE_PAUSE`), matadas en mitad:
//   caida-con-temporal (CA12)    tras escribir el temporal: el destino sigue igual
//   arranque-limpia (CA12)       al arrancar, el temporal que quedó se borra
//   caida-tras-renombrar (CA12)  tras renombrar: el destino está entero, con el cambio
//   reabrir-tras-caida (CA12)    al volver a abrirlo se ve la anotación
//   solo-en-temporal (CA9, CA12) toda ruta que llegó a write_atomic está en la carpeta temporal
// Cada fallo apunta el hash del destino antes y después y los temporales que quedan (`failures`).
// Sin reintentos: se espera al estado correcto (la capa de texto, las anotaciones de la página, el
// bloqueo suelto). Cada comprobación cuenta los montajes de las capas de texto (traza del gancho de
// pruebas, D-03): una capa rehecha sin cambiar de pestaña es un fallo de la app. Si una selección por
// arrastre falla, quedan una captura y la traza desde que se abrió el fichero.
// Al terminar no debe quedar ningún pdefinitive.exe.
// Las funciones que se pasan a `page.evaluate` corren en la WebView2, con sus globales:
/* global window, document */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { ROOT, appProcesses, connect, launch, processTree, sleep, waitForExit } from './cdp.mjs';
import { ENCRYPTED, FIXTURE_PASSWORD, KNOWN_LINE, PROTECTED_LINE, TEXT_LINES } from './generate-fixtures.mjs';
import { containsPlain, encryptionOf } from './qpdf-check.mjs';
import { checkAnnexes } from './verify-signature.mjs';
import { killTree } from './with-timeout.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const output = resolve(ROOT, option('--output', '.arnes/h2-desktop-save.json'));
const FIXTURES = join(ROOT, 'fixtures');
const THOUSAND = join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf');
const LINE = (k) => TEXT_LINES[0][k][1];
const TEMP = /\.pdefinitive-[0-9a-f]{16}\.tmp$/;
// Textos de la interfaz, en español o en inglés según el idioma del sistema.
const TEXT = {
  readOnly: /solo lectura|read-only/,
  locked: /Otra aplicación tiene el fichero abierto|Another app has the file open/,
  changed: /ha cambiado fuera de la app|has changed outside the app/,
  encryption: /No se puede conservar la contraseña|password cannot be kept/,
  save: /^(Guardar|Save)$/,
  discard: /^(No guardar|Don’t save)$/,
  cancel: /^(Cancelar|Cancel)$/,
};

const results = [];
const failures = [];
const figures = {};
/** La página de la sesión principal, con el gancho: en ella se apuntan los montajes (D-03). */
let tracePage = null;
/** Deja una marca en la traza de montajes de la app. */
const traceNote = (label) =>
  tracePage?.evaluate((l) => window.__harness?.traceNote(l), label).catch(() => {});
/**
 * Montajes de la capa de texto desde la marca `label` que no son el primero de su página, contados
 * por «documento:página motivo»: una capa que se rehace sin que la prueba desplace, haga zum, gire o
 * cambie de pestaña es un fallo de la app (se perdería la selección a mitad).
 */
const remountsSince = (label) =>
  tracePage
    ?.evaluate((l) => {
      const h = window.__harness;
      const events = h.mounts();
      let since = 0;
      for (let k = events.length - 1; k >= 0; k--)
        if (events[k].what === 'note' && events[k].detail === l) {
          since = events[k].at;
          break;
        }
      const counts = {};
      for (const m of h.textLayers())
        if (m.at >= since && m.reason !== 'primera') {
          const key = `${m.doc}:${m.page + 1} ${m.reason}`;
          counts[key] = (counts[key] ?? 0) + 1;
        }
      return counts;
    }, label)
    .catch(() => null) ?? null;
async function check(name, criteria, run) {
  const t0 = Date.now();
  console.log(`… ${name}`); // progreso: si algo se cuelga, se sabe dónde
  const label = `check ${name}`;
  await traceNote(label);
  try {
    const details = (await run()) ?? {};
    const layers = await remountsSince(label);
    // Las comprobaciones no desplazan, no hacen zum ni giran: una capa de texto rehecha que no venga de
    // cambiar de pestaña es un fallo de la app.
    const own = Object.keys(layers ?? {}).filter((k) => !k.endsWith('visor: cambio de pestaña'));
    assert(own.length === 0, `capa de texto rehecha sin cambiar de pestaña: ${own.join('; ')}`);
    results.push({ name, criteria, ok: true, s: (Date.now() - t0) / 1000, details, layers });
  } catch (error) {
    const layers = await remountsSince(label);
    results.push({
      name,
      criteria,
      ok: false,
      s: (Date.now() - t0) / 1000,
      error: String(error?.message ?? error),
      layers,
      trace: error?.trace,
    });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const sha = (path) =>
  existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : null;
const normalPath = (p) => {
  let real = resolve(p);
  try {
    real = realpathSync.native(real);
  } catch {
    // aún no existe: basta con resolverla
  }
  return real.toLowerCase();
};
const samePath = (a, b) => !!a && !!b && normalPath(a) === normalPath(b);
const insideOf = (p, dir) => normalPath(p).startsWith(normalPath(dir) + sep);
const startsWith = (data, prefix) =>
  data.length > prefix.length && data.subarray(0, prefix.length).equals(prefix);

/** Espera a que `condition()` se cumpla, hasta `ms`. */
async function until(condition, ms, message) {
  const deadline = Date.now() + ms;
  for (;;) {
    let value;
    try {
      value = await condition();
    } catch {
      value = false;
    }
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`plazo agotado: ${message}`);
    await sleep(100);
  }
}

async function waitExit(app, ms) {
  if (app.exitCode !== null) return true;
  return Promise.race([new Promise((r) => app.once('exit', () => r(true))), sleep(ms).then(() => false)]);
}

/** PowerShell sin perfil, con variables de entorno de más; devuelve el proceso. */
const powershell = (script, env = {}) =>
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

// Abre el fichero PD_PATH sin compartir (como otra app que lo tiene abierto) hasta que se la mate.
const HOLD_FILE = `
$f = [System.IO.File]::Open($env:PD_PATH, 'Open', 'ReadWrite', 'None')
Write-Output 'held'
Start-Sleep -Seconds 600
`;

/**
 * Los procesos con esos pid que existen ahora: pid, padre, nombre y hora de creación (ms). Con la hora
 * se distingue un proceso que sigue vivo de otro nuevo al que Windows dio el mismo pid.
 */
function processInfo(pids) {
  if (pids.length === 0) return [];
  const filter = pids.map((p) => `ProcessId=${p}`).join(' or ');
  const out = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ParentProcessId,Name,` +
        `@{n='Created';e={([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}} | ConvertTo-Json -Compress`,
    ],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  if (!out) return [];
  const list = JSON.parse(out);
  return Array.isArray(list) ? list : [list];
}

/**
 * Mata el árbol de una sesión de la app y espera a que salgan esos mismos procesos (la siguiente sesión
 * usa la misma carpeta de datos: con la WebView2 de esta viva, no arrancaría). Si a los 15 s alguno
 * sigue vivo, falla diciendo cuál; un pid reutilizado por otro proceso no cuenta.
 */
async function stopSession(proc) {
  const pids = processTree(proc.pid).map((x) => x.ProcessId);
  const before = processInfo(pids);
  const killedAt = Date.now();
  killTree(proc.pid);
  if (await waitForExit(pids, 3000)) return { reused: [] };
  const same = (p) => before.some((b) => b.ProcessId === p.ProcessId && b.Created === p.Created);
  let now = processInfo(pids);
  while (now.some(same) && Date.now() - killedAt < 15_000) {
    await sleep(500);
    now = processInfo(pids);
  }
  const alive = now.filter(same);
  const describe = (p) => `${p.Name} ${p.ProcessId} (padre ${p.ParentProcessId})`;
  assert(alive.length === 0, `la sesión matada sigue viva a los 15 s: ${alive.map(describe).join(', ')}`);
  // Los que quedan son otros procesos con un pid reutilizado: se apuntan, no son de la app.
  return { reused: now.map((p) => `${describe(p)}, creado ${p.Created - killedAt} ms después`) };
}

async function holdOpen(path) {
  const child = powershell(HOLD_FILE, { PD_PATH: path });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  await until(() => out.includes('held') || child.exitCode !== null, 15_000, 'el fichero no se abrió');
  assert(out.includes('held'), `no se pudo abrir sin compartir: ${out.trim()}`);
  return child;
}

async function checks() {
  const work = mkdtempSync(join(tmpdir(), 'pdefinitive-guardar-'));
  // La carpeta que «elige» el gancho de Guardar como: los ficheros nuevos van ahí.
  const chosen = join(work, 'elegida');
  mkdirSync(chosen);
  const temps = () => [work, chosen].flatMap((dir) => readdirSync(dir).filter((n) => TEMP.test(n)));
  /** Cada ruta que llega a `write_atomic` (su cabecera x-path), de todas las sesiones. */
  const written = [];
  const trackWrites = (pg) =>
    pg.on('request', (request) => {
      if (request.method() !== 'POST' || !/ipc\.localhost\/write_atomic/.test(request.url())) return;
      const path = request.headers()['x-path'];
      written.push(path ? decodeURIComponent(path) : '(sin x-path)');
    });
  const copy = (fixture, name) => {
    const path = join(work, name);
    copyFileSync(fixture, path);
    return path;
  };
  /** Un fallo de guardar: el hash del destino antes y después y los temporales que quedan. */
  const failure = (name, criteria, path, before) => {
    const entry = { name, criteria, file: basename(path), before, after: sha(path), temps: temps() };
    failures.push(entry);
    assert(entry.after === before, `${name}: el destino cambió`);
    assert(entry.temps.length === 0, `${name}: temporales ${entry.temps}`);
    return entry;
  };
  const apps = [];
  let browser;
  const disconnect = async () => {
    await browser?.close().catch(() => {});
    browser = undefined;
  };

  try {
    const data = join(work, 'datos');
    mkdirSync(data);
    const a = copy(join(FIXTURES, 'texto.pdf'), 'a.pdf');
    const app = await launch({ args: [a], dataDir: data, env: { PDEFINITIVE_SAVE_AS_DIR: chosen } });
    apps.push(app);
    const session = await connect(app);
    browser = session.browser;
    const page = session.page;
    tracePage = page;
    trackWrites(page);
    await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 30_000 });
    // Recargada con `?harness` (como en desktop-checks.mjs): vuelve a abrir a.pdf, el argumento.
    await page.goto(`${new URL(page.url()).origin}/?harness`, { timeout: 30_000 });
    await page.waitForFunction(
      () => !!window.__harness && !!document.querySelector('[data-page="1"][data-state="painted"]'),
      null,
      { timeout: 30_000 },
    );

    const tab = (name) => page.getByRole('tab', { name, exact: true });
    const activeName = () =>
      page.evaluate(() => {
        const list = window.__harness.tabs();
        const id = window.__harness.docId();
        return list.find((t) => t.docId === id)?.name ?? null;
      });
    const dirty = () => page.evaluate(() => window.__harness.dirty());
    const settled = () => page.evaluate(() => window.__harness.settled());
    const history = () => page.evaluate(() => window.__harness.history());
    const painted = (n = 1) =>
      page.locator(`[data-page="${n}"][data-state="painted"]`).waitFor({ timeout: 30_000 });
    const alert = (pattern) => page.locator('[role="alert"]').filter({ hasText: pattern });
    /** Abre un fichero como «Abrir con» con la app ya abierta (instancia única) y espera a verlo. */
    let openedAt = Date.now();
    const openFile = async (path, password) => {
      openedAt = Date.now();
      const other = await launch({ args: [path], dataDir: data, cdp: false });
      assert(await waitExit(other, 15_000), 'el segundo lanzamiento no terminó');
      if (password) {
        const dialog = page.getByRole('dialog');
        await dialog.locator('input').waitFor({ timeout: 15_000 });
        await dialog.locator('input').fill(password);
        await dialog.locator('input').press('Enter');
        await dialog.waitFor({ state: 'detached', timeout: 15_000 });
      }
      await until(async () => (await activeName()) === basename(path), 15_000, `${basename(path)} activa`);
      await painted();
    };
    /** La clave (la ruta, en el escritorio) de la pestaña activa. */
    const activeKey = () =>
      page.evaluate(() => {
        const id = window.__harness.docId();
        return window.__harness.tabs().find((t) => t.docId === id)?.key ?? null;
      });
    /** Selecciona arrastrando el ratón un trozo de la capa de texto y lo marca con `key`. */
    const mark = async (number, text, key) => {
      const run = page.locator(`[data-text-layer="${number}"] > span`).filter({ hasText: text });
      // Nada se evalúa en la página antes de arrastrar (cambiaría los tiempos): la traza, al fallar.
      const t0 = Date.now();
      const steps = [];
      try {
        steps.push('scrollIntoViewIfNeeded');
        await run.scrollIntoViewIfNeeded({ timeout: 5000 });
        steps.push('boundingBox');
        const box = await run.boundingBox();
        steps.push(
          `arrastre a los ${Date.now() - t0} ms ${JSON.stringify(box && { x: Math.round(box.x), y: Math.round(box.y) })}`,
        );
        await page.mouse.move(box.x + 1, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
        await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
        await page.mouse.up();
        steps.push('pastilla');
        await page.locator('.pill-bar[role="toolbar"]').first().waitFor({ timeout: 5000 });
      } catch (error) {
        // Sin reintentos: lo que pasó, para saber si fue la app o la prueba.
        const shot = output.replace(/\.json$/, `-seleccion-${Date.now()}.png`);
        await page.screenshot({ path: shot }).catch(() => {});
        const state = await page
          .evaluate(
            ({ t0, opened, n }) => {
              const h = window.__harness;
              // Lo apuntado desde que se abrió el fichero, en ms desde el principio del arrastre.
              const origin = performance.timeOrigin;
              const events = h
                .mounts()
                .filter((e) => origin + e.at >= opened - 1000)
                .map((e) => ({ ...e, t: Math.round(origin + e.at - t0) }));
              const pageEl = document.querySelector(`[data-page="${n}"]`);
              const box = pageEl?.getBoundingClientRect();
              return {
                selection: String(document.getSelection()),
                focus: document.activeElement?.className ?? null,
                hasFocus: document.hasFocus(),
                visibility: document.visibilityState,
                page: pageEl && {
                  state: pageEl.getAttribute('data-state'),
                  resolution: pageEl.getAttribute('data-resolution'),
                  top: Math.round(box.top),
                  left: Math.round(box.left),
                },
                spans: document.querySelectorAll(`[data-text-layer="${n}"] > span`).length,
                scrollTop: document.querySelector('.viewer')?.scrollTop ?? null,
                tabs: h.tabs().map((t) => `${t.name} ${t.status} ${t.zoom?.kind ?? ''}`),
                events: events.slice(-60),
              };
            },
            { t0, opened: openedAt, n: number },
          )
          .catch((e) => ({ evaluate: String(e) }));
        const failed = new Error(
          `no se pudo seleccionar «${text}» en el paso ${steps.at(-1)}: ${String(error.message).split('\n')[0]} (${shot})`,
          { cause: error },
        );
        failed.trace = { steps, ...state };
        throw failed;
      }
      await page.keyboard.press(key);
      await settled();
      assert(await dirty(), 'sin cambios tras marcar');
    };
    /** Ctrl+S y espera a que la pestaña quede sin cambios. */
    const saveNow = async () => {
      await page.keyboard.press('Control+S');
      await until(async () => !(await dirty()), 15_000, 'Guardar no terminó');
    };
    /** Las anotaciones de un fichero en disco, leídas por el motor en un documento aparte. */
    const onDisk = (path, pages = [0], password) =>
      page.evaluate(
        async ({ bytes, pages, password }) => {
          const { engine } = window.__harness;
          const doc = await engine.open(new Uint8Array(bytes), password);
          try {
            const out = [];
            for (const p of pages) out.push((await engine.annotations(doc.id, p)).map((x) => x.subtype));
            return out;
          } finally {
            await engine.close(doc.id);
          }
        },
        { bytes: Array.from(readFileSync(path)), pages, password },
      );

    await check('guardar', 'CA8, CA22', async () => {
      const original = readFileSync(a);
      const spans = '[data-text-layer="1"] > span';
      // La capa de texto llega después del pintado (se pide al motor cuando la página está pintada).
      await page.locator(spans).first().waitFor({ timeout: 15_000 });
      const tagged = await page.evaluate((s) => {
        window.taggedSpans = [...document.querySelectorAll(s)];
        return window.taggedSpans.length;
      }, spans);
      assert(tagged > 0, 'sin capa de texto en la página 1');
      await mark(1, KNOWN_LINE, 'h');
      // Creado y deshecho sin guardar entre medias: no debe llegar al fichero (CA8, D-02).
      await mark(1, LINE(2), 'n');
      await page.keyboard.type('secreto-escritorio');
      await page.keyboard.press('Control+Enter');
      await settled();
      await page.keyboard.press('Control+Z');
      await settled();
      assert(
        JSON.stringify(await history()) === '{"undo":1,"redo":1}',
        `historial: ${JSON.stringify(await history())}`,
      );
      await saveNow();
      const saved = readFileSync(a);
      assert(startsWith(saved, original), 'no empieza por el original');
      // D-02: solo lo que cambió, y en su propia línea (texto.pdf termina en «%%EOF» sin salto).
      assert(saved[original.length] === 0x0a, 'el anexo no empieza en una línea nueva');
      const { objects, problems } = await checkAnnexes(saved, original.length);
      assert(problems.length === 0, `anexo: ${problems.join('; ')}`);
      const kinds = objects.map((o) => o.kind).sort();
      assert(kinds.join() === 'Highlight,apariencia,página', `objetos del anexo: ${kinds}`);
      const text = saved.toString('latin1');
      for (const form of [
        'secreto-escritorio',
        Buffer.from('﻿secreto-escritorio', 'utf16le').swap16().toString('latin1'),
      ])
        assert(!text.includes(form), 'el texto de lo deshecho está en el fichero');
      assert(temps().length === 0, `temporales: ${temps()}`);
      const annotations = await onDisk(a);
      assert(JSON.stringify(annotations) === '[["Highlight"]]', `en disco: ${JSON.stringify(annotations)}`);
      assert(JSON.stringify(await history()) === '{"undo":0,"redo":0}', 'el historial no se vació');
      // La capa de texto que se ve conserva sus nodos al marcar, guardar y repintar en reposo (la
      // página 1, pintada a resolución completa con su última revisión): no se pierde una selección.
      await until(
        () =>
          page.evaluate(() => {
            const h = window.__harness;
            const doc = h.docId();
            const last = h
              .mounts()
              .filter((e) => e.what === 'paint' && e.doc === doc && e.page === 0)
              .at(-1);
            const el = document.querySelector('[data-page="1"]');
            return last?.detail === `r${h.pageRevision(0)}` && el?.dataset.resolution === 'full';
          }),
        15_000,
        'la página 1 no quedó en reposo',
      );
      const layer = await page.evaluate((s) => {
        const before = window.taggedSpans;
        const now = [...document.querySelectorAll(s)];
        return {
          count: now.length,
          same: now.length === before.length && now.every((x, k) => x === before[k]),
          detached: before.filter((x) => !x.isConnected).length,
        };
      }, spans);
      assert(
        layer.same && layer.count === tagged && layer.detached === 0,
        `la capa de texto se rehízo: ${JSON.stringify({ tagged, ...layer })}`,
      );
      figures.anexo_fixture = {
        original: original.length,
        saved: saved.length,
        annex: saved.length - original.length,
      };
      return { ...figures.anexo_fixture, sameLayer: tagged };
    });

    await check('guardar-otra-vez', 'CA8', async () => {
      const first = readFileSync(a);
      await mark(1, LINE(3), 'u');
      await saveNow();
      const saved = readFileSync(a);
      assert(startsWith(saved, first), 'no empieza por el guardado anterior');
      assert(temps().length === 0, `temporales: ${temps()}`);
      const annotations = await onDisk(a);
      assert(
        JSON.stringify(annotations) === '[["Highlight","Underline"]]',
        `en disco: ${JSON.stringify(annotations)}`,
      );
      return { annex: saved.length - first.length };
    });

    await check('guardar-como', 'CA9', async () => {
      const target = join(chosen, 'a.pdf');
      assert(!existsSync(target), 'el destino ya existe');
      const before = sha(a);
      await mark(1, LINE(4), 'x');
      await page.keyboard.press('Control+Shift+S');
      await until(async () => samePath(await activeKey(), target), 15_000, 'la pestaña no pasó al nuevo');
      assert(existsSync(target), 'no se escribió el fichero nuevo');
      assert(!(await dirty()), 'quedan cambios tras Guardar como');
      assert(sha(a) === before, 'el original cambió');
      assert(startsWith(readFileSync(target), readFileSync(a)), 'el nuevo no empieza por el original');
      const annotations = await onDisk(target);
      assert(
        JSON.stringify(annotations) === '[["Highlight","Underline","StrikeOut"]]',
        `en el nuevo: ${JSON.stringify(annotations)}`,
      );
      assert(temps().length === 0, `temporales: ${temps()}`);
      const recent = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('recent_files'));
      assert(samePath(recent[0]?.key, target), `recientes: ${JSON.stringify(recent[0]?.key)}`);
      return {
        target: target.slice(work.length + 1),
        tab: await activeKey(),
        recent: recent[0].key,
        original: { before, after: sha(a) },
        size: readFileSync(target).length,
      };
    });

    await check('bloqueado', 'CA12', async () => {
      const b = copy(join(FIXTURES, 'texto.pdf'), 'b.pdf');
      await openFile(b);
      await mark(1, KNOWN_LINE, 'h');
      const before = sha(b);
      const attempts = [];
      /** Lo que muestra la app tras un Ctrl+S (aviso, indicador de cambios) y el fichero en disco. */
      const snapshot = async (when) => {
        const shown = await page.evaluate(() => ({
          alert: [...document.querySelectorAll('[role="alert"]')]
            .map((e) => e.textContent.trim())
            .join(' | '),
          indicator: document.querySelectorAll('[role="tab"][aria-selected="true"] .unsaved').length,
          dirty: window.__harness.dirty(),
        }));
        let hash;
        try {
          hash = sha(b);
        } catch (error) {
          hash = `ilegible: ${error.code}`;
        }
        const readable = !hash.startsWith('ilegible');
        const entry = {
          when,
          ms: Date.now() - t0,
          ...shown,
          sha: hash,
          changed: readable ? hash !== before : null,
        };
        if (readable) entry.onDisk = JSON.stringify(await onDisk(b));
        attempts.push(entry);
        return entry;
      };
      const t0 = Date.now();
      /** Ctrl+S y, cuando el guardado termina (va en la cola de cambios), lo que se ve. */
      const attempt = async (when) => {
        await page.keyboard.press('Control+S');
        await settled();
        const entry = await snapshot(when);
        // Nunca da por guardado sin que cambie el fichero (constitución §3).
        const fail = (message) => {
          const error = new Error(`${message}: ${JSON.stringify(attempts)}`);
          error.trace = { attempts };
          throw error;
        };
        if (!entry.dirty && entry.changed !== true)
          fail(`${when}: da por guardado y el fichero no cambió (o no se puede leer)`);
        if (entry.dirty && entry.changed === true)
          fail(`${when}: el fichero cambió y la app sigue con cambios`);
        return entry;
      };
      const holder = await holdOpen(b);
      try {
        const held = await attempt('bloqueado');
        assert(
          held.dirty && held.indicator === 1 && TEXT.locked.test(held.alert),
          'sin el aviso o sin los cambios',
        );
      } finally {
        killTree(holder.pid);
        await waitExit(holder, 5000);
      }
      // Windows puede soltar el bloqueo algo después de que salga el proceso: se espera a poder abrirlo
      // para escribir, como lo abrirá la app (sin escribir nada).
      const killed = Date.now();
      await until(
        () => {
          try {
            closeSync(openSync(b, 'r+'));
            return true;
          } catch {
            return false;
          }
        },
        10_000,
        'el fichero sigue bloqueado',
      );
      const releaseMs = Date.now() - killed;
      await snapshot('soltado');
      failure('bloqueado', 'CA12', b, before);
      const released = await attempt('tras soltarlo');
      if (released.dirty || released.onDisk !== '[["Highlight"]]') {
        const error = new Error(`al soltarlo no se guardó: ${JSON.stringify(attempts)}`);
        error.trace = { attempts };
        throw error;
      }
      return { ...failures.at(-1), releaseMs, attempts };
    });

    await check('solo-lectura', 'CA12', async () => {
      const c = copy(join(FIXTURES, 'texto.pdf'), 'c.pdf');
      await openFile(c);
      await mark(1, KNOWN_LINE, 'h');
      const before = sha(c);
      chmodSync(c, 0o444);
      try {
        await page.keyboard.press('Control+S');
        await alert(TEXT.readOnly).waitFor({ timeout: 15_000 });
        await settled();
        assert(await dirty(), 'se perdieron los cambios');
        failure('solo-lectura', 'CA12', c, before);
      } finally {
        chmodSync(c, 0o666);
      }
      return failures.at(-1);
    });

    await check('cambiado-fuera', 'CA12, CA13', async () => {
      const target = join(chosen, 'd.pdf');
      assert(!existsSync(target), 'el destino ya existe');
      const d = copy(join(FIXTURES, 'texto.pdf'), 'd.pdf');
      await openFile(d);
      await mark(1, KNOWN_LINE, 'h');
      await sleep(50);
      appendFileSync(d, '\n% cambiado fuera\n');
      const before = sha(d);
      await page.keyboard.press('Control+S');
      const notice = alert(TEXT.changed);
      await notice.waitFor({ timeout: 15_000 });
      await settled();
      assert(await dirty(), 'se perdieron los cambios');
      const entry = failure('cambiado-fuera', 'CA12, CA13', d, before);
      // Su acción, «Guardar como…», guarda en un fichero nuevo.
      await notice.locator('.notice-action').click();
      await until(async () => samePath(await activeKey(), target), 15_000, 'la pestaña no pasó al nuevo');
      assert(sha(d) === before, 'd.pdf cambió con Guardar como');
      assert(JSON.stringify(await onDisk(target)) === '[["Highlight"]]', 'la copia no tiene el resaltado');
      return entry;
    });

    await check('contrasena', 'CA14', async () => {
      const e = copy(join(FIXTURES, 'contrasena.pdf'), 'e.pdf');
      const original = readFileSync(e);
      await openFile(e, FIXTURE_PASSWORD);
      await mark(1, PROTECTED_LINE, 'h');
      await saveNow();
      const saved = readFileSync(e);
      assert(startsWith(saved, original), 'no empieza por el original');
      const withoutPassword = await page.evaluate(async (bytes) => {
        try {
          const doc = await window.__harness.engine.open(new Uint8Array(bytes));
          await window.__harness.engine.close(doc.id);
          return 'abrió';
        } catch (error) {
          return error?.code ?? String(error);
        }
      }, Array.from(saved));
      assert(withoutPassword === 'password', `sin contraseña: ${withoutPassword}`);
      const annotations = await onDisk(e, [0], FIXTURE_PASSWORD);
      assert(
        JSON.stringify(annotations) === '[["Highlight"]]',
        `con contraseña: ${JSON.stringify(annotations)}`,
      );
      // Si el cifrado no se puede conservar, no se escribe.
      await mark(1, 'Página 1 de 2', 'u');
      const before = sha(e);
      await page.evaluate(() => window.__harness.breakEncryption());
      await page.keyboard.press('Control+S');
      await alert(TEXT.encryption).waitFor({ timeout: 15_000 });
      await settled();
      assert(await dirty(), 'se perdieron los cambios');
      const entry = failure('cifrado-no-conservable', 'CA14', e, before);
      return { saved: saved.length, without_password: withoutPassword, failure: entry };
    });

    await check('cifrados', 'CA14', async () => {
      const NOTE = 'Año ñandú, prueba';
      const line = () => page.locator('[data-text-layer="1"] > span').filter({ hasText: PROTECTED_LINE });
      const noteField = () => page.getByRole('textbox', { name: /^(Texto de la nota|Note text)$/ });
      /** Cuando la página ya tiene el subrayado entre los suyos, un clic lo selecciona y N abre el
       *  editor de su nota. */
      const editNote = async () => {
        await until(
          async () => (await page.evaluate(() => window.__harness.pageAnnotations(0))).includes('Underline'),
          10_000,
          'el subrayado no llegó a la página',
        );
        await line().click();
        await page.locator('[data-selected-annotation]').waitFor({ timeout: 5000 });
        await page.keyboard.press('n');
        await noteField().waitFor({ timeout: 5000 });
      };
      const out = {};
      for (const { name, user, method, R } of ENCRYPTED) {
        const path = copy(join(FIXTURES, name), `c-${name}`);
        const original = readFileSync(path);
        await openFile(path, user);
        try {
          await mark(1, PROTECTED_LINE, 'u');
          await editNote();
        } catch (error) {
          // Sin dejar cambios: la pregunta al cerrar cambiaría las comprobaciones siguientes (CA15).
          await page.keyboard.press('Escape');
          while ((await history())?.undo) {
            await page.keyboard.press('Control+Z');
            await settled();
          }
          await page.keyboard.press('Control+W'); // cerrar pestaña en el escritorio
          throw new Error(`${name}: ${error.message}`, { cause: error });
        }
        await page.keyboard.type(NOTE);
        await page.keyboard.press('Control+Enter');
        await settled();
        await saveNow();
        const saved = readFileSync(path);
        assert(startsWith(saved, original), `${name}: no empieza por el original`);
        const [before, after] = [original, saved].map((b) => JSON.stringify(encryptionOf(b)));
        assert(before === after, `${name}: otro /Encrypt: ${after}`);
        assert(!containsPlain(saved.subarray(original.length), 'ñandú'), `${name}: la nota va en claro`);
        const notes = await page.evaluate(
          async ({ bytes, password }) => {
            const { engine } = window.__harness;
            const doc = await engine.open(new Uint8Array(bytes), password);
            try {
              return (await engine.annotations(doc.id, 0)).map((a) => [a.subtype, a.contents]);
            } finally {
              await engine.close(doc.id);
            }
          },
          { bytes: Array.from(saved), password: user || undefined },
        );
        assert(
          notes.some(([subtype, contents]) => subtype === 'Underline' && contents === NOTE),
          `${name}: el motor lee ${JSON.stringify(notes)}`,
        );
        // Cerrar y reabrir: la misma nota en su editor.
        await page.keyboard.press('Control+W'); // cerrar pestaña en el escritorio
        await until(async () => (await activeName()) !== basename(path), 15_000, `${name}: no se cerró`);
        await openFile(path, user);
        await editNote();
        const value = await noteField().inputValue();
        assert(value === NOTE, `${name}: al reabrir, la nota es «${value}»`);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Control+W'); // cerrar pestaña en el escritorio
        out[name] = { method, R, annex: saved.length - original.length };
      }
      return out;
    });

    await check('mil-paginas', 'CA10', async () => {
      if (!existsSync(THOUSAND)) return { skipped: 'sin corpus' };
      const m = copy(THOUSAND, 'mil.pdf');
      const original = readFileSync(m);
      await openFile(m);
      for (let k = 1; k <= 20; k++) {
        await page
          .locator('.viewer')
          .evaluate((v, f) => (v.scrollTop = (v.scrollHeight - v.clientHeight) * f), k / 20);
        await sleep(150);
      }
      const last = await page.evaluate(
        () => window.__harness.tabs().find((t) => t.name === 'mil.pdf').page + 1,
      );
      await painted(last);
      await page.keyboard.press('Control+F');
      await page.keyboard.type('caballero');
      await page.keyboard.press('Enter');
      await until(
        async () => (await page.evaluate(() => window.__harness.search()))?.done,
        60_000,
        'búsqueda',
      );
      const found = (await page.evaluate(() => window.__harness.search())).count;
      await page.keyboard.press('Escape');
      // Un resaltado en la página que se ve tras la búsqueda (la del primer resultado).
      const current = await page.evaluate(
        () => window.__harness.tabs().find((t) => t.name === 'mil.pdf').page + 1,
      );
      await painted(current);
      await page.locator('.viewer').focus();
      await page
        .locator(`[data-text-layer="${current}"] > span`)
        .first()
        .evaluate((span) => {
          document.getSelection().selectAllChildren(span);
        });
      await page.locator('.pill-bar[role="toolbar"]').first().waitFor({ timeout: 5000 });
      await page.keyboard.press('h');
      await settled();
      await saveNow();
      const saved = readFileSync(m);
      assert(startsWith(saved, original), 'no empieza por el original');
      const annex = saved.length - original.length;
      figures.anexo_mil_paginas = {
        original: original.length,
        saved: saved.length,
        annex,
        found,
        last,
        current,
      };
      assert(annex < 64 * 1024, `anexo de ${annex} B`);
      assert(temps().length === 0, `temporales: ${temps()}`);
      return figures.anexo_mil_paginas;
    });

    await check('caida-con-cambios', 'CA17', async () => {
      const [f, g, h] = ['f.pdf', 'g.pdf', 'h.pdf'].map((n) =>
        copy(join(FIXTURES, n === 'h.pdf' ? 'varias-paginas.pdf' : 'texto.pdf'), n),
      );
      await openFile(f);
      await mark(1, KNOWN_LINE, 'h');
      await openFile(g);
      await mark(1, LINE(3), 'u');
      await openFile(h);
      const busy = await page.evaluate(() => window.__harness.docId());
      await page.evaluate((id) => window.__harness.killWorker(id, 300), busy);
      const after = await until(
        async () => {
          const list = await page.evaluate(() => window.__harness.tabs());
          const of = (n) => list.find((t) => t.name === n)?.status;
          return of('f.pdf') === 'open' && of('g.pdf') === 'open' && of('h.pdf') === 'failed' && list;
        },
        20_000,
        'f y g no se reabrieron',
      );
      const state = {};
      for (const [name, kind] of [
        ['f.pdf', 'Highlight'],
        ['g.pdf', 'Underline'],
      ]) {
        await tab(name).click();
        await until(async () => (await activeName()) === name, 5000, name);
        await settled();
        assert(await dirty(), `${name} sin el indicador`);
        const list = await page.evaluate(() => window.__harness.annotations()?.entries.map((e) => e.subtype));
        await until(
          async () =>
            JSON.stringify(
              await page.evaluate(() => window.__harness.annotations()?.entries.map((e) => e.subtype)),
            ) === JSON.stringify([kind]),
          10_000,
          `${name}: ${JSON.stringify(list)}`,
        );
        state[name] = { history: await history() };
      }
      // f se guarda: el fichero tiene el resaltado reaplicado. g se queda con cambios para el cierre.
      await tab('f.pdf').click();
      await until(async () => (await activeName()) === 'f.pdf', 5000, 'f.pdf');
      await saveNow();
      assert(JSON.stringify(await onDisk(f)) === '[["Highlight"]]', 'f.pdf no se guardó con el resaltado');
      return { tabs: after.map((t) => [t.name, t.status]), state };
    });

    await check('cerrar-con-cambios', 'CA15', async () => {
      // Con cambios, en el orden de las pestañas: c.pdf (solo lectura), e.pdf (no pudo conservar el
      // cifrado) y g.pdf (tras la caída). Cerrar la ventana pregunta por cada una: No guardar, No
      // guardar y Guardar.
      const pending = await page.evaluate(() => window.__harness.tabs().map((t) => t.name));
      const c = join(work, 'c.pdf');
      const e = join(work, 'e.pdf');
      const g = join(work, 'g.pdf');
      const before = { c: sha(c), e: sha(e), g: sha(g) };
      const closeWindow = () =>
        powershell(`(Get-Process -Id ${app.pid}).CloseMainWindow() | Out-Null`).on('error', () => {});
      const dialog = page.getByRole('alertdialog');
      closeWindow();
      await dialog.waitFor({ timeout: 15_000 });
      const first = (await dialog.innerText()).split('\n')[0];
      assert(/c\.pdf/.test(first), `primera pregunta: ${first}`);
      await dialog.getByRole('button', { name: TEXT.cancel }).click();
      await dialog.waitFor({ state: 'detached', timeout: 5000 });
      // Pasado el plazo de gracia de Rust (1,5 s), la app sigue viva y responde.
      await sleep(3000);
      assert(app.exitCode === null, 'la app salió tras Cancelar');
      assert(
        (await page.evaluate(() => window.__harness.tabs().length)) === pending.length,
        'faltan pestañas',
      );
      closeWindow();
      const asked = [];
      for (const answer of [TEXT.discard, TEXT.discard, TEXT.save]) {
        await dialog.waitFor({ timeout: 15_000 });
        asked.push((await dialog.innerText()).split('\n')[0]);
        await dialog.getByRole('button', { name: answer }).click();
        if (asked.length < 3)
          await until(
            async () => !(await dialog.innerText({ timeout: 1000 }).catch(() => '')).includes(asked.at(-1)),
            15_000,
            'siguiente pregunta',
          );
      }
      await disconnect();
      assert(await waitExit(app, 20_000), 'la app no salió tras contestar');
      assert(sha(c) === before.c, 'c.pdf cambió con No guardar');
      assert(sha(g) !== before.g, 'g.pdf no se guardó con Guardar');
      assert(sha(e) === before.e, 'e.pdf cambió con No guardar');
      return { first, asked, g_saved: true };
    });
    // g.pdf, guardado al cerrar: lo comprueba una sesión aparte (abajo), con el motor.
    const g = join(work, 'g.pdf');
    await sleep(1000);

    // --- Sesiones con el gancho de pausa: se matan en mitad del guardado ---
    // La instancia única mandaría los ficheros a la app de antes si siguiera abierta.
    if (app.exitCode === null) {
      await disconnect();
      await stopSession(app);
    }
    const pauseData = join(work, 'datos-pausa');
    mkdirSync(pauseData);
    const p = copy(join(FIXTURES, 'texto.pdf'), 'p.pdf');
    const original = readFileSync(p);
    const pausedSession = async (step, files = [p]) => {
      const paused = await launch({
        args: files,
        dataDir: pauseData,
        env: step ? { PDEFINITIVE_SAVE_PAUSE: step } : {},
      });
      apps.push(paused);
      let s;
      try {
        s = await connect(paused);
      } catch (error) {
        // Para saber por qué: la app salió (y con qué), o sigue viva sin su WebView2, o sin memoria.
        const tree = processTree(paused.pid).map((x) => x.Name);
        const state = paused.exitCode === null ? 'viva' : `salió con ${paused.exitCode}`;
        throw new Error(
          `${error.message} (app ${state}; procesos: ${tree.join(', ') || 'ninguno'}; libres ${(freemem() / 1e9).toFixed(1)} GB)`,
          { cause: error },
        );
      }
      browser = s.browser;
      trackWrites(s.page);
      await s.page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 30_000 });
      return { paused, page: s.page };
    };
    /** Marca con el ratón en una sesión sin `?harness`. */
    const markIn = async (pg, text, key) => {
      const run = pg.locator('[data-text-layer="1"] > span').filter({ hasText: text });
      const box = await run.boundingBox();
      await pg.mouse.move(box.x + 1, box.y + box.height / 2);
      await pg.mouse.down();
      await pg.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 8 });
      await pg.mouse.up();
      await pg.locator('.pill-bar[role="toolbar"]').first().waitFor({ timeout: 5000 });
      await pg.keyboard.press(key);
      await pg.locator('.unsaved').first().waitFor({ timeout: 5000 });
    };
    /** pid reutilizados por otros procesos al matar una sesión (se apuntan en el informe). */
    const reusedPids = [];
    const kill = async (paused) => {
      await disconnect();
      reusedPids.push(...(await stopSession(paused)).reused);
    };
    let renamed = false;

    await check('caida-con-temporal', 'CA12', async () => {
      const before = sha(p);
      const { paused, page: pg } = await pausedSession('after-temp');
      await markIn(pg, KNOWN_LINE, 'h');
      await pg.keyboard.press('Control+S');
      const left = await until(() => temps().length > 0 && temps(), 15_000, 'no apareció el temporal');
      await sleep(300);
      await kill(paused);
      const entry = {
        name: 'caida-con-temporal',
        criteria: 'CA12',
        file: 'p.pdf',
        before,
        after: sha(p),
        temps: temps(),
      };
      failures.push(entry);
      assert(entry.after === before, 'el destino cambió');
      return { ...entry, seen: left };
    });

    await check('arranque-limpia', 'CA12', async () => {
      const leftBefore = temps();
      assert(leftBefore.length > 0, 'no quedó temporal que limpiar');
      const { paused, page: pg } = await pausedSession('after-rename');
      await until(() => temps().length === 0, 15_000, `el temporal sigue: ${temps()}`);
      // Sigue en esta sesión: se guarda y se mata justo tras renombrar.
      const before = sha(p);
      await markIn(pg, KNOWN_LINE, 'h');
      await pg.keyboard.press('Control+S');
      await until(() => sha(p) !== before, 15_000, 'el destino no cambió');
      renamed = true;
      await sleep(300);
      await kill(paused);
      return { removed: leftBefore };
    });

    await check('caida-tras-renombrar', 'CA12', async () => {
      assert(renamed, 'sin guardado que comprobar: arranque-limpia no llegó a guardar');
      const saved = readFileSync(p);
      assert(startsWith(saved, original), 'el destino no empieza por el original');
      assert(saved.toString('latin1').trimEnd().endsWith('%%EOF'), 'el destino no termina en %%EOF');
      assert(temps().length === 0, `temporales: ${temps()}`);
      const entry = {
        name: 'caida-tras-renombrar',
        criteria: 'CA12',
        file: 'p.pdf',
        before: sha(join(FIXTURES, 'texto.pdf')),
        after: sha(p),
        temps: temps(),
      };
      failures.push(entry);
      return entry;
    });

    await check('reabrir-tras-caida', 'CA12, CA15', async () => {
      const { paused, page: pg } = await pausedSession(null, [p, g]);
      await pg.goto(`${new URL(pg.url()).origin}/?harness`, { timeout: 30_000 });
      await pg.waitForFunction(() => !!window.__harness && window.__harness.tabs().length > 0, null, {
        timeout: 30_000,
      });
      const read = (path) =>
        pg.evaluate(
          async (bytes) => {
            const { engine } = window.__harness;
            const doc = await engine.open(new Uint8Array(bytes));
            try {
              return (await engine.annotations(doc.id, 0)).map((x) => x.subtype);
            } finally {
              await engine.close(doc.id);
            }
          },
          Array.from(readFileSync(path)),
        );
      const pAnnotations = await read(p);
      const gAnnotations = await read(g);
      assert(JSON.stringify(pAnnotations) === '["Highlight"]', `p.pdf: ${JSON.stringify(pAnnotations)}`);
      assert(
        JSON.stringify(gAnnotations) === '["Underline"]',
        `g.pdf (guardado al cerrar): ${JSON.stringify(gAnnotations)}`,
      );
      await kill(paused);
      return { p: pAnnotations, g: gAnnotations };
    });

    await check('solo-en-temporal', 'CA9, CA12', async () => {
      const outside = written.filter((p) => !insideOf(p, work));
      assert(written.length >= 10, `solo ${written.length} escrituras apuntadas`);
      assert(outside.length === 0, `fuera de la carpeta temporal: ${outside}`);
      return {
        writes: written.length,
        files: [...new Set(written.map((p) => p.slice(work.length + 1)))],
        reusedPids,
      };
    });
  } finally {
    await disconnect();
    for (const app of apps) {
      killTree(app.pid);
      await waitExit(app, 3000);
    }
    await sleep(1000);
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.platform !== 'win32') throw new Error('desktop-save-checks solo funciona en Windows (WebView2)');
const t0 = Date.now();
const before = appProcesses();
if (before.length) {
  // La instancia única mandaría los ficheros a esa app, y las comprobaciones no valdrían.
  results.push({
    name: 'previo',
    ok: false,
    error: `ya hay ${before.length} pdefinitive.exe abiertos: ciérralos`,
  });
} else {
  await checks();
}
const leftover = appProcesses().map((x) => x.ProcessId);
const summary = {
  date: new Date().toISOString(),
  seconds: Math.round((Date.now() - t0) / 1000),
  checks: results,
  failures,
  figures,
  leftover_processes: leftover,
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(summary, null, 2));
for (const r of results) {
  console.log(
    `${r.ok ? 'OK   ' : 'FALLO'} ${r.name.padEnd(22)} ${(r.criteria ?? '').padEnd(10)} ${r.s ?? 0} s${r.ok ? '' : `  ${r.error}`}`,
  );
}
console.log(`Procesos de la app que quedan: ${leftover.length}. Detalle: ${output}`);
process.exitCode = results.every((r) => r.ok) && leftover.length === 0 ? 0 : 1;
