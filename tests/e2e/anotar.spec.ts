// Spec 002, tramo 1 (T-06 a T-10): marcas con la pastilla y con los atajos, seleccionar una anotación,
// la vista Anotaciones y deshacer. Lo que se ve se mide en la pantalla (lienzo, teselas y filtros, tal
// como se componen); lo guardado, con pdf.js sobre el `save` de H0 del documento de la vista (el
// guardado de F-11 llega en el tramo 3). En ese documento lo borrado está oculto (/F con Hidden): pdf.js
// lo lee con su marca y aquí no cuenta.
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ariaCombo, combosOf, type Action } from '../../src/ui/shortcuts';
import { annotatedCopy } from '../../tools/annotated-copy.mjs';
import { ANNOTATED, KNOWN_LINE, TEXT_LINES } from '../../tools/generate-fixtures.mjs';
import {
  FIXTURES,
  H2_ACTIONS,
  H2_PENDING,
  HAS_CORPUS,
  ROOT,
  THOUSAND_PAGES,
  dragAcross,
  expect,
  openPainted,
  pdfPage,
  recordFigure,
  scrollToPage,
  searchBox,
  setZoom,
  test,
  textRun,
  viewer,
  waitPainted,
  type HarnessWindow,
} from './base';

const TEXTO = join(FIXTURES, 'texto.pdf');
const ANOTADO = join(FIXTURES, 'anotado.pdf');
const A4 = { width: 595.28, height: 841.89 };
const PDFJS_FONTS = join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';

/** La paleta P2 (spec 002), en bytes y en el orden de las teclas 1 a 5: el oráculo, aparte de la app. */
const PALETTE = {
  Amarillo: [255, 212, 0],
  Verde: [142, 222, 107],
  Azul: [92, 172, 255],
  Rosa: [255, 143, 202],
  Rojo: [229, 72, 77],
} as const;
type ColorName = keyof typeof PALETTE;
const COLOR_NAMES = Object.keys(PALETTE) as ColorName[];

const LINE = (k: number) => TEXT_LINES[0][k][1];
type Box = { x: number; y: number; width: number; height: number };

const markBar = (page: Page) => page.getByRole('toolbar', { name: 'Marcar el texto seleccionado' });
const annotationBar = (page: Page) => page.getByRole('toolbar', { name: 'Anotación seleccionada' });
const outline = (page: Page) => page.locator('[data-selected-annotation]');
const entries = (page: Page) => page.locator('[data-annotation-list] [data-entry]');

/** Selecciona una línea entera arrastrando el ratón sobre ella; aparece la pastilla. */
async function dragLine(page: Page, number: number, text: string): Promise<Locator> {
  const line = textRun(page, number, text);
  await expect(line).toHaveCount(1);
  await line.scrollIntoViewIfNeeded();
  await dragAcross(page, line, line);
  await expect(markBar(page)).toBeVisible();
  return line;
}

/** Selecciona el texto de un trozo de la capa de texto sin arrastrar (vista girada o a 300 %, donde
 *  el trozo no está en horizontal o no cabe entero), con el foco en el documento. */
async function selectRun(page: Page, line: Locator): Promise<void> {
  await viewer(page).focus();
  await line.evaluate((span) => document.getSelection()!.selectAllChildren(span));
  await expect(markBar(page)).toBeVisible();
}

/** Píxeles de una zona de la pantalla, tal como se ven. */
async function screenPixels(page: Page, box: Box): Promise<Uint8ClampedArray> {
  const png = await page.screenshot({ clip: box, scale: 'css' });
  const data = await page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    return Array.from(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data);
  }, Array.from(png));
  return new Uint8ClampedArray(data);
}

