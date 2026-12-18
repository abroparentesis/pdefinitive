/**
 * Ayudas de los tests de anotar (spec 002): la paleta, las pastillas, los píxeles de la pantalla y lo
 * guardado leído con pdf.js. Las usan anotar.spec.ts, notas.spec.ts y guardar.spec.ts.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { KNOWN_LINE, TEXT_LINES } from '../../tools/generate-fixtures.mjs';
import {
  FIXTURES,
  OUT_DIR,
  ROOT,
  dragAcross,
  expect,
  pdfPage,
  textRun,
  viewer,
  type HarnessWindow,
} from './base';

export const TEXTO = join(FIXTURES, 'texto.pdf');
export const ANOTADO = join(FIXTURES, 'anotado.pdf');
export const A4 = { width: 595.28, height: 841.89 };
export const PDFJS_FONTS = join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';

/** La paleta P2 (spec 002), en bytes y en el orden de las teclas 1 a 5: el oráculo, aparte de la app. */
export const PALETTE = {
  Amarillo: [255, 212, 0],
  Verde: [142, 222, 107],
  Azul: [92, 172, 255],
  Rosa: [255, 143, 202],
  Rojo: [229, 72, 77],
} as const;
export type ColorName = keyof typeof PALETTE;
export const COLOR_NAMES = Object.keys(PALETTE) as ColorName[];

export const LINE = (k: number) => TEXT_LINES[0][k][1];
export type Box = { x: number; y: number; width: number; height: number };

export const markBar = (page: Page) => page.getByRole('toolbar', { name: 'Marcar el texto seleccionado' });
export const annotationBar = (page: Page) => page.getByRole('toolbar', { name: 'Anotación seleccionada' });
export const outline = (page: Page) => page.locator('[data-selected-annotation]');
export const entries = (page: Page) => page.locator('[data-annotation-list] [data-entry]');

/** Selecciona una línea entera arrastrando el ratón sobre ella; aparece la pastilla. */
export async function dragLine(page: Page, number: number, text: string): Promise<Locator> {
  const line = textRun(page, number, text);
  await expect(line).toHaveCount(1);
  await line.scrollIntoViewIfNeeded();
  await dragAcross(page, line, line);
  await expect(markBar(page)).toBeVisible();
  return line;
}

/** Selecciona el texto de un trozo de la capa de texto sin arrastrar (vista girada o a 300 %, donde
 *  el trozo no está en horizontal o no cabe entero), con el foco en el documento. */
export async function selectRun(page: Page, line: Locator): Promise<void> {
  await viewer(page).focus();
  await line.evaluate((span) => document.getSelection()!.selectAllChildren(span));
  await expect(markBar(page)).toBeVisible();
}

/** Píxeles de una zona de la pantalla, tal como se ven. Van en base64: como lista de números, cada
 *  comprobación tardaba hasta 1,3 s, casi todo en pasarlos entre el navegador y Node (CA20). */
export async function screenPixels(page: Page, box: Box): Promise<Uint8ClampedArray> {
  const png = await page.screenshot({ clip: box, scale: 'css' });
  const data = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let text = '';
    for (let i = 0; i < pixels.length; i += 8192)
      text += String.fromCharCode(...pixels.subarray(i, i + 8192));
    return btoa(text);
  }, png.toString('base64'));
  return new Uint8ClampedArray(Buffer.from(data, 'base64'));
}

/** Cuántos píxeles de la zona tienen ese color (± `tol` en cada canal) y qué parte son del total. */
export async function colorIn(page: Page, box: Box, rgb: readonly number[], tol = 18) {
  const px = await screenPixels(page, box);
  let count = 0;
  for (let i = 0; i < px.length; i += 4)
    if (
      Math.abs(px[i] - rgb[0]) <= tol &&
      Math.abs(px[i + 1] - rgb[1]) <= tol &&
      Math.abs(px[i + 2] - rgb[2]) <= tol
    )
      count++;
  return { count, share: count / (px.length / 4) };
}

/** Qué parte de los píxeles de la zona cambió (más de 60 sumando los tres canales). */
export function changed(before: Uint8ClampedArray, after: Uint8ClampedArray): number {
  let n = 0;
  for (let i = 0; i < before.length; i += 4) {
    const d =
      Math.abs(before[i] - after[i]) +
      Math.abs(before[i + 1] - after[i + 1]) +
      Math.abs(before[i + 2] - after[i + 2]);
    if (d > 60) n++;
  }
  return n / (before.length / 4);
}

/** La caja de un elemento recortada a la zona visible del documento. */
export async function visibleBox(page: Page, el: Locator): Promise<Box> {
  const b = (await el.boundingBox())!;
  const v = (await viewer(page).boundingBox())!;
  const x = Math.max(b.x, v.x);
  const y = Math.max(b.y, v.y);
  const right = Math.min(b.x + b.width, v.x + v.width - 16);
  const bottom = Math.min(b.y + b.height, v.y + v.height - 16);
  return { x, y, width: right - x, height: bottom - y };
}

