import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  test as base,
  errors,
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type FileChooser,
  type Locator,
  type Page,
} from '@playwright/test';
import type { Engine, SaveChange } from '../../src/engine/engine';
import type { Platform } from '../../src/platform/platform';
import type { Action } from '../../src/ui/shortcuts';
import { linkRect } from '../../tools/generate-fixtures.mjs';

export const ROOT = join(import.meta.dirname, '..', '..');
export const FIXTURES = join(ROOT, 'fixtures');
export const OUT_DIR = join(ROOT, '.arnes');
export const THOUSAND_PAGES = join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf');
export const HAS_CORPUS = existsSync(THOUSAND_PAGES);
export const MEASURE_FIRST_PAGE = 'pdefinitive:open→first-page';
export const MARK_ENGINE_READY = 'pdefinitive:engine-ready';

/**
 * CA5, en todos los tests: toda petición del navegador (páginas y Workers) es del propio origen.
 * Se escucha en el contexto para no perder las del Worker del motor.
 */
export const test = base.extend<{ requests: string[]; tmp: string; openPicker: void }>({
  // Carpeta temporal propia del test, con copias de los fixtures; se borra al terminar.
  // eslint-disable-next-line no-empty-pattern -- Playwright exige el patrón de objeto en una fixture
  tmp: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'pdefinitive-e2e-'));
    await use(dir);
    rmSync(dir, { recursive: true, force: true });
  },
  openPicker: [
    async ({ context }, use) => {
      await hideOpenPicker(context);
      await use();
    },
    { auto: true },
  ],
  requests: [
    async ({ context, page, baseURL }, use) => {
      const urls: string[] = [];
      context.on('request', (request) => {
        // Una ventana que abre un enlace externo aceptado (CA7) es otra página, sin acceso a la app:
        // sus peticiones no son de la app. Su primera navegación llega antes de que exista su marco
        // (`frame()` lanza): una navegación sin marco es de una ventana nueva, no de la app. Las del
        // Worker del motor no tienen marco y no son navegaciones: cuentan.
        let from: Page | null;
        try {
          from = request.frame().page();
        } catch {
          if (request.isNavigationRequest()) return;
          from = null;
        }
        if (from && from !== page) return;
        urls.push(request.url());
      });
      await use(urls);
      const origin = new URL(baseURL!).origin;
      const foreign = urls.filter((u) => !/^(blob|data):/.test(u) && new URL(u).origin !== origin);
      expect(foreign, 'peticiones fuera del propio origen').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/**
 * Playwright no contesta el selector de abrir de File System Access (no le llega como `filechooser`):
 * sin él, Chromium abre con el <input>, como Firefox. Guardar en el sitio se prueba con un handle del
 * OPFS (`useOpfs`, spec 002). Va en el contexto de cada test (fixture `openPicker`) y en los que crea
 * un test por su cuenta (`newAppContext`).
 */
export async function hideOpenPicker(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(window, 'showOpenFilePicker', { value: undefined, configurable: true });
  });
}

/** Contexto propio de un test (otro idioma, otro navegador), con la sustitución del selector de abrir
 *  del contexto común. */
export async function newAppContext(
  browser: Browser,
  options: BrowserContextOptions = {},
): Promise<BrowserContext> {
  const context = await browser.newContext(options);
  await hideOpenPicker(context);
  return context;
}

/** Plazo del selector de ficheros: llega en menos de un segundo, o no llega nunca (sin la sustitución
 *  del selector de abrir, Chromium abre el de File System Access y el test esperaba hasta su plazo). */
export const CHOOSER_TIMEOUT_MS = 20_000;

/** Lanza `trigger` y devuelve el selector de ficheros que abre; si no llega, falla con un mensaje
 *  claro a los CHOOSER_TIMEOUT_MS. */
export async function chooseFile(page: Page, trigger: () => Promise<unknown>): Promise<FileChooser> {
  const chooser = page.waitForEvent('filechooser', { timeout: CHOOSER_TIMEOUT_MS }).catch((error) => {
    if (!(error instanceof errors.TimeoutError)) throw error;
    throw new Error(
      'el selector de ficheros no respondió: ¿falta la sustitución del arnés? ' +
        `(${CHOOSER_TIMEOUT_MS / 1000} s; hideOpenPicker o newAppContext, tests/e2e/base.ts)`,
      { cause: error },
    );
  });
  const [opened] = await Promise.all([chooser, trigger()]);
  return opened;
}

/**
 * Etiqueta de los tests que miden un tiempo de reloj: un plazo o el hueco más largo entre fotogramas.
 * La suite (tools/suite.mjs) y la CI los corren en una pasada aparte, con un solo worker. Con otros
 * navegadores renderizando a la vez, compiten por la CPU y lo medido es la carga de la máquina, no la
 * app: CA4 a 400 % con devicePixelRatio 1,5 tardaba 85–102 ms solo y 312 ms en la suite, junto al
 * recorrido del corpus (2026-12-14).
 */
