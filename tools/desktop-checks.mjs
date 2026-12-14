// Comprobaciones de la app de escritorio por CDP (spec 001, T-02). Solo Windows (WebView2).
//   node tools/desktop-checks.mjs [--write] [--output .arnes/h1-desktop-checks.json]
// Sobre el build de release (antes: `pnpm tauri build --no-bundle`). Con --write, primero corre la
// fase de escritura de `measure-desktop.mjs` (H0: guardar, red y carpeta de datos), como en el paso
// «escritorio» de la suite, y falla si falla cualquiera de las dos. La medida de memoria va aparte:
// `pnpm test:memoria`.
// Una comprobación por criterio, en un único recorrido que comparte carpeta de trabajo y carpeta de
// datos de la app (`PDEFINITIVE_DATA_DIR`, temporales; nunca la del usuario):
//   argumento (CA2)        `pdefinitive.exe uno.pdf` abre uno.pdf
//   instancia-unica (CA2)  otro lanzamiento con dos.pdf: segunda pestaña, un solo proceso
//   atajos-pestanas (CA14) Ctrl+Tab y Ctrl+Shift+Tab cambian de pestaña
//   nitidez-otra-pantalla (CA4) llevar la ventana a una pantalla de otra escala vuelve a pintar la
//                          página a la nueva (lienzo = caja × devicePixelRatio). Con una sola escala
//                          de pantalla (la CI), se salta
//   d01-lectura (CA22)     read_file con una ruta no elegida falla; con la del argumento, lee
//   d01-escritura (CA17)   write_atomic a una ruta no elegida falla sin crear ni tocar nada; a la
//                          del argumento, escribe
//   recientes (CA12)       página 3 a 150 %, cerrar la ventana y relanzar: el reciente abre sin
//                          diálogo, en su posición y a 150 %
//   d01-recientes (CA22)   tras relanzar, read_file con la ruta de un reciente lee
//   reciente-borrado (CA12) un reciente que ya no está da un aviso y sale de la lista
//   datos-corruptos (CA12) un recent.json y un settings.json ilegibles no impiden arrancar
//   mismo-id-copia (F-07)  dos copias del mismo PDF (mismo /ID) en rutas distintas: dos entradas, y
//                          la copia empieza desde el principio
//   mismo-id-movido (F-07) mover una de ellas y abrirla: sustituye a la entrada antigua y abre en su
//                          posición; la copia sigue en la lista
//   d04-guardado (CA18)    con el gancho de pruebas (?harness): guardar unos bytes que el motor no
//                          abre falla con `not_a_pdf` sin llegar a Rust (ni al diálogo) y sin tocar el
//                          destino; unos válidos lo sustituyen, sin temporales, y se reabren
//   caida-worker (CA21)    con tres pestañas, el Worker cae con la tercera en curso: las otras dos se
//                          reabren (leídas otra vez del disco) en su página, su zum y su giro, y la
//                          tercera muestra el aviso
// Al terminar no debe quedar ningún pdefinitive.exe.
// Las funciones que se pasan a `page.evaluate` corren en la WebView2, con sus globales:
/* global window, document, requestAnimationFrame */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import {
  ROOT,
  appProcesses,
  connect,
  launch,
  monitors,
  moveToMonitor,
  processTree,
  shutdown,
  sleep,
  waitForExit,
} from './cdp.mjs';
import { FIXTURE_PASSWORD } from './generate-fixtures.mjs';
import { killTree } from './with-timeout.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const output = resolve(ROOT, option('--output', '.arnes/h1-desktop-checks.json'));