/** Cuántos píxeles de la zona tienen ese color (± `tol` en cada canal) y qué parte son del total. */
async function colorIn(page: Page, box: Box, rgb: readonly number[], tol = 18) {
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
function changed(before: Uint8ClampedArray, after: Uint8ClampedArray): number {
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
async function visibleBox(page: Page, el: Locator): Promise<Box> {
  const b = (await el.boundingBox())!;
  const v = (await viewer(page).boundingBox())!;
  const x = Math.max(b.x, v.x);
  const y = Math.max(b.y, v.y);
  const right = Math.min(b.x + b.width, v.x + v.width - 16);
  const bottom = Math.min(b.y + b.height, v.y + v.height - 16);
  return { x, y, width: right - x, height: bottom - y };
}

/** La caja de una línea ampliada por abajo, donde va el subrayado (por debajo de la base). */
const withDescent = (b: Box): Box => ({ x: b.x, y: b.y, width: b.width, height: b.height * 1.5 });

interface Saved {
  subtype: string;
  color: number[];
  quadPoints: number[];
  hasAppearance: boolean;
  title: string;
  contents: string;
}

/** Bytes del documento de la vista, guardado con el `save` de H0. */
async function savedBytes(page: Page): Promise<Uint8Array> {
  const bytes = await page.evaluate(async () => {
    const h = (window as unknown as HarnessWindow).__harness;
    return Array.from(await h.engine.save(h.docId()!, { incremental: true }));
  });
  return new Uint8Array(bytes);
}

/** Las anotaciones visibles de cada página de lo guardado (sin `Popup` ni ocultas), leídas con pdf.js. */
async function savedAnnotations(page: Page, pages: number[] = [1]): Promise<Saved[][]> {
  const task = getDocument({ data: await savedBytes(page), standardFontDataUrl: PDFJS_FONTS });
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

/** Caja de la línea conocida según pdf.js en el fixture: izquierda, derecha y base, en puntos. */
async function knownLineBox() {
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
function quadBox(q: number[]) {
  return {
    left: Math.min(q[0], q[4]),
    right: Math.max(q[2], q[6]),
    bottom: Math.min(q[5], q[7]),
    top: Math.max(q[1], q[3]),
  };
}

const history = (page: Page) => page.evaluate(() => (window as unknown as HarnessWindow).__harness.history());
const harnessAnnotations = (page: Page) =>
  page.evaluate(() => (window as unknown as HarnessWindow).__harness.annotations());

/** Pulsa en un punto de la página `number` (A4 sin girar), en puntos del PDF. */
async function clickAt(page: Page, number: number, x: number, y: number): Promise<void> {
  const box = (await pdfPage(page, number).boundingBox())!;
  const scale = box.width / A4.width;
  await page.mouse.click(box.x + x * scale, box.y + (A4.height - y) * scale);
}

/** Abre el panel en la vista Anotaciones. */
async function openAnnotationsView(page: Page): Promise<void> {
  await page.keyboard.press('F4');
  await page.getByRole('radio', { name: 'Anotaciones' }).check();
  await expect(page.locator('[data-annotation-list]')).toBeVisible();
}

test('CA1: Resaltar, Subrayar and Tachar on the known line, by the pill and by H, U and X: seen at once, saved with its type, quads on the text (±1 pt), the chosen color, /AP and no /T', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  // La pastilla: Resaltar, Subrayar y Tachar | cinco colores, con el amarillo elegido al empezar | Copiar.
  const line = await dragLine(page, 1, KNOWN_LINE);
  const bar = markBar(page);
  for (const name of ['Resaltar', 'Subrayar', 'Tachar', 'Copiar'])
    await expect(bar.getByRole('button', { name })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Resaltar' })).toHaveAttribute('title', 'Resaltar (H)');
  for (const name of COLOR_NAMES)
    await expect(bar.getByRole('button', { name, exact: true })).toHaveAttribute(
      'aria-pressed',
      String(name === 'Amarillo'),
    );
  const lineBox = (await line.boundingBox())!;
  expect((await colorIn(page, lineBox, PALETTE.Amarillo)).share).toBeLessThan(0.02);

  // Resaltar con la pastilla: la selección se recoge y el color se ve al momento.
  await bar.getByRole('button', { name: 'Resaltar' }).click();
  await expect(bar).toBeHidden();
  await expect.poll(async () => (await colorIn(page, lineBox, PALETTE.Amarillo)).share).toBeGreaterThan(0.3);

  // Subrayar y tachar con los atajos, en azul y en rojo (elegidos con 3 y 5 sobre la selección).
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('3');
  await expect(bar.getByRole('button', { name: 'Azul' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('u');
  await expect(bar).toBeHidden();
  await expect
    .poll(async () => (await colorIn(page, withDescent(lineBox), PALETTE.Azul, 30)).count)
    .toBeGreaterThan(lineBox.width * 0.5);
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('5');
  await page.keyboard.press('x');
  await expect
    .poll(async () => (await colorIn(page, lineBox, PALETTE.Rojo, 30)).count)
    .toBeGreaterThan(lineBox.width * 0.5);

  // Lo guardado, con pdf.js.
  const [saved] = await savedAnnotations(page);
  expect(saved.map((a) => a.subtype)).toEqual(['Highlight', 'Underline', 'StrikeOut']);
  const box = await knownLineBox();
  const colors = [PALETTE.Amarillo, PALETTE.Azul, PALETTE.Rojo];
  saved.forEach((a, k) => {
    expect(a.quadPoints, a.subtype).toHaveLength(8);
    const q = quadBox(a.quadPoints);
    expect(Math.abs(q.left - box.left), `${a.subtype} izquierda`).toBeLessThanOrEqual(1);
    expect(Math.abs(q.right - box.right), `${a.subtype} derecha`).toBeLessThanOrEqual(1);
    expect(q.bottom).toBeGreaterThanOrEqual(box.baseline - 4);
    expect(q.top).toBeLessThanOrEqual(box.baseline + 14);
    expect(a.color, a.subtype).toEqual([...colors[k]]);
    expect(a.hasAppearance).toBe(true);
    expect(a.title, 'sin /T (F-10)').toBe('');
  });
  expect(await history(page)).toEqual({ undo: 3, redo: 0 });
});

test('CA2: a selection across two pages makes one mark on each; rotated 90° the highlight falls on the text', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);

  // Dos páginas: el final de la 1 y el principio de la 2, a la vista a la vez.
  await page.evaluate(() => {
    const v = document.querySelector<HTMLElement>('.viewer')!;
    const p1 = document.querySelector<HTMLElement>('[data-page="1"]')!;
    v.scrollTop = p1.offsetTop + p1.offsetHeight - v.clientHeight / 2;
  });
  const last = TEXT_LINES[0].at(-1)![1];
  const first = TEXT_LINES[1][0][1];
  const from = textRun(page, 1, last);
  const to = textRun(page, 2, first);
  await expect(from).toBeInViewport();
  await expect(to).toBeInViewport();
  await dragAcross(page, from, to);
  await markBar(page).getByRole('button', { name: 'Resaltar' }).click();
  await expect
    .poll(async () => (await colorIn(page, (await to.boundingBox())!, PALETTE.Amarillo)).share)
    .toBeGreaterThan(0.3);
  const [one, two] = await savedAnnotations(page, [1, 2]);
  expect(one.map((a) => a.subtype)).toEqual(['Highlight']);
  expect(two.map((a) => a.subtype)).toEqual(['Highlight']);
  // Cada una, sobre su línea.
  expect(Math.abs(quadBox(one[0].quadPoints).bottom - TEXT_LINES[0].at(-1)![0])).toBeLessThan(5);
  expect(Math.abs(quadBox(two[0].quadPoints).bottom - TEXT_LINES[1][0][0])).toBeLessThan(5);
  // Un solo paso: un Ctrl+Z las deshace las dos.
  expect(await history(page)).toEqual({ undo: 1, redo: 0 });

  // Girada 90°: el resaltado cae sobre la línea seleccionada, que ahora va de arriba abajo.
  await scrollToPage(page, 1);
  await viewer(page).focus();
  await page.keyboard.press('r');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '90');
  const turned = textRun(page, 1, LINE(2));
  await turned.scrollIntoViewIfNeeded();
  await waitPainted(page, 1);
  const turnedBox = (await turned.boundingBox())!;
  expect(turnedBox.height).toBeGreaterThan(turnedBox.width * 4);
  await selectRun(page, turned);
  await page.keyboard.press('h');
  await expect
    .poll(async () => (await colorIn(page, turnedBox, PALETTE.Amarillo)).share)
    .toBeGreaterThan(0.3);
  const [page1] = await savedAnnotations(page, [1]);
  expect(page1.map((a) => a.subtype)).toEqual(['Highlight', 'Highlight']);
});

test.describe('with tiles (device scale 2, as in tiles.spec)', () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1000, height: 700 } });

  test('CA2: at 300 % (with tiles) and with inverted pages the highlight shows in the visible area', async ({
    page,
  }) => {
    await page.goto('/?harness');
    await openPainted(page, TEXTO);
    // A 300 %, con teselas: el resaltado se ve en la parte visible de la línea.
    await setZoom(page, '300 %');
    const wide = textRun(page, 1, LINE(3));
    await wide.scrollIntoViewIfNeeded();
    await waitPainted(page, 1);
    await expect(pdfPage(page, 1).locator('canvas.tile[data-state="painted"]').first()).toBeAttached();
    const wideBox = await visibleBox(page, wide);
    const beforeWide = await screenPixels(page, wideBox);
    await selectRun(page, wide);
    await page.keyboard.press('h');
    await expect
      .poll(async () => changed(beforeWide, await screenPixels(page, wideBox)))
      .toBeGreaterThan(0.3);
    expect((await colorIn(page, wideBox, PALETTE.Amarillo)).share).toBeGreaterThan(0.3);

    // Con las páginas invertidas: el resaltado también se ve (con los colores invertidos).
    await setZoom(page, 'Ajustar al ancho');
    await viewer(page).focus();
    await page.keyboard.press('i');
    await expect(pdfPage(page, 1)).toHaveAttribute('data-inverted', '');
    const dark = textRun(page, 1, LINE(4));
    await dark.scrollIntoViewIfNeeded();
    await waitPainted(page, 1);
    const darkBox = await visibleBox(page, dark);
    const beforeDark = await screenPixels(page, darkBox);
    await selectRun(page, dark);
    await page.keyboard.press('h');
    await expect
      .poll(async () => changed(beforeDark, await screenPixels(page, darkBox)))
      .toBeGreaterThan(0.3);
    await page.keyboard.press('i');

    const [page1] = await savedAnnotations(page, [1]);
    expect(page1.map((a) => a.subtype)).toEqual(['Highlight', 'Highlight']);
  });
});