export const TIMING = { tag: '@tiempo' };

/** Acciones de la tabla de atajos que llegan con la spec 002 (H2): las recorre anotar.spec.ts (CA19);
 *  el recorrido de H1 (h1.spec.ts, CA14 de la 001), las demás. */
export const H2_ACTIONS: readonly Action[] = [
  'save',
  'saveAs',
  'undo',
  'redo',
  'highlight',
  'underline',
  'strikeOut',
  'note',
  'colorYellow',
  'colorGreen',
  'colorBlue',
  'colorPink',
  'colorRed',
  'deleteAnnotation',
  'addNote',
];

/** Abre un PDF por el diálogo: con Ctrl+O (por defecto), con el botón de la pantalla vacía o desde
 *  el menú. */
export async function openPdf(
  page: Page,
  path: string,
  via: 'shortcut' | 'button' | 'menu' = 'shortcut',
): Promise<void> {
  const trigger = async () => {
    if (via === 'button') await page.getByRole('button', { name: 'Abrir…', exact: true }).click();
    else if (via === 'menu') {
      await page.getByRole('button', { name: 'Menú' }).click();
      await page.getByRole('menuitem', { name: /^Abrir…/ }).click();
    } else await page.keyboard.press('Control+O');
  };
  const chooser = await chooseFile(page, trigger);
  await chooser.setFiles(path);
}

/** Abre un PDF sin contraseña y espera a que su pestaña sea la activa y su primera página esté
 *  pintada (no la del documento que estaba antes). */
export async function openPainted(
  page: Page,
  path: string,
  via: 'shortcut' | 'button' | 'menu' = 'shortcut',
): Promise<void> {
  await openPdf(page, path, via);
  await expect(page.getByRole('tab', { selected: true })).toHaveText(basename(path));
  await expect(viewer(page)).toHaveAttribute('aria-label', `Documento ${basename(path)}`);
  await waitPainted(page, 1);
}

/** Suelta un fichero sobre la ventana, como al arrastrarlo desde el sistema (`DataTransfer`). */
export async function dropFile(
  page: Page,
  path: string,
  { name = basename(path), type = 'application/pdf', lastModified = 1_767_225_600_000 } = {},
): Promise<void> {
  const bytes = Array.from(readFileSync(path));
  const dataTransfer = await page.evaluateHandle(
    ({ bytes, name, type, lastModified }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], name, { type, lastModified }));
      return dt;
    },
    { bytes, name, type, lastModified },
  );
  for (const event of ['dragenter', 'dragover', 'drop']) {
    await page.dispatchEvent('body', event, { dataTransfer });
  }
  await dataTransfer.dispose();
}

/** Nombres de las pestañas, en orden, y la activa. */
export async function tabState(page: Page): Promise<{ names: string[]; active: string | null }> {
  const tabs = page.getByRole('tab');
  const names = await tabs.allInnerTexts();
  // Sin plazo propio, `innerText()` esperaría a que hubiera una activa: se cuenta antes.
  const selected = page.getByRole('tab', { selected: true });
  const active = (await selected.count()) > 0 ? (await selected.innerText()).trim() : null;
  return { names: names.map((n) => n.trim()), active };
}

/** El área de lectura (la región desplazable del documento activo). */
export function viewer(page: Page) {
  return page.locator('.viewer');
}

/** Desplaza el documento activo hasta dejar arriba la página `number` (desde 1), más `extra` px. */
export async function scrollToPage(page: Page, number: number, extra = 0): Promise<number> {
  return page.evaluate(
    async ({ number, extra }) => {
      // El visor se busca en cada vuelta: al cambiar de documento, el anterior sale del DOM.
      const v = () => document.querySelector<HTMLElement>('.viewer')!;
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const find = () => document.querySelector<HTMLElement>(`[data-page="${number}"]`);
      // Las páginas se montan al acercarse a la vista: se avanza hasta que exista.
      for (let i = 0; !find(); i++) {
        if (i > 200) throw new Error(`la página ${number} no llega a montarse`);
        const first = Number(document.querySelector('[data-page]')?.getAttribute('data-page') ?? 1);
        v().scrollTop += (first < number ? 0.9 : -0.9) * v().clientHeight;
        await frame();
        await frame();
      }
      v().scrollTop = find()!.offsetTop + extra;
      await frame();
      return v().scrollTop;
    },
    { number, extra },
  );
}

/** Página (desde 0) guardada en IndexedDB para un reciente, leída sin pasar por la app. Sirve para
 *  esperar a que la escritura, que es asíncrona, haya terminado antes de recargar. */