/** La caja de una línea ampliada por abajo, donde va el subrayado (por debajo de la base). */
export const withDescent = (b: Box): Box => ({ x: b.x, y: b.y, width: b.width, height: b.height * 1.5 });

export interface Saved {
  subtype: string;
  color: number[];
  quadPoints: number[];
  hasAppearance: boolean;
  title: string;
  contents: string;
}

/** Lo que se guardaría ahora, sin escribirlo: los cambios netos de la pestaña aplicados por el motor a
 *  los bytes guardados (D-02), cuando terminan los cambios ya pedidos (cerrar una nota, Ctrl+Z…). Para
 *  leer lo guardado a mitad de un test sin vaciar el historial. */
export async function savedBytes(page: Page): Promise<Uint8Array> {
  const bytes = await page.evaluate(async () => {
    const h = (window as unknown as HarnessWindow).__harness;
    return Array.from(await h.engine.saveChanges(h.docId()!, await h.changes()));
  });
  return new Uint8Array(bytes);
}

/** El indicador de cambios sin guardar de la pestaña activa (spec 002, «Aspecto»). */
export const unsaved = (page: Page) =>
  page.getByRole('tab', { selected: true }).getByTitle('Cambios sin guardar', { exact: true });

const browserOf = (page: Page) => page.context().browser()!.browserType().name();

/** Nombre de la pestaña activa. */
export const activeName = (page: Page) =>
  page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).__harness;
    return h.tabs().find((t) => t.docId === h.docId())!.name;
  });

/** Los bytes de un fichero del OPFS (Chromium). */
export async function opfsBytes(page: Page, name: string): Promise<Uint8Array | null> {
  const bytes = await page.evaluate((n) => (window as unknown as HarnessWindow).__harness.opfsBytes(n), name);
  return bytes && new Uint8Array(bytes);
}

/**
 * Guarda la pestaña activa como el usuario (Ctrl+S, o Guardar del menú) y da lo escrito (F-11): en
 * Chromium, en un fichero del OPFS con su nombre, que la pestaña toma antes como suyo (`useOpfs`); en
 * Firefox y WebKit, la copia descargada. Espera a que se quite el indicador.
 */
export async function saveByUser(page: Page, via: 'keys' | 'menu' = 'keys'): Promise<Uint8Array> {
  const name = await activeName(page);
  const save = async () => {
    if (via === 'keys') await page.keyboard.press('Control+S');
    else {
      await page.getByRole('button', { name: 'Menú' }).click();
      await page.getByRole('menuitem', { name: /^Guardar(?! como)/ }).click();
    }
  };
  if (browserOf(page) === 'chromium') {
    await page.evaluate((n) => (window as unknown as HarnessWindow).__harness.useOpfs(n), name);
    await save();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as HarnessWindow).__harness.dirty()))
      .toBe(false);
    return (await opfsBytes(page, name))!;
  }
  const [download] = await Promise.all([page.waitForEvent('download'), save()]);
  expect(download.suggestedFilename()).toBe(name);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as HarnessWindow).__harness.dirty()))
    .toBe(false);
  return new Uint8Array(readFileSync((await download.path())!));
}

/**
 * Deja lo guardado por la app para la comprobación con qpdf de la CI (`tools/qpdf-check.mjs`, trabajo
 * `qpdf` de ci.yml): `.arnes/qpdf/<navegador>/<fixture>`, con un `.json` al lado con el original, la
 * contraseña y la nota que qpdf tiene que leer.
 */
export function keepForQpdf(
  browser: string,
  fixture: string,
  bytes: Uint8Array,
  { password = '', note = '' }: { password?: string; note?: string } = {},
): void {
  const dir = join(OUT_DIR, 'qpdf', browser);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, fixture), bytes);
  writeFileSync(
    join(dir, `${fixture}.json`),
    JSON.stringify({ original: `fixtures/${fixture}`, password, note }, null, 2),
  );
}

/** Las anotaciones de la página 1 de unos bytes con sus notas, leídas por el motor en un documento nuevo
 *  (no el de la pestaña): [subtipo, `/Contents`]. */
export const engineNotes = (page: Page, bytes: Uint8Array, password?: string) =>
  page.evaluate(
    async ({ bytes, password }) => {
      const { engine } = (window as unknown as HarnessWindow).__harness;
      const doc = await engine.open(new Uint8Array(bytes), password);
      try {
        return (await engine.annotations(doc.id, 0)).map((a) => [a.subtype, a.contents]);
      } finally {
        await engine.close(doc.id);
      }
    },
    { bytes: Array.from(bytes), password: password || undefined },
  );

/** Las anotaciones visibles de cada página de unos bytes (sin `Popup` ni ocultas), leídas con pdf.js. */
export async function annotationsIn(data: Uint8Array, pages: number[] = [1]): Promise<Saved[][]> {
  const task = getDocument({ data: data.slice(), standardFontDataUrl: PDFJS_FONTS });
  try {
    const pdf = await task.promise;
    const out: Saved[][] = [];
    for (const n of pages) {
      const list = await (await pdf.getPage(n)).getAnnotations();
      out.push(
        list
          .filter((a) => a.subtype !== 'Popup' && !(a.annotationFlags & 2))
          .map((a) => ({
            subtype: a.subtype,
            color: a.color ? Array.from(a.color as Uint8ClampedArray) : [],
            quadPoints: a.quadPoints ? Array.from(a.quadPoints as Float32Array) : [],
            hasAppearance: a.hasAppearance,
            title: a.titleObj?.str ?? '',
            contents: a.contentsObj?.str ?? '',
          })),
      );
    }
    return out;
  } finally {
    await task.destroy();
  }
}