const results = [];
async function check(name, criteria, run) {
  const t0 = Date.now();
  console.log(`… ${name}`); // progreso: si algo se cuelga, se sabe dónde
  try {
    const details = (await run()) ?? {};
    results.push({ name, criteria, ok: true, s: (Date.now() - t0) / 1000, details });
  } catch (error) {
    results.push({
      name,
      criteria,
      ok: false,
      s: (Date.now() - t0) / 1000,
      error: String(error?.message ?? error),
    });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** Llama a una orden de Rust desde la página, como lo haría una interfaz comprometida (D-01). */
async function invoke(page, command, { args, body, headers } = {}) {
  return page.evaluate(
    async ({ command, args, body, headers }) => {
      try {
        const payload = body ? new Uint8Array(body) : args;
        const result = await window.__TAURI_INTERNALS__.invoke(
          command,
          payload,
          headers ? { headers } : undefined,
        );
        return { ok: true, bytes: result instanceof ArrayBuffer ? result.byteLength : null };
      } catch (error) {
        return { ok: false, code: error?.code ?? String(error) };
      }
    },
    { command, args, body, headers },
  );
}

// Con el SHA-256 de los bytes, como lo manda la interfaz (D-04): sin él, Rust no escribe.
const writeTo = (page, path, bytes) =>
  invoke(page, 'write_atomic', {
    body: Array.from(bytes),
    headers: {
      'x-path': encodeURIComponent(path),
      'x-sha256': createHash('sha256').update(bytes).digest('hex'),
    },
  });

const activeTab = (page) => page.getByRole('tab', { selected: true });
const tabNames = async (page) => (await page.getByRole('tab').allInnerTexts()).map((n) => n.trim());
const scrollTop = (page) => page.locator('.viewer').evaluate((v) => v.scrollTop);
// El botón de zum muestra el valor («150 %» en español, «150%» en inglés, según el idioma del sistema).
const ZOOM_150 = /^150\s?%$/;
const zoomText = async (page) => (await page.locator('.zoom-button').innerText()).trim();

/** Elige «Ajustar al ancho» en la lista del zum (en español o en inglés, según el sistema). */
async function fitWidth(page) {
  await page.locator('.zoom-button').click();
  const list = page.locator('.zoom-root .list');
  await list.getByRole('button', { name: /^(Ajustar al ancho|Fit width)$/ }).click();
  await list.waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('.viewer').evaluate((v) => new Promise((r) => requestAnimationFrame(() => r(v))));
}

/** El punto del documento bajo `p` (px de la ventana): su página y sus fracciones en ella. */
const pointUnder = (page, p) =>
  page.evaluate((p) => {
    const el = document.elementsFromPoint(p.x, p.y).find((e) => e.dataset?.page);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return {
      number: Number(el.dataset.page),
      fx: (p.x - b.left) / b.width,
      fy: (p.y - b.top) / b.height,
      w: b.width,
      h: b.height,
    };
  }, p);

/** Elige 150 % en la lista del zum (CA12 con el zum, T-27). */
async function zoomTo150(page) {
  await page.locator('.zoom-button').click();
  const list = page.locator('.zoom-root .list');
  await list.getByRole('button', { name: ZOOM_150 }).click();
  await list.waitFor({ state: 'detached', timeout: 5000 });
  await until(async () => ZOOM_150.test(await zoomText(page)), 5000, 'el zum no llegó a 150 %');
}

/** Deja arriba la página `number` (desde 1), más `extra` px, montándola si hace falta. */
async function scrollToPage(page, number, extra) {
  return page.evaluate(
    async ({ number, extra }) => {
      const v = () => document.querySelector('.viewer');
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const find = () => document.querySelector(`[data-page="${number}"]`);
      for (let i = 0; !find(); i++) {
        if (i > 200) throw new Error(`la página ${number} no llega a montarse`);
        v().scrollTop += 0.9 * v().clientHeight;
        await frame();
        await frame();
      }
      v().scrollTop = find().offsetTop + extra;
      await frame();
      return v().scrollTop;
    },
    { number, extra },
  );
}

/** Cierra la ventana como el usuario (WM_CLOSE): pasa por `CloseRequested` y el guardado al cerrar. */
function closeWindow(pid) {
  spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).CloseMainWindow()`],
    {
      stdio: 'ignore',
      windowsHide: true,
    },
  );
}

async function waitExit(app, ms) {
  if (app.exitCode !== null) return true;
  return Promise.race([new Promise((r) => app.once('exit', () => r(true))), sleep(ms).then(() => false)]);
}

/** Espera a que `condition()` se cumpla, hasta `ms`. */
async function until(condition, ms, message) {
  const deadline = Date.now() + ms;
  for (;;) {
    let value;
    try {
      value = await condition();
    } catch {
      value = false; // p. ej., recent.json a medio escribir
    }
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`plazo agotado: ${message}`);
    await sleep(100);
  }
}

/** Escribe la contraseña de contrasena.pdf en el diálogo y lo acepta. */
async function unlock(page) {
  const field = page.locator('dialog input[type="password"]');
  await field.waitFor({ timeout: 30_000 });
  await field.fill(FIXTURE_PASSWORD);
  await field.press('Enter');
  await field.waitFor({ state: 'detached', timeout: 15_000 });
}

async function checks() {
  const work = mkdtempSync(join(tmpdir(), 'pdefinitive-checks-'));
  const dataDir = join(work, 'datos');
  mkdirSync(dataDir);
  const fixture = join(ROOT, 'fixtures', 'varias-paginas.pdf');
  const uno = join(work, 'uno.pdf');
  const dos = join(work, 'dos.pdf');
  const ajeno = join(work, 'ajeno.pdf'); // existe, pero nadie lo eligió
  const nuevo = join(work, 'nuevo.pdf'); // no existe, y nadie lo eligió
  for (const f of [uno, dos, ajeno]) copyFileSync(fixture, f);
  const apps = [];
  const start = async (launchArgs) => {
    const app = await launch({ args: launchArgs, dataDir });
    apps.push(app);
    return app;
  };
  let browser;
  const disconnect = async () => {
    await browser?.close().catch(() => {});
    browser = undefined;
  };

  try {
    // --- Primer arranque: argumento, instancia única y D-01 ---
    const first = await start([uno]);
    const session = await connect(first);
    browser = session.browser;
    let page = session.page;

    await check('argumento', 'CA2', async () => {
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 30_000 });
      const names = await tabNames(page);
      assert(JSON.stringify(names) === JSON.stringify(['uno.pdf']), `pestañas: ${names}`);
      return { tabs: names };
    });

    await check('instancia-unica', 'CA2', async () => {
      const second = await launch({ args: [dos], dataDir, cdp: false });
      const exited = await waitExit(second, 15_000);
      assert(exited, 'el segundo lanzamiento no terminó');
      await page.getByRole('tab', { name: 'dos.pdf' }).waitFor({ timeout: 15_000 });
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 15_000 });
      const names = await tabNames(page);
      const processes = appProcesses().length;
      assert(JSON.stringify(names) === JSON.stringify(['uno.pdf', 'dos.pdf']), `pestañas: ${names}`);
      assert(processes === 1, `procesos pdefinitive.exe: ${processes}`);
      return { tabs: names, second_exit_code: second.exitCode, processes };
    });

    await check('atajos-pestanas', 'CA14', async () => {
      // Los del escritorio, que la web no puede usar (F-06): Ctrl+Tab y Ctrl+Shift+Tab.
      await page.locator('.viewer').focus();
      await page.keyboard.press('Control+Tab');
      await activeTab(page).filter({ hasText: 'uno.pdf' }).waitFor({ timeout: 5000 });
      await page.keyboard.press('Control+Shift+Tab');
      await activeTab(page).filter({ hasText: 'dos.pdf' }).waitFor({ timeout: 5000 });
      return { tabs: await tabNames(page) };
    });

    await check('nitidez-otra-pantalla', 'CA4', async () => {
      const here = await page.evaluate(() => window.devicePixelRatio);
      const target = monitors().find((m) => m.scale !== here);
      if (!target) return { skipped: `una sola escala de pantalla (${here})` };
      moveToMonitor(first.pid, target);
      const shown = () =>
        page.evaluate(() => {
          const canvas = document.querySelector('[data-page="1"] canvas');
          const r = canvas.getBoundingClientRect();
          const d = window.devicePixelRatio;
          return {
            dpr: d,
            canvas: [canvas.width, canvas.height],
            box: [r.width * d, r.height * d],
            left: r.left * d,
          };
        });
      const s = await until(
        async () => {
          const g = await shown();
          const fits = Math.abs(g.canvas[0] - g.box[0]) <= 1 && Math.abs(g.canvas[1] - g.box[1]) <= 1;
          return g.dpr === target.scale && fits && g;
        },
        10_000,
        `la página no se volvió a pintar a ${target.scale}`,
      );
      assert(Math.abs(s.left - Math.round(s.left)) < 0.01, `página en medio píxel: ${s.left}`);
      return { from: here, ...s };
    });

    await check('pellizco', 'CA4', async () => {
      // Pellizco sintético por CDP. «mouse» es el del touchpad: WebView2 lo convierte en Ctrl+rueda
      // solo con su pellizco activo (src-tauri, `enable_pinch`); sin él, la página no recibe nada.
      // «touch», dos dedos en la pantalla. En el visor amplía el zum siguiendo a los dedos, el punto
      // bajo ellos se queda en su sitio y la interfaz no se amplía (sin zum de página de WebView2);
      // fuera del visor, nada cambia.
      const session = await page.context().newCDPSession(page);
      const pinch = (at, source) =>
        session.send('Input.synthesizePinchGesture', {
          ...at,
          scaleFactor: 1.5,
          gestureSourceType: source,
        });
      const pageScale = () => page.evaluate(() => window.visualViewport.scale);
      const result = {};
      try {
        for (const source of ['mouse', 'touch']) {
          await fitWidth(page);
          const box = await page.locator('.viewer').boundingBox();
          const fingers = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 3) };
          const before = await pointUnder(page, fingers);
          const zoomBefore = await zoomText(page);
          await pinch(fingers, source);
          await until(
            async () => (await pointUnder(page, fingers))?.w > before.w * 1.4,
            5000,
            `${source}: el pellizco no amplió el zum (estaba en ${zoomBefore})`,
          );
          await sleep(300); // la vista ya quieta
          const after = await pointUnder(page, fingers);
          const drift = {
            x: Math.round((after.fx - before.fx) * after.w * 10) / 10,
            y: Math.round((after.fy - before.fy) * after.h * 10) / 10,
          };
          const scale = await pageScale();
          assert(after.number === before.number, `${source}: otra página bajo los dedos`);
          assert(
            Math.abs(drift.x) <= 4 && Math.abs(drift.y) <= 4,
            `${source}: deriva ${JSON.stringify(drift)} px`,
          );
          assert(scale === 1, `${source}: WebView2 amplió la interfaz (escala ${scale})`);
          result[source] = { zoom: [zoomBefore, await zoomText(page)], drift };
        }
        // Fuera del visor (la barra de arriba): ni zum del visor ni de la interfaz.
        await fitWidth(page);
        const bar = await page.locator('header.bar').boundingBox();
        const onBar = { x: Math.round(bar.x + bar.width * 0.6), y: Math.round(bar.y + bar.height / 2) };
        const zoomBefore = await zoomText(page);
        for (const source of ['mouse', 'touch']) await pinch(onBar, source);
        await sleep(300);
        const zoomAfter = await zoomText(page);
        const scale = await pageScale();
        assert(
          zoomAfter === zoomBefore && scale === 1,
          `en la barra: ${zoomBefore} → ${zoomAfter}, escala ${scale}`,
        );
        result.bar = { zoom: zoomAfter, page_scale: scale };
      } finally {
        await session.detach().catch(() => {});
        await fitWidth(page);
      }
      return result;
    });

    await check('d01-lectura', 'CA22', async () => {
      const denied = await invoke(page, 'read_file', { args: { path: ajeno } });
      const allowed = await invoke(page, 'read_file', { args: { path: uno } });
      assert(!denied.ok && denied.code === 'not_allowed', `ruta no elegida: ${JSON.stringify(denied)}`);
      assert(
        allowed.ok && allowed.bytes === statSync(uno).size,
        `ruta del argumento: ${JSON.stringify(allowed)}`,
      );
      return { denied, allowed };
    });

    await check('d01-escritura', 'CA17', async () => {
      const before = readFileSync(ajeno);
      const bytes = Buffer.concat([readFileSync(dos), Buffer.from('\n% escrito por desktop-checks\n')]);
      const existing = await writeTo(page, ajeno, bytes);
      const missing = await writeTo(page, nuevo, bytes);
      const argument = await writeTo(page, dos, bytes); // dos.pdf llegó por argumento (instancia única)
      assert(!existing.ok && existing.code === 'not_allowed', `ajeno: ${JSON.stringify(existing)}`);
      assert(readFileSync(ajeno).equals(before), 'ajeno.pdf cambió');
      assert(!missing.ok && missing.code === 'not_allowed', `nuevo: ${JSON.stringify(missing)}`);
      assert(!existsSync(nuevo), 'nuevo.pdf se creó');
      assert(argument.ok && readFileSync(dos).equals(bytes), `dos: ${JSON.stringify(argument)}`);
      return { existing, missing, argument };
    });

    // --- Recientes: página 3 a 150 %, cerrar la ventana y relanzar ---
    let top = 0;
    await check('recientes', 'CA12', async () => {
      await page.getByRole('tab', { name: 'uno.pdf' }).click();
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 15_000 });
      await zoomTo150(page);
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 15_000 });
      top = await scrollToPage(page, 3, 25);
      // Sin esperar al guardado tras dejar de desplazarse (500 ms): lo guarda el cierre.
      await disconnect();
      const firstTree = processTree(first.pid).map((p) => p.ProcessId);
      closeWindow(first.pid);
      assert(await waitExit(first, 10_000), 'la ventana no se cerró');
      // Su WebView2 sale después que la app (a veces segundos después, con el puerto CDP abierto al
      // principio): se espera a que salga el árbol entero antes de relanzar.
      assert(await waitForExit(firstTree, 15_000), 'la WebView2 de la primera instancia no terminó');
      const saved = JSON.parse(readFileSync(join(dataDir, 'recent.json'), 'utf8'));
      const entry = saved.entries.find((e) => e.name === 'uno.pdf');
      assert(entry?.position?.page === 2, `posición guardada al cerrar: ${JSON.stringify(entry?.position)}`);
      const zoom = entry.position.zoom;
      assert(
        zoom?.mode === 'percent' && zoom.percent === 150,
        `zum guardado al cerrar: ${JSON.stringify(zoom)}`,
      );

      const relaunched = await start([]);
      const again = await connect(relaunched);
      browser = again.browser;
      page = again.page;
      const recents = page.locator('ul[aria-labelledby="recents-title"] button');
      await recents.first().waitFor({ timeout: 30_000 });
      const listed = (await recents.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
      // «pág. 3 de 12» o «p. 3 of 12», según el idioma del sistema: al final de la entrada.
      const unoEntry = listed.find((t) => t.startsWith('uno.pdf')) ?? '';
      assert(/\b3\D+12$/.test(unoEntry), `recientes: ${listed}`);
      return { saved_position: entry.position, listed, relaunched_pid: relaunched.pid };
    });

    await check('d01-recientes', 'CA22', async () => {
      const recent = await invoke(page, 'read_file', { args: { path: uno } });
      const denied = await invoke(page, 'read_file', { args: { path: ajeno } });
      assert(
        recent.ok && recent.bytes === statSync(uno).size,
        `ruta de recientes: ${JSON.stringify(recent)}`,
      );
      assert(!denied.ok && denied.code === 'not_allowed', `ruta no elegida: ${JSON.stringify(denied)}`);
      return { recent, denied };
    });

    await check('recientes-sin-dialogo', 'CA12', async () => {
      // Un diálogo nativo bloquearía la apertura: la página 3 pintada prueba que no lo hubo.
      await page.locator('ul[aria-labelledby="recents-title"] button', { hasText: 'uno.pdf' }).click();
      await activeTab(page).filter({ hasText: 'uno.pdf' }).waitFor({ timeout: 15_000 });
      await page.locator('[data-page="3"][data-state="painted"]').waitFor({ timeout: 15_000 });
      let current = await scrollTop(page);
      for (let i = 0; i < 20 && Math.abs(current - top) > 1; i++) {
        await sleep(100);
        current = await scrollTop(page);
      }
      assert(Math.abs(current - top) <= 1, `desplazamiento ${current}, esperado ${top}`);
      const zoom = await zoomText(page);
      assert(ZOOM_150.test(zoom), `zum al reabrir: ${zoom}`);
      return { scroll_top: current, expected: top, zoom };
    });

    await check('reciente-borrado', 'CA12', async () => {
      rmSync(dos);
      await page.keyboard.press('Control+W');
      const missing = page.locator('ul[aria-labelledby="recents-title"] button', { hasText: 'dos.pdf' });
      await missing.click({ timeout: 15_000 });
      const notice = page.getByRole('alert');
      await notice.waitFor({ timeout: 15_000 });
      const text = await notice.innerText();
      assert(text.includes('dos.pdf'), `aviso: ${text}`);
      await missing.waitFor({ state: 'detached', timeout: 15_000 });
      const saved = JSON.parse(readFileSync(join(dataDir, 'recent.json'), 'utf8'));
      assert(!saved.entries.some((e) => e.name === 'dos.pdf'), 'dos.pdf sigue en recent.json');
      return { notice: text };
    });
    await disconnect();
    for (const app of apps) await shutdown(app);

    // --- Datos corruptos ---
    await check('datos-corruptos', 'CA12', async () => {
      writeFileSync(join(dataDir, 'recent.json'), '{ esto no es json');
      writeFileSync(join(dataDir, 'settings.json'), '[1, 2');
      const corrupt = await connect(await start([]));
      browser = corrupt.browser;
      await corrupt.page.locator('.empty .drop').waitFor({ timeout: 30_000 });
      const recents = await corrupt.page.locator('ul[aria-labelledby="recents-title"]').count();
      assert(recents === 0, 'con datos ilegibles, la lista de recientes debería estar vacía');
      return { started: true };
    });
    await disconnect();
    for (const app of apps) await shutdown(app);

    // --- Mismo /ID en dos rutas (F-07), con su propia carpeta de datos ---
    const idData = join(work, 'datos-id');
    mkdirSync(idData);
    const docIn = (folder) => {
      mkdirSync(join(work, folder));
      return join(work, folder, 'doc.pdf');
    };
    const [a, b, c] = ['a', 'b', 'c'].map(docIn);
    copyFileSync(join(ROOT, 'fixtures', 'contrasena.pdf'), a); // el único fixture con /ID
    const docEntries = () =>
      JSON.parse(readFileSync(join(idData, 'recent.json'), 'utf8')).entries.filter(
        (e) => e.name === 'doc.pdf',
      );
    const folders = () => docEntries().map((e) => basename(e.folder));
    const openByInstance = async (path) => {
      const second = await launch({ args: [path], dataDir: idData, cdp: false });
      assert(await waitExit(second, 15_000), 'el segundo lanzamiento no terminó');
    };
    let idTop = 0;
    await check('mismo-id-copia', 'F-07', async () => {
      const app = await launch({ args: [a], dataDir: idData });
      apps.push(app);
      ({ browser, page } = await connect(app));
      await unlock(page);
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 30_000 });
      idTop = await scrollToPage(page, 2, 25);
      await until(() => docEntries()[0]?.position?.page === 1, 5000, 'posición de a/doc.pdf guardada');
      copyFileSync(a, b);
      await openByInstance(b);
      await unlock(page);
      await until(async () => (await page.getByRole('tab').count()) === 2, 15_000, 'segunda pestaña');
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 15_000 });
      const copyTop = await scrollTop(page);
      assert(copyTop === 0, `la copia no empieza desde el principio: ${copyTop}`);
      await until(() => folders().join() === 'b,a', 5000, `recientes: ${folders()}`);
      return { recents: folders(), copy_scroll_top: copyTop };
    });

    await check('mismo-id-movido', 'F-07', async () => {
      renameSync(a, c);
      await openByInstance(c);
      await unlock(page);
      await until(async () => (await page.getByRole('tab').count()) === 3, 15_000, 'tercera pestaña');
      await page.locator('[data-page="2"][data-state="painted"]').waitFor({ timeout: 15_000 });
      const movedTop = await until(
        async () => {
          const top = await scrollTop(page);
          return Math.abs(top - idTop) <= 1 && top;
        },
        3000,
        `el movido no abre en la posición de a/doc.pdf (${idTop})`,
      );
      await until(() => folders().join() === 'c,b', 5000, `recientes: ${folders()}`);
      return { recents: folders(), scroll_top: movedTop, expected: idTop };
    });
    await disconnect();
    for (const app of apps) await shutdown(app);

    // --- D-04 y caída del Worker (tramo 3), con su propia carpeta de datos y el gancho de pruebas ---
    const t3Data = join(work, 'datos-t3');
    mkdirSync(t3Data);
    const [p1, p2, p3] = ['p1.pdf', 'p2.pdf', 'p3.pdf'].map((n) => join(work, n));
    for (const p of [p1, p2, p3]) copyFileSync(fixture, p);
    const t3 = await launch({ args: [p1], dataDir: t3Data });
    apps.push(t3);
    ({ browser, page } = await connect(t3));
    await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 30_000 });
    // La app se recarga con `?harness` (como en measure-desktop.mjs) y vuelve a abrir p1, el argumento.
    await page.goto(`${new URL(page.url()).origin}/?harness`, { timeout: 30_000 });
    await page.waitForFunction(
      () => !!window.__harness && !!document.querySelector('[data-page="1"][data-state="painted"]'),
      null,
      { timeout: 30_000 },
    );
    for (const p of [p2, p3]) {
      const other = await launch({ args: [p], dataDir: t3Data, cdp: false });
      assert(await waitExit(other, 15_000), 'el segundo lanzamiento no terminó');
    }
    await until(async () => (await page.getByRole('tab').count()) === 3, 15_000, 'tres pestañas');
    await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 15_000 });

    await check('d04-guardado', 'CA18', async () => {
      // Solo se sustituye la respuesta del diálogo nativo de «Guardar como» (la orden save_dialog, un
      // POST a ipc.localhost, como en measure-desktop.mjs): devuelve p2, que llegó por argumento
      // (D-01 la permite). write_atomic y read_file pasan sin tocar. Cada orden que llega a Rust se
      // ve en la red.
      const reached = [];
      const onRequest = (request) => {
        const m = /ipc\.localhost\/([\w|:-]+)/.exec(request.url());
        if (m && request.method() === 'POST') reached.push(m[1]);
      };
      page.on('request', onRequest);
      await page.route(/ipc\.localhost\/save_dialog/, (route) =>
        route.fulfill({
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Tauri-Response': 'ok',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Expose-Headers': 'Tauri-Response',
          },
          body: JSON.stringify(p2),
        }),
      );
      try {
        const before = readFileSync(p2);
        const bad = await page.evaluate(async () => {
          try {
            const target = { key: 'p2.pdf', name: 'p2.pdf', folder: null, size: 0, modified: 0, ref: null };
            await window.__harness.platform.saveAs(target, async () =>
              new TextEncoder().encode('esto no es un PDF'),
            );
            return { ok: true };
          } catch (error) {
            return { ok: false, code: error?.code };
          }
        });
        const badReached = [...reached];
        assert(!bad.ok && bad.code === 'not_a_pdf', `bytes ilegibles: ${JSON.stringify(bad)}`);
        assert(
          !badReached.some((c) => c === 'save_dialog' || c === 'write_atomic'),
          `llegó a Rust: ${badReached}`,
        );
        assert(readFileSync(p2).equals(before), 'p2.pdf cambió con unos bytes ilegibles');

        reached.length = 0;
        const good = await page.evaluate(async (path) => {
          const { engine, platform, tabs } = window.__harness;
          const id = tabs().find((t) => t.name === 'p2.pdf').docId;
          // D-02: el resaltado, aplicado a los bytes guardados en un documento aparte.
          const highlight = {
            subtype: 'Highlight',
            name: 'pdefinitive-comprobacion',
            color: { r: 255, g: 220, b: 0 },
            quads: [{ left: 72, bottom: 715, right: 330, top: 770 }],
          };
          const bytes = await engine.saveChanges(id, [{ kind: 'create', page: 0, annotation: highlight }]);
          const target = { key: 'p2.pdf', name: 'p2.pdf', folder: null, size: 0, modified: 0, ref: null };
          const ok = (await platform.saveAs(target, async () => bytes)) !== null;
          const reread = new Uint8Array(await window.__TAURI_INTERNALS__.invoke('read_file', { path }));
          const rereadBytes = reread.length; // open() se lleva el búfer al Worker
          const reopened = await engine.open(reread);
          // Solo el tipo: la spec 002 añadió identidad, color y cajas a cada anotación.
          const annotations = (await engine.annotations(reopened.id, 0)).map((a) => a.subtype);
          await engine.close(reopened.id);
          return { ok, saved: bytes.length, reread: rereadBytes, annotations };
        }, p2);
        const goodReached = reached.filter((c) => c === 'save_dialog' || c === 'write_atomic');
        assert(good.ok === true, `guardar: ${JSON.stringify(good)}`);
        assert(goodReached.join() === 'save_dialog,write_atomic', `órdenes: ${goodReached}`);
        assert(
          statSync(p2).size === good.saved && good.reread === good.saved,
          `en disco: ${JSON.stringify(good)}`,
        );
        assert(
          JSON.stringify(good.annotations) === JSON.stringify(['Highlight']),
          `al reabrir: ${JSON.stringify(good.annotations)}`,
        );
        const temps = readdirSync(work).filter((n) => n.endsWith('.tmp'));
        assert(temps.length === 0, `temporales: ${temps}`);
        return { bad, bad_reached: badReached, good, good_reached: goodReached };
      } finally {
        page.off('request', onRequest);
        await page.unroute(/ipc\.localhost\/save_dialog/);
      }
    });

    await check('caida-worker', 'CA21', async () => {
      const tab = (name) => page.getByRole('tab', { name, exact: true });
      // p1: página 3 a 150 %; p2: girada a la derecha; p3: la activa, en curso al caer.
      await tab('p1.pdf').click();
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 15_000 });
      await zoomTo150(page);
      await scrollToPage(page, 3, 25);
      await tab('p2.pdf').click();
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 15_000 });
      await page.locator('.viewer').focus();
      await page.keyboard.press('r');
      await page.locator('.viewer[data-rotation="90"]').waitFor({ timeout: 5000 });
      await tab('p3.pdf').click();
      await page.locator('[data-page="1"][data-state="painted"]').waitFor({ timeout: 15_000 });
      const busy = await page.evaluate(() => window.__harness.tabs().find((t) => t.name === 'p3.pdf').docId);
      await page.evaluate((id) => window.__harness.killWorker(id, 300), busy);
      await page.locator('[role="alert"]', { hasText: 'p3.pdf' }).waitFor({ timeout: 15_000 });
      const after = await until(
        async () => {
          const list = await page.evaluate(() => window.__harness.tabs());
          return list.map((t) => t.status).join() === 'open,open,failed' && list;
        },
        15_000,
        'p1 y p2 no se reabrieron',
      );
      assert(
        after[0].page === 2 && after[0].zoom?.mode === 'percent' && after[0].zoom.percent === 150,
        `p1: ${JSON.stringify(after[0])}`,
      );
      assert(after[1].rotation === 90, `p2: ${JSON.stringify(after[1])}`);
      await tab('p1.pdf').click();
      await page.locator('[data-page="3"][data-state="painted"]').waitFor({ timeout: 15_000 });
      assert(ZOOM_150.test(await zoomText(page)), `zum de p1: ${await zoomText(page)}`);
      await tab('p2.pdf').click();
      await page.locator('.viewer[data-rotation="90"] [data-page="1"][data-state="painted"]').waitFor({
        timeout: 15_000,
      });
      return { tabs: after };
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

if (process.platform !== 'win32') throw new Error('desktop-checks solo funciona en Windows (WebView2)');
const t0 = Date.now();
let measureCode = null;
if (args.includes('--write')) {
  measureCode = await new Promise((r) =>
    spawn(process.execPath, [join(ROOT, 'tools', 'measure-desktop.mjs'), '--phase', 'write'], {
      stdio: 'inherit',
    }).on('exit', r),
  );
}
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
const leftover = appProcesses().map((p) => p.ProcessId);
const summary = {
  date: new Date().toISOString(),
  seconds: Math.round((Date.now() - t0) / 1000),
  measure_exit_code: measureCode,
  checks: results,
  leftover_processes: leftover,
  webview2_of_app: processTree().filter(
    (p) => /msedgewebview2/i.test(p.Name) && /pdefinitive/i.test(p.CommandLine ?? ''),
  ).length,
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(summary, null, 2));
for (const r of results) {
  console.log(
    `${r.ok ? 'OK   ' : 'FALLO'} ${r.name.padEnd(22)} ${(r.criteria ?? '').padEnd(5)} ${r.s ?? 0} s${r.ok ? '' : `  ${r.error}`}`,
  );
}
console.log(`Procesos de la app que quedan: ${leftover.length}. Detalle: ${output}`);
const failed =
  results.some((r) => !r.ok) || leftover.length > 0 || (measureCode !== null && measureCode !== 0);
if (failed) {
  console.error('FALLO en las comprobaciones de escritorio' + (measureCode ? ' (o en la medida)' : ''));
  process.exitCode = 1;
}