export function storedPage(page: Page, name: string): Promise<number | null> {
  return page.evaluate(
    (name) =>
      new Promise<number | null>((resolve) => {
        const request = indexedDB.open('pdefinitive');
        // Si la base aún no existe, no se crea aquí: la app la crea con su almacén.
        request.onupgradeneeded = () => request.transaction?.abort();
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('data')) return resolve(null);
          const get = db.transaction('data').objectStore('data').get('recent');
          get.onsuccess = () => {
            const entries = (get.result?.entries ?? []) as {
              name: string;
              position: { page: number } | null;
            }[];
            resolve(entries.find((e) => e.name === name)?.position?.page ?? null);
          };
          get.onerror = () => resolve(null);
        };
        request.onerror = () => resolve(null);
      }),
    name,
  );
}

/** Copia de un fixture en una carpeta temporal (los tests nunca tocan fixtures/). */
export function fixtureCopy(dir: string, fixture: string, name = fixture): string {
  const target = join(dir, name);
  copyFileSync(join(FIXTURES, fixture), target);
  return target;
}

export interface HarnessWindow {
  __harness: {
    engine: Engine;
    docId: () => number | null;
    tabs: () => {
      docId: number;
      name: string;
      key: string;
      status: 'open' | 'reopening' | 'failed';
      page: number;
      zoom: unknown;
      rotation: number;
    }[];
    savedPosition: () => Promise<{ page: number; offset: number; zoom: unknown } | null>;
    search: () => { query: string; count: number; current: number; done: boolean } | null;
    annotations: () => {
      selected: {
        page: number;
        key: string;
        subtype: string;
        color: { r: number; g: number; b: number } | null;
      } | null;
      entries: {
        key: string;
        subtype: string;
        page: number;
        color: { r: number; g: number; b: number } | null;
        text: string;
        contents: string;
      }[];
      listDone: boolean;
    } | null;
    /** Después de los cambios ya pedidos a la pestaña. */
    history: () => Promise<{ undo: number; redo: number } | null>;
    /** Espera a que terminen los cambios ya pedidos a la pestaña. */
    settled: () => Promise<void>;
    /** Las anotaciones de una página (desde 0) como las usa el clic para seleccionarlas. */
    pageAnnotations: (index: number) => string[];
    /** Montajes del visor, de las páginas y de su capa de texto, y repintados ('paint', «rN»). */
    mounts: () => {
      at: number;
      what: string;
      mounted: boolean;
      doc: number | null;
      page?: number;
      detail?: string;
    }[];
    /** Cada montaje de una capa de texto, con su motivo ('primera' si es el primero de su página). */
    textLayers: () => { at: number; doc: number; page: number; reason: string }[];
    /** La revisión de una página (desde 0) de la pestaña activa. */
    pageRevision: (index: number) => number;
    dirty: () => boolean;
    /** Los cambios netos de la pestaña activa, como los aplica el motor al guardar (D-02). */
    changes: () => Promise<SaveChange[]>;
    killWorker: (docId: number, afterMs?: number) => Promise<void>;
    platform: Platform;
    // Guardar (spec 002, tramo 3; D-03). Los del OPFS, solo en Chromium.
    /** La pestaña activa pasa a un fichero del OPFS con ese nombre y con sus bytes guardados. */
    useOpfs: (name: string) => Promise<void>;
    /** El siguiente Guardar como escribe en un fichero del OPFS con ese nombre. */
    saveAsTarget: (name: string) => Promise<void>;
    opfsBytes: (name: string) => Promise<number[] | null>;
    /** Cambia un fichero del OPFS como otra app. */
    writeOpfs: (name: string, bytes: number[]) => Promise<void>;
    failNextWrite: (kind: 'permission' | 'quota') => void;
    /** El siguiente guardado quita el cifrado antes de comprobar (CA14). */
    breakEncryption: () => void;
  };
}

/** El campo de búsqueda de la barra y su contador «n de m». */
export function searchBox(page: Page) {
  return page.getByRole('searchbox', { name: 'Buscar en el documento' });
}

export function searchCount(page: Page) {
  return page.getByRole('search').getByRole('status');
}

export function pdfPage(page: Page, number: number) {
  return page.locator(`[data-page="${number}"]`);
}

/** Pulsa en el centro del enlace `k` de la página 1 de enlaces.pdf (A4, sin girar). */
export async function clickLink(page: Page, k: number): Promise<void> {
  const A4_HEIGHT = 841.89;
  const box = (await pdfPage(page, 1).boundingBox())!;
  const scale = box.height / A4_HEIGHT; // px CSS por punto
  const [left, bottom, right, top] = linkRect(k);
  await page.mouse.click(
    box.x + ((left + right) / 2) * scale,
    box.y + (A4_HEIGHT - (top + bottom) / 2) * scale,
  );
}