/** Las anotaciones de lo guardado: lo que se guardaría (`engine`) o lo escrito con Ctrl+S. */
export async function savedAnnotations(
  page: Page,
  pages: number[] = [1],
  source: 'engine' | 'ctrl+s' = 'engine',
): Promise<Saved[][]> {
  return annotationsIn(source === 'engine' ? await savedBytes(page) : await saveByUser(page), pages);
}

/** Caja de la línea conocida según pdf.js en el fixture: izquierda, derecha y base, en puntos. */
export async function knownLineBox() {
  const task = getDocument({ data: new Uint8Array(readFileSync(TEXTO)), standardFontDataUrl: PDFJS_FONTS });
  try {
    const { items } = await (await (await task.promise).getPage(1)).getTextContent();
    const item = items.find((i) => 'str' in i && i.str === KNOWN_LINE) as {
      transform: number[];
      width: number;
    };
    return { left: item.transform[4], right: item.transform[4] + item.width, baseline: item.transform[5] };
  } finally {
    await task.destroy();
  }
}

/** Un cuadrilátero de pdf.js como caja: izquierda, derecha, abajo y arriba. */
export function quadBox(q: number[]) {
  return {
    left: Math.min(q[0], q[4]),
    right: Math.max(q[2], q[6]),
    bottom: Math.min(q[5], q[7]),
    top: Math.max(q[1], q[3]),
  };
}

export const history = (page: Page) =>
  page.evaluate(() => (window as unknown as HarnessWindow).__harness.history());
export const harnessAnnotations = (page: Page) =>
  page.evaluate(() => (window as unknown as HarnessWindow).__harness.annotations());

/** Pulsa en un punto de la página `number` (A4 sin girar), en puntos del PDF. */
export async function clickAt(page: Page, number: number, x: number, y: number): Promise<void> {
  const box = (await pdfPage(page, number).boundingBox())!;
  const scale = box.width / A4.width;
  await page.mouse.click(box.x + x * scale, box.y + (A4.height - y) * scale);
}

/** Abre el panel en la vista Anotaciones. */
export async function openAnnotationsView(page: Page): Promise<void> {
  await page.keyboard.press('F4');
  await page.getByRole('radio', { name: 'Anotaciones' }).check();
  await expect(page.locator('[data-annotation-list]')).toBeVisible();
}

// --- Notas (tramo 2) ---

/** El editor de nota (spec 002, «Aspecto»): una tarjeta con «Nota · pág. n», el texto, la ayuda y «Listo». */
export const noteEditor = (page: Page) => page.getByRole('dialog', { name: /^Nota · pág\. \d+$/ });
export const noteField = (page: Page) => noteEditor(page).getByRole('textbox', { name: 'Texto de la nota' });

/** Una anotación de lo guardado con lo que hace falta para las notas: también los `Popup`. */
export interface SavedNote {
  id: string;
  subtype: string;
  contents: string;
  title: string;
  color: number[];
  rect: number[];
  /** `/Popup` de la anotación y, en un `Popup`, el `/Rect` de su `/Parent`. */
  popupRef: string | null;
  parentRect: number[] | null;
}

/** Las anotaciones visibles de una página de lo guardado, con sus `Popup` (pdf.js los pone al final):
 *  lo que se guardaría (`engine`), lo escrito con Ctrl+S o unos bytes dados. */
export async function savedNotes(
  page: Page,
  pageNumber = 1,
  source: 'engine' | 'ctrl+s' | Uint8Array = 'engine',
): Promise<SavedNote[]> {
  const data =
    source === 'engine' ? await savedBytes(page) : source === 'ctrl+s' ? await saveByUser(page) : source;
  const task = getDocument({ data: data.slice(), standardFontDataUrl: PDFJS_FONTS });
  try {
    const list = await (await (await task.promise).getPage(pageNumber)).getAnnotations();
    return list
      .filter((a) => !(a.annotationFlags & 2))
      .map((a) => ({
        id: a.id,
        subtype: a.subtype,
        contents: a.contentsObj?.str ?? '',
        title: a.titleObj?.str ?? '',
        color: a.color ? Array.from(a.color as Uint8ClampedArray) : [],
        rect: Array.from(a.rect as number[]),
        popupRef: a.popupRef ?? null,
        parentRect: a.parentRect ? Array.from(a.parentRect as number[]) : null,
      }));
  } finally {
    await task.destroy();
  }
}

/** Dos cajas de la pantalla no se tapan y están a `gap` px como mucho: la tarjeta, junto a su anotación. */
export function beside(a: Box, b: Box, gap = 24): boolean {
  const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  return (dx >= 0 || dy >= 0) && Math.max(dx, dy) <= gap;
}