test('CA3: each fixed color gives its exact /C; the chosen one is used for the next mark, whatever it is, and survives a reload', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  // Las teclas 1 a 5, con texto seleccionado, eligen el color; H resalta con él.
  for (let k = 0; k < 5; k++) {
    await dragLine(page, 1, LINE(k + 1));
    await page.keyboard.press(String(k + 1));
    await expect(markBar(page).getByRole('button', { name: COLOR_NAMES[k] })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.keyboard.press('h');
    await expect(markBar(page)).toBeHidden();
  }
  // Con la pastilla: el verde, y luego Tachar lo usa.
  await dragLine(page, 1, LINE(6));
  await markBar(page).getByRole('button', { name: 'Verde' }).click();
  await expect(markBar(page).getByRole('button', { name: 'Verde' })).toHaveAttribute('aria-pressed', 'true');
  await expect(markBar(page)).toBeVisible(); // elegir un color no quita la selección
  await markBar(page).getByRole('button', { name: 'Tachar' }).click();

  const [saved] = await savedAnnotations(page);
  expect(saved.map((a) => a.subtype)).toEqual([...Array(5).fill('Highlight'), 'StrikeOut']);
  expect(saved.map((a) => a.color)).toEqual([...COLOR_NAMES.map((n) => [...PALETTE[n]]), [...PALETTE.Verde]]);

  // Sigue elegido tras recargar.
  await page.waitForFunction(async () => {
    const h = (
      window as unknown as { __harness: { platform: { readSettings(): Promise<{ markColor: string }> } } }
    ).__harness;
    return (await h.platform.readSettings()).markColor === 'green';
  });
  await page.reload();
  await openPainted(page, TEXTO);
  await dragLine(page, 1, KNOWN_LINE);
  await expect(markBar(page).getByRole('button', { name: 'Verde' })).toHaveAttribute('aria-pressed', 'true');
  await expect(markBar(page).getByRole('button', { name: 'Amarillo' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('T-07: a click selects an annotation (accent outline and its pill); 1 to 5 change its color on the page and in what is saved; Esc and a click outside deselect; Supr deletes it', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  const line = await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  const lineBox = (await line.boundingBox())!;
  await expect.poll(async () => (await colorIn(page, lineBox, PALETTE.Amarillo)).share).toBeGreaterThan(0.3);

  // Clic: contorno de acento (un solo elemento) y la pastilla colores | Borrar.
  await line.click();
  await expect(outline(page)).toHaveCount(1);
  const bar = annotationBar(page);
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Amarillo' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('button', { name: 'Borrar' })).toBeVisible();
  const o = (await outline(page).boundingBox())!;
  expect(o.x).toBeLessThanOrEqual(lineBox.x + 2);
  expect(o.x + o.width).toBeGreaterThanOrEqual(lineBox.x + lineBox.width - 2);
  // La pastilla, encima de la anotación.
  expect((await bar.boundingBox())!.y + (await bar.boundingBox())!.height).toBeLessThanOrEqual(o.y + 1);

  // 3: azul, en la página y en lo guardado (sigue seleccionada).
  await page.keyboard.press('3');
  await expect.poll(async () => (await colorIn(page, lineBox, PALETTE.Azul)).share).toBeGreaterThan(0.3);
  await expect(bar.getByRole('button', { name: 'Azul' })).toHaveAttribute('aria-pressed', 'true');
  expect((await savedAnnotations(page))[0].map((a) => a.color)).toEqual([[...PALETTE.Azul]]);
  // Con la pastilla: rosa.
  await bar.getByRole('button', { name: 'Rosa' }).click();
  await expect.poll(async () => (await colorIn(page, lineBox, PALETTE.Rosa)).share).toBeGreaterThan(0.3);
  // El color de la siguiente marca no cambia al cambiar el de una anotación.
  expect(await history(page)).toEqual({ undo: 3, redo: 0 });

  // Esc deselecciona; un clic fuera (en el margen de la página), también.
  await page.keyboard.press('Escape');
  await expect(outline(page)).toHaveCount(0);
  await expect(bar).toBeHidden();
  await line.click();
  await expect(outline(page)).toHaveCount(1);
  const page1 = (await pdfPage(page, 1).boundingBox())!;
  await page.mouse.click(page1.x + page1.width * 0.94, lineBox.y + lineBox.height / 2);
  await expect(outline(page)).toHaveCount(0);

  // Supr la borra: deja de verse y de estar en lo guardado.
  await line.click();
  await expect(outline(page)).toHaveCount(1);
  await page.keyboard.press('Delete');
  await expect(outline(page)).toHaveCount(0);
  await expect.poll(async () => (await colorIn(page, lineBox, PALETTE.Rosa)).share).toBeLessThan(0.02);
  expect((await savedAnnotations(page))[0]).toEqual([]);
});

test('CA6 and T-07: in the other reader’s file, its marks are selected and edited, the free text and the link are not selected (the link still works), and only what changed changes', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, ANOTADO);
  const [, highlightLine, underlineLine, strikeLine] = ANNOTATED.lines[0].map(([, text]) => text);

  // El cuadro de texto libre no se selecciona.
  const [fl, fb, fr, ft] = ANNOTATED.freeTextRect;
  await clickAt(page, 1, (fl + fr) / 2, (fb + ft) / 2);
  await expect(outline(page)).toHaveCount(0);

  // El subrayado, a rojo; el tachado, borrado.
  await textRun(page, 1, underlineLine).click();
  await expect(outline(page)).toHaveCount(1);
  await page.keyboard.press('5');
  await expect(annotationBar(page).getByRole('button', { name: 'Rojo' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await textRun(page, 1, strikeLine).click();
  await expect(annotationBar(page).getByRole('button', { name: 'Rojo' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.keyboard.press('Delete');
  await expect(outline(page)).toHaveCount(0);

  // El resaltado se selecciona, con su color fuera de la paleta (ningún color con anillo).
  await textRun(page, 1, highlightLine).click();
  await expect(outline(page)).toHaveCount(1);
  for (const name of COLOR_NAMES)
    await expect(annotationBar(page).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');

  const [one, two] = await savedAnnotations(page, [1, 2]);
  expect(one.map((a) => a.subtype)).toEqual(['Highlight', 'Underline', 'FreeText', 'Link']);
  expect(one[0].color).toEqual([255, 255, 0]); // sin cambios
  expect(one[0].title).toBe(ANNOTATED.author);
  expect(one[1].color).toEqual([...PALETTE.Rojo]);
  expect(two.map((a) => a.subtype)).toEqual(['Text']);

  // El enlace (encima de la capa de texto) no se selecciona y sigue llevando a la página dos.
  const link = (await textRun(page, 1, ANNOTATED.lines[0].at(-1)![1]).boundingBox())!;
  await page.mouse.click(link.x + link.width / 2, link.y + link.height / 2);
  await expect(outline(page)).toHaveCount(0);
  await expect
    .poll(
      async () => await page.evaluate(() => (window as unknown as HarnessWindow).__harness.tabs()[0].page),
    )
    .toBe(1);
});

test('CA7 and CA6: the Annotations view lists in page order with type, page and text; a click selects; creating, editing and deleting update it; an empty document says so', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  await openAnnotationsView(page);
  await expect(page.getByText('Este documento no tiene anotaciones.')).toBeVisible();

  // Subrayado en la página 2 y resaltado en la 1: la lista va en orden de página.
  await scrollToPage(page, 2);
  await waitPainted(page, 2);
  await dragLine(page, 2, TEXT_LINES[1][1][1]);
  await page.keyboard.press('u');
  await scrollToPage(page, 1);
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  await expect(entries(page)).toHaveCount(2);
  await expect(entries(page).nth(0)).toContainText('Resaltado · pág. 1');
  await expect(entries(page).nth(0)).toContainText(`“${KNOWN_LINE}”`);
  await expect(entries(page).nth(1)).toContainText('Subrayado · pág. 2');
  await expect(entries(page).nth(1)).toContainText(`“${TEXT_LINES[1][1][1]}”`);
  await expect(page.getByText('Este documento no tiene anotaciones.')).toBeHidden();

  // Un clic en la entrada de la página 2: la lleva a la vista y la selecciona; el foco se queda.
  await entries(page).nth(1).click();
  await expect(outline(page)).toHaveCount(1);
  await expect(outline(page)).toBeInViewport();
  await expect(entries(page).nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(entries(page).nth(1)).toBeFocused();
  // Desde la lista: 4 la pone rosa (la barra de la entrada cambia) y Supr la borra.
  await page.keyboard.press('4');
  await expect(entries(page).nth(1).locator('.bar')).toHaveCSS('background-color', 'rgb(255, 143, 202)');
  await page.keyboard.press('Delete');
  await expect(entries(page)).toHaveCount(1);

  // anotado.pdf: las cuatro de otro lector, con la nota.
  await openPainted(page, ANOTADO);
  await expect(entries(page)).toHaveCount(4);
  await expect(entries(page).nth(0)).toContainText('Resaltado · pág. 1');
  await expect(entries(page).nth(0)).toContainText(`“${ANNOTATED.lines[0][1][1]}”`);
  await expect(entries(page).nth(1)).toContainText('Subrayado · pág. 1');
  await expect(entries(page).nth(2)).toContainText('Tachado · pág. 1');
  await expect(entries(page).nth(3)).toContainText('Nota · pág. 2 · con nota');
  await expect(entries(page).nth(3)).toContainText(ANNOTATED.note);
  await entries(page).nth(3).click();
  await expect(pdfPage(page, 2).locator('[data-selected-annotation]')).toHaveCount(1);
});

test('CA7: with the 1,000-page PDF and one annotation per page the list fills with no frame gap over 200 ms and never more than 30 entries in the DOM', async ({
  page,
  tmp,
  browserName,
}) => {
  test.skip(!HAS_CORPUS, 'sin corpus');
  test.setTimeout(150_000);
  const copy = join(tmp, 'mil-paginas-anotado.pdf');
  writeFileSync(copy, await annotatedCopy(readFileSync(THOUSAND_PAGES)));
  await page.goto('/?harness');
  await openPainted(page, copy);
  await page.evaluate(() => {
    const w = window as unknown as { __gaps: number[]; __gapsStop: boolean; __maxEntries: number };
    w.__gaps = [];
    w.__gapsStop = false;
    w.__maxEntries = 0;
    let last = performance.now();
    const frame = (now: number) => {
      w.__gaps.push(now - last);
      last = now;
      w.__maxEntries = Math.max(
        w.__maxEntries,
        document.querySelectorAll('[data-annotation-list] [data-entry]').length,
      );
      if (!w.__gapsStop) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  const t0 = Date.now();
  await openAnnotationsView(page);
  // Mientras se lee, se baja por la lista: las entradas se montan y se desmontan.
  const list = page.locator('[data-annotation-list]');
  for (let k = 0; k < 10; k++) {
    await list.evaluate((el) => (el.scrollTop += el.clientHeight * 3));
    await page.waitForTimeout(100);
  }
  await page.waitForFunction(
    () => (window as unknown as HarnessWindow).__harness.annotations()?.listDone === true,
    null,
    {
      timeout: 120_000,
    },
  );
  const totalMs = Date.now() - t0;
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.waitForTimeout(200);
  const { gaps, maxEntries, count } = await page.evaluate(() => {
    const w = window as unknown as {
      __gaps: number[];
      __gapsStop: boolean;
      __maxEntries: number;
    } & HarnessWindow;
    w.__gapsStop = true;
    return { gaps: w.__gaps, maxEntries: w.__maxEntries, count: w.__harness.annotations()!.entries.length };
  });
  const maxGap = Math.max(...gaps.slice(1));
  recordFigure(browserName, 'ca7-anotaciones-mil-paginas', {
    totalMs,
    maxGapMs: Math.round(maxGap),
    maxEntries,
    count,
  });
  expect(count).toBeGreaterThanOrEqual(1000);
  await expect(entries(page).last()).toContainText(`pág. ${count}`);
  expect(maxEntries).toBeLessThanOrEqual(30);
  expect(maxGap).toBeLessThanOrEqual(200);
});

test('CA22: create, change color and delete are undone and redone with the shortcuts and from the menu, on the page and in the Annotations view; in the search field Ctrl+Z is the field’s', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  const menuItem = async (name: 'Deshacer' | 'Rehacer') => {
    await page.getByRole('button', { name: 'Menú' }).click();
    const item = page.getByRole('menuitem', { name: new RegExp(`^${name}`) });
    await expect(item).toBeVisible();
    return item;
  };
  // Sin nada hecho, las dos entradas del menú, desactivadas.
  await expect(await menuItem('Deshacer')).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: /^Rehacer/ })).toBeDisabled();
  await page.keyboard.press('Escape');

  await openAnnotationsView(page);
  const line = await dragLine(page, 1, KNOWN_LINE);
  const lineBox = (await line.boundingBox())!;
  const yellow = async () => (await colorIn(page, lineBox, PALETTE.Amarillo)).share;
  const blue = async () => (await colorIn(page, lineBox, PALETTE.Azul)).share;

  // Crear: Ctrl+Z la quita, Ctrl+Y la pone otra vez.
  await page.keyboard.press('h');
  await expect.poll(yellow).toBeGreaterThan(0.3);
  await expect(entries(page)).toHaveCount(1);
  await viewer(page).focus();
  await page.keyboard.press('Control+Z');
  await expect.poll(yellow).toBeLessThan(0.02);
  await expect(entries(page)).toHaveCount(0);
  expect(await history(page)).toEqual({ undo: 0, redo: 1 });
  await page.keyboard.press('Control+Y');
  await expect.poll(yellow).toBeGreaterThan(0.3);
  await expect(entries(page)).toHaveCount(1);

  // Cambiar el color: Ctrl+Z vuelve al amarillo, Ctrl+Shift+Z al azul.
  await line.click();
  await page.keyboard.press('3');
  await expect.poll(blue).toBeGreaterThan(0.3);
  await expect(entries(page).first().locator('.bar')).toHaveCSS('background-color', 'rgb(92, 172, 255)');
  await page.keyboard.press('Control+Z');
  await expect.poll(yellow).toBeGreaterThan(0.3);
  await expect(entries(page).first().locator('.bar')).toHaveCSS('background-color', 'rgb(255, 212, 0)');
  await page.keyboard.press('Control+Shift+Z');
  await expect.poll(blue).toBeGreaterThan(0.3);

  // Borrar, y deshacer y rehacer desde el menú.
  await line.click();
  await page.keyboard.press('Delete');
  await expect.poll(blue).toBeLessThan(0.02);
  await expect(entries(page)).toHaveCount(0);
  await (await menuItem('Deshacer')).click();
  await expect.poll(blue).toBeGreaterThan(0.3);
  await expect(entries(page)).toHaveCount(1);
  await (await menuItem('Rehacer')).click();
  await expect.poll(blue).toBeLessThan(0.02);
  await expect(entries(page)).toHaveCount(0);
  await expect(await menuItem('Rehacer')).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(await history(page)).toEqual({ undo: 3, redo: 0 });

  // Deshacer lleva a la vista la página del cambio.
  await (await menuItem('Deshacer')).click();
  await expect(entries(page)).toHaveCount(1);
  await scrollToPage(page, 3);
  await viewer(page).focus();
  await page.keyboard.press('Control+Z'); // deshace el color: la página 1 vuelve a la vista
  await expect(pdfPage(page, 1)).toBeInViewport();
  await expect(line).toBeInViewport();
  await expect
    .poll(async () => (await colorIn(page, (await line.boundingBox())!, PALETTE.Amarillo)).share)
    .toBeGreaterThan(0.3);

  // En la búsqueda, Ctrl+Z es el del campo: no toca las anotaciones.
  const before = await history(page);
  await page.keyboard.press('Control+F');
  await page.keyboard.type('pág');
  await page.keyboard.press('Control+Z');
  await expect(searchBox(page)).not.toHaveValue('pág');
  expect(await history(page)).toEqual(before);
});

test('CA19: every new action of the shortcut table that this tramo brings runs with its own shortcut', async ({
  page,
}) => {
  const pressed = new Set<Action>();
  /** Pulsa el atajo web de una acción, tal como está en la tabla (como h1.spec.ts). */
  const press = (action: Action) => {
    pressed.add(action);
    return page.keyboard.press(ariaCombo(combosOf(action, 'web')[0]));
  };
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  await openAnnotationsView(page);
  const kinds = async () => ((await harnessAnnotations(page))?.entries ?? []).map((e) => e.subtype);

  // H, U y X sobre la selección; 2 elige el verde para la siguiente marca.
  await dragLine(page, 1, LINE(1));
  await press('highlight');
  await dragLine(page, 1, LINE(2));
  await press('colorGreen');
  await expect(markBar(page).getByRole('button', { name: 'Verde' })).toHaveAttribute('aria-pressed', 'true');
  await press('underline');
  await dragLine(page, 1, LINE(3));
  await press('strikeOut');
  await expect.poll(kinds).toEqual(['Highlight', 'Underline', 'StrikeOut']);

  // 1 a 5 sobre una anotación seleccionada, y Supr.
  await textRun(page, 1, LINE(1)).click();
  await expect(outline(page)).toHaveCount(1);
  const bar = annotationBar(page);
  for (const [action, name] of [
    ['colorBlue', 'Azul'],
    ['colorPink', 'Rosa'],
    ['colorRed', 'Rojo'],
    ['colorYellow', 'Amarillo'],
  ] as const) {
    await press(action);
    await expect(bar.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
  }
  await press('deleteAnnotation');
  await expect.poll(kinds).toEqual(['Underline', 'StrikeOut']);

  // Deshacer y rehacer.
  await press('undo');
  await expect.poll(kinds).toEqual(['Highlight', 'Underline', 'StrikeOut']);
  await press('redo');
  await expect.poll(kinds).toEqual(['Underline', 'StrikeOut']);

  // Ninguna acción nueva de este tramo se ha quedado sin su atajo; las pendientes llegan después.
  expect([...pressed].sort()).toEqual(H2_ACTIONS.filter((a) => !H2_PENDING.includes(a)).sort());
});

test('T-10: tramo 1 end to end: highlight, underline and strike out by pill and keys, change a color, go to one from the Annotations view, delete it, undo and redo, and read what is saved; every request is same-origin', async ({
  page,
  requests,
  baseURL,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  // Resaltar con la pastilla; subrayar y tachar con los atajos.
  await dragLine(page, 1, LINE(1));
  await markBar(page).getByRole('button', { name: 'Resaltar' }).click();
  await dragLine(page, 1, LINE(2));
  await page.keyboard.press('u');
  await dragLine(page, 1, LINE(3));
  await page.keyboard.press('x');
  // Cambiar un color: el subrayado, a verde.
  await textRun(page, 1, LINE(2)).click();
  await expect(outline(page)).toHaveCount(1);
  await annotationBar(page).getByRole('button', { name: 'Verde' }).click();
  // La vista Anotaciones e ir al tachado.
  await openAnnotationsView(page);
  await expect(entries(page)).toHaveCount(3);
  await entries(page).nth(2).click();
  await expect(entries(page).nth(2)).toHaveAttribute('aria-current', 'true');
  await expect(annotationBar(page)).toBeVisible();
  // Borrarlo, deshacer y rehacer.
  await annotationBar(page).getByRole('button', { name: 'Borrar' }).click();
  await expect(entries(page)).toHaveCount(2);
  await page.keyboard.press('Control+Z');
  await expect(entries(page)).toHaveCount(3);
  await page.keyboard.press('Control+Y');
  await expect(entries(page)).toHaveCount(2);
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).__harness.dirty())).toBe(true);

  // Lo guardado (por el gancho): el resaltado amarillo y el subrayado verde; el tachado, no.
  const [saved] = await savedAnnotations(page);
  expect(saved.map((a) => [a.subtype, a.color])).toEqual([
    ['Highlight', [...PALETTE.Amarillo]],
    ['Underline', [...PALETTE.Verde]],
  ]);
  for (const a of saved) {
    expect(a.hasAppearance).toBe(true);
    expect(a.title).toBe('');
  }
  expect((await harnessAnnotations(page))!.entries.map((e) => e.subtype)).toEqual(['Highlight', 'Underline']);

  // CA19: toda petición del recorrido es del propio origen (la fixture lo comprueba también al final).
  const origin = new URL(baseURL!).origin;
  expect(requests.filter((u) => !/^(blob|data):/.test(u) && new URL(u).origin !== origin)).toEqual([]);
});