/** El botón de zum de la barra («Zum: 150 %»). */
export function zoomButton(page: Page) {
  return page.getByRole('button', { name: /^Zum/ });
}

/** Elige un zum de la lista («Ajustar al ancho», «Ajustar a la página», «300 %») o lo escribe. */
export async function setZoom(page: Page, choice: string | { typed: string }): Promise<void> {
  await zoomButton(page).click();
  const list = page.getByRole('dialog', { name: 'Zum' });
  if (typeof choice === 'string') await list.getByRole('button', { name: choice, exact: true }).click();
  else {
    await list.getByRole('textbox', { name: 'Porcentaje' }).fill(choice.typed);
    await list.getByRole('textbox', { name: 'Porcentaje' }).press('Enter');
  }
  await expect(list).toBeHidden();
}

/** Lo que muestra la vista: la página en el centro y en qué fracción de su alto y su ancho, el
 *  desplazamiento y el tamaño CSS de la caja de cada página montada. */
export function viewState(page: Page) {
  return page.evaluate(() => {
    const v = document.querySelector<HTMLElement>('.viewer')!;
    const r = v.getBoundingClientRect();
    const cx = r.left + v.clientWidth / 2;
    const cy = r.top + v.clientHeight / 2;
    const boxes = Array.from(document.querySelectorAll<HTMLElement>('[data-page]')).map((el) => {
      const b = el.getBoundingClientRect();
      return { number: Number(el.dataset.page), left: b.left, top: b.top, width: b.width, height: b.height };
    });
    const center =
      boxes.find((b) => cy >= b.top && cy < b.top + b.height) ??
      boxes.reduce((best, b) => (Math.abs(b.top - cy) < Math.abs(best.top - cy) ? b : best));
    return {
      scrollTop: v.scrollTop,
      scrollLeft: v.scrollLeft,
      clientWidth: v.clientWidth,
      clientHeight: v.clientHeight,
      rotation: Number(v.dataset.rotation ?? 0),
      center: {
        number: center.number,
        fy: (cy - center.top) / center.height,
        fx: (cx - center.left) / center.width,
        height: center.height,
        width: center.width,
      },
      boxes,
    };
  });
}

export async function waitPainted(page: Page, number: number): Promise<void> {
  await expect(pdfPage(page, number)).toHaveAttribute('data-state', 'painted');
}

export async function waitEngine(page: Page): Promise<number> {
  await page.waitForFunction((m) => performance.getEntriesByName(m).length > 0, MARK_ENGINE_READY);
  return page.evaluate((m) => performance.getEntriesByName(m)[0].startTime, MARK_ENGINE_READY);
}

export async function firstPageMs(page: Page): Promise<number> {
  await page.waitForFunction((m) => performance.getEntriesByName(m).length > 0, MEASURE_FIRST_PAGE);
  return page.evaluate((m) => performance.getEntriesByName(m)[0].duration, MEASURE_FIRST_PAGE);
}

/** Añade una cifra para el reporte a `.arnes/h0-figures.jsonl` (una línea por medida). */
export function recordFigure(browser: string, key: string, value: unknown): void {
  mkdirSync(OUT_DIR, { recursive: true });
  const line = { date: new Date().toISOString(), browser, key, value };
  appendFileSync(join(OUT_DIR, 'h0-figures.jsonl'), JSON.stringify(line) + '\n');
}

/** Guarda lo que llega al portapapeles: el texto del evento `copy` (después del de la app) y lo que
 *  se pasa a `writeText`. */
export async function watchClipboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __copied: string | null; __written: string | null };
    w.__copied = null;
    w.__written = null;
    window.addEventListener('copy', (e) => (w.__copied = e.clipboardData?.getData('text/plain') ?? null));
    const clipboard = navigator.clipboard;
    if (!clipboard) return;
    const original = clipboard.writeText.bind(clipboard);
    clipboard.writeText = (text: string) => {
      w.__written = text;
      return original(text).catch(() => {}); // sin permiso (Firefox, WebKit): basta con saber qué se pidió
    };
  });
}

export const copied = (page: Page) =>
  page.evaluate(() => (window as unknown as { __copied: string | null }).__copied);
export const written = (page: Page) =>
  page.evaluate(() => (window as unknown as { __written: string | null }).__written);

/** Un trozo de la capa de texto de la página `number` que contiene `text`. */
export function textRun(page: Page, number: number, text: string): Locator {
  return page.locator(`[data-text-layer="${number}"] > span`).filter({ hasText: text });
}

/** Arrastra el ratón desde el principio de `from` hasta el final de `to`. */
export async function dragAcross(page: Page, from: Locator, to: Locator): Promise<void> {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + 1, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x + b.width) / 2, (a.y + b.y + b.height) / 2, { steps: 5 });
  await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
}
