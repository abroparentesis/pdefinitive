// Spec 002, tramo 2 (T-12 a T-15): notas. La nota de un resaltado y la nota suelta, su editor, editarlas
// y borrarlas, deshacer y rehacer, y las del otro lector. Lo que se ve se mide en la pantalla; lo
// guardado, con pdf.js y con los `Popup`: a mitad de un test, lo que se guardaría (D-02); al final de
// CA6 y de T-15, lo escrito con Ctrl+S (tramo 3).
import type { Page } from '@playwright/test';
import { ANNOTATED, KNOWN_LINE } from '../../tools/generate-fixtures.mjs';
import {
  A4,
  ANOTADO,
  LINE,
  PALETTE,
  TEXTO,
  annotationBar,
  beside,
  changed,
  clickAt,
  colorIn,
  dragLine,
  entries,
  history,
  markBar,
  noteEditor,
  noteField,
  openAnnotationsView,
  outline,
  savedAnnotations,
  savedNotes,
  screenPixels,
  withDescent,
} from './annotate';
import { expect, openPainted, pdfPage, test, textRun, viewer } from './base';

/** Lo guardado de la página 1, en pares [tipo, nota]. */
const notesOf = async (page: Page) => (await savedNotes(page)).map((a) => [a.subtype, a.contents]);

/** La zona visible del área de lectura (sin las barras de desplazamiento), en px de la pantalla. */
const readingArea = (page: Page) =>
  viewer(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: el.clientWidth, height: el.clientHeight };
  });

test('CA4 and T-12: «Nota» on the selection pill makes the highlight and opens the mockup editor beside it; the text goes to /Contents with its Popup in one step; edited from the annotation pill and undone and redone; Ctrl+Z in the field and Esc; emptying it leaves the highlight; deleting the highlight takes its Popup; no /T', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  const line = await dragLine(page, 1, KNOWN_LINE);
  const lineBox = (await line.boundingBox())!;
  const yellow = async () => (await colorIn(page, lineBox, PALETTE.Amarillo)).share;
  const noteButton = markBar(page).getByRole('button', { name: 'Nota' });
  await expect(noteButton).toHaveAttribute('title', 'Nota (N)');
  await noteButton.click();

  // El resaltado, ya en la página; el editor de la maqueta, junto a él, con el foco en el texto.
  await expect.poll(yellow).toBeGreaterThan(0.3);
  const editor = noteEditor(page);
  await expect(editor).toBeVisible();
  await expect(editor.getByText('Nota · pág. 1', { exact: true })).toBeVisible();
  await expect(editor.getByText('Ctrl+Intro cierra · Esc descarta')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Listo' })).toBeVisible();
  await expect(editor.locator('[data-note-color]')).toHaveCSS('background-color', 'rgb(255, 212, 0)');
  await expect(noteField(page)).toBeFocused();
  const card = (await editor.boundingBox())!;
  expect(Math.abs(card.width - 280)).toBeLessThanOrEqual(4);
  await expect(outline(page)).toHaveCount(1);
  expect(beside(card, (await outline(page).boundingBox())!)).toBe(true);
  await expect(annotationBar(page)).toBeHidden(); // mientras se escribe, solo la tarjeta

  // Ctrl+Intro aplica y cierra; el resaltado y su nota son un solo paso. Sin /T en ninguno.
  await page.keyboard.type('Primera nota: ñ y €');
  await page.keyboard.press('Control+Enter');
  await expect(editor).toHaveCount(0);
  expect(await history(page)).toEqual({ undo: 1, redo: 0 });
  const [highlight, popup, ...rest] = await savedNotes(page);
  expect(rest).toEqual([]);
  expect(highlight).toMatchObject({ subtype: 'Highlight', contents: 'Primera nota: ñ y €', title: '' });
  expect(popup).toMatchObject({ subtype: 'Popup', title: '' });
  expect(highlight.popupRef).toBe(popup.id);
  expect(popup.parentRect).toEqual(highlight.rect);
  // Deshacer quita el resaltado con su nota; rehacer los trae.
  await expect(viewer(page)).toBeFocused();
  await page.keyboard.press('Control+Z');
  await expect.poll(yellow).toBeLessThan(0.02);
  expect(await savedNotes(page)).toEqual([]);
  await page.keyboard.press('Control+Y');
  await expect.poll(yellow).toBeGreaterThan(0.3);
  expect(await notesOf(page)).toEqual([
    ['Highlight', 'Primera nota: ñ y €'],
    ['Popup', 'Primera nota: ñ y €'],
  ]);

  // Editarla desde la pastilla de la anotación (colores | Nota | Borrar): el editor trae su texto.
  await line.click();
  const bar = annotationBar(page);
  await expect(bar.getByRole('button', { name: 'Amarillo' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Nota' })).toHaveAttribute('title', 'Nota (N)');
  await bar.getByRole('button', { name: 'Nota' }).click();
  await expect(noteField(page)).toHaveValue('Primera nota: ñ y €');
  await noteField(page).fill('Segunda');
  await editor.getByRole('button', { name: 'Listo' }).click();
  await expect(editor).toHaveCount(0);
  expect(await history(page)).toEqual({ undo: 2, redo: 0 });
  expect((await savedNotes(page))[0].contents).toBe('Segunda');
  // CA22: la edición se deshace y se rehace.
  await viewer(page).focus();
  await page.keyboard.press('Control+Z');
  await expect.poll(async () => (await savedNotes(page))[0].contents).toBe('Primera nota: ñ y €');
  await page.keyboard.press('Control+Y');
  await expect.poll(async () => (await savedNotes(page))[0].contents).toBe('Segunda');

  // En el editor, Ctrl+Z es el del campo y no toca las anotaciones; Esc descarta lo escrito.
  await line.click();
  await page.keyboard.press('n');
  await expect(noteField(page)).toHaveValue('Segunda');
  await page.keyboard.type(' y más');
  await expect(noteField(page)).toHaveValue('Segunda y más');
  await page.keyboard.press('Control+Z');
  await expect(noteField(page)).not.toHaveValue('Segunda y más');
  expect(await history(page)).toEqual({ undo: 2, redo: 0 });
  await page.keyboard.type(' y otra');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  expect((await savedNotes(page))[0].contents).toBe('Segunda');
  expect(await history(page)).toEqual({ undo: 2, redo: 0 });

  // Un clic fuera aplica lo escrito.
  await expect(outline(page)).toHaveCount(1); // Esc deja la anotación seleccionada
  await page.keyboard.press('n');
  await noteField(page).fill('Tercera');
  const page1 = (await pdfPage(page, 1).boundingBox())!;
  // En el margen izquierdo de la página, a la altura de la línea: a la vista y fuera de la tarjeta, que
  // va a la derecha de la anotación.
  await page.mouse.click(page1.x + page1.width * 0.04, lineBox.y + lineBox.height / 2);
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await savedNotes(page))[0].contents).toBe('Tercera');

  // Vaciar la nota la borra y deja el resaltado, sin /Contents ni Popup.
  await line.click();
  await page.keyboard.press('n');
  await noteField(page).fill('');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => notesOf(page)).toEqual([['Highlight', '']]);
  expect(await yellow()).toBeGreaterThan(0.3);
  // Con nota otra vez, borrar el resaltado quita también su Popup.
  await page.keyboard.press('n');
  await page.keyboard.type('Con nota');
  await page.keyboard.press('Control+Enter');
  await expect.poll(async () => (await savedNotes(page)).length).toBe(2);
  await page.keyboard.press('Delete');
  await expect.poll(() => savedNotes(page)).toEqual([]);
  await expect.poll(yellow).toBeLessThan(0.02);
});

test('CA5 and T-13: «Añadir nota» from the menu and a click put a Text where clicked (±2 pt), its yellow bubble in view, and open its editor; Esc before the click creates nothing; selected, it has Nota | Borrar and is edited and deleted; Mayús+N and Intro put one in the middle of the view; no /T', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  const hint = page.getByRole('status').filter({ hasText: 'Haz clic en la página' });
  // Un punto de la página 1, en pt, que se ve con el zum «Ancho» del principio.
  const AT = { x: 400, y: 700 };
  const p0 = (await pdfPage(page, 1).boundingBox())!;
  expect(p0.y + (A4.height - AT.y) * (p0.width / A4.width)).toBeLessThan((await readingArea(page)).height);

  // Mayús+N: cursor en cruz y el aviso para el lector de pantalla. Esc antes del clic no crea nada.
  await viewer(page).focus();
  await page.keyboard.press('Shift+N');
  await expect(hint).toHaveCount(1);
  await expect(pdfPage(page, 1)).toHaveCSS('cursor', 'crosshair');
  await expect(textRun(page, 1, KNOWN_LINE)).toHaveCSS('cursor', 'crosshair');
  await page.keyboard.press('Escape');
  await expect(hint).toHaveCount(0);
  await expect(pdfPage(page, 1)).not.toHaveCSS('cursor', 'crosshair');
  await clickAt(page, 1, AT.x, AT.y);
  await expect(noteEditor(page)).toHaveCount(0);
  expect(await history(page)).toEqual({ undo: 0, redo: 0 });

  // Desde el menú (con su atajo), y un clic en (400, 300) pt: la nota y su editor.
  await page.getByRole('button', { name: 'Menú' }).click();
  const item = page.getByRole('menuitem', { name: /^Añadir nota/ });
  await expect(item).toContainText('Mayús+N');
  await item.click();
  await expect(hint).toHaveCount(1);
  await clickAt(page, 1, AT.x, AT.y);
  const editor = noteEditor(page);
  await expect(editor).toBeVisible();
  await expect(editor.getByText('Nota · pág. 1', { exact: true })).toBeVisible();
  await expect(noteField(page)).toBeFocused();
  await page.keyboard.type('Suelta');
  await page.keyboard.press('Control+Enter');
  await expect(editor).toHaveCount(0);
  expect(await history(page)).toEqual({ undo: 1, redo: 0 });
  const [text, popup, ...rest] = await savedNotes(page);
  expect(rest).toEqual([]);
  expect(text).toMatchObject({
    subtype: 'Text',
    contents: 'Suelta',
    title: '',
    color: [...PALETTE.Amarillo],
  });
  expect(Math.abs(text.rect[0] - AT.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(text.rect[3] - AT.y)).toBeLessThanOrEqual(2);
  expect(popup).toMatchObject({ subtype: 'Popup', title: '' });
  expect(text.popupRef).toBe(popup.id);
  expect(popup.parentRect).toEqual(text.rect);

  // El bocadillo amarillo, a la vista, de 20 pt (unos 26 px a 100 %).
  const p1 = (await pdfPage(page, 1).boundingBox())!;
  const scale = p1.width / A4.width;
  const icon = {
    x: p1.x + AT.x * scale,
    y: p1.y + (A4.height - AT.y) * scale,
    width: 20 * scale,
    height: 20 * scale,
  };
  await expect.poll(async () => (await colorIn(page, icon, PALETTE.Amarillo)).share).toBeGreaterThan(0.3);

  // Un clic la selecciona: contorno del tamaño del icono y la pastilla Nota | Borrar, sin colores.
  await page.mouse.click(icon.x + icon.width / 2, icon.y + icon.height / 2);
  await expect(outline(page)).toHaveCount(1);
  const o = (await outline(page).boundingBox())!;
  // El contorno va 3 px por fuera de cada lado (Page.svelte).
  expect(Math.abs(o.width - 6 - icon.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(o.height - 6 - icon.height)).toBeLessThanOrEqual(2);
  const bar = annotationBar(page);
  await expect(bar.getByRole('button', { name: 'Nota' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Borrar' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Amarillo' })).toHaveCount(0);
  // Se edita…
  await bar.getByRole('button', { name: 'Nota' }).click();
  await expect(noteField(page)).toHaveValue('Suelta');
  await noteField(page).fill('Suelta, editada');
  await editor.getByRole('button', { name: 'Listo' }).click();
  await expect.poll(async () => (await savedNotes(page))[0]?.contents).toBe('Suelta, editada');
  // … y se borra.
  await page.keyboard.press('Delete');
  await expect.poll(() => savedNotes(page)).toEqual([]);
  await expect.poll(async () => (await colorIn(page, icon, PALETTE.Amarillo)).share).toBeLessThan(0.05);

  // Sin ratón: Mayús+N e Intro la ponen en el centro de la zona visible de la página.
  await viewer(page).focus();
  await page.keyboard.press('Shift+N');
  await page.keyboard.press('Enter');
  await expect(editor).toBeVisible();
  await expect(noteField(page)).toBeFocused();
  await page.keyboard.type('Sin ratón');
  await page.keyboard.press('Control+Enter');
  await expect(editor).toHaveCount(0);
  const [placed] = await savedNotes(page);
  expect(placed).toMatchObject({ subtype: 'Text', contents: 'Sin ratón' });
  const area = await readingArea(page);
  const shown = (await pdfPage(page, 1).boundingBox())!;
  const top = Math.max(area.y, shown.y);
  const bottom = Math.min(area.y + area.height, shown.y + shown.height);
  const left = Math.max(area.x, shown.x);
  const right = Math.min(area.x + area.width, shown.x + shown.width);
  const center = {
    x: ((left + right) / 2 - shown.x) / scale,
    y: A4.height - ((top + bottom) / 2 - shown.y) / scale,
  };
  const [l, b, r, t] = placed.rect;
  expect(Math.abs((l + r) / 2 - center.x)).toBeLessThanOrEqual(3);
  expect(Math.abs((b + t) / 2 - center.y)).toBeLessThanOrEqual(3);
  // Crear con su texto, editar, borrar y la de Intro con su texto: cuatro pasos.
  expect(await history(page)).toEqual({ undo: 4, redo: 0 });
});

test('CA6 and T-14: in the other reader’s file the four are in the Annotations view; its note opens in the editor with its text and is edited; a color change and a deletion show on the page and in the list', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, ANOTADO);
  const [, , underlineLine, strikeLine] = ANNOTATED.lines[0].map(([, text]) => text);
  await openAnnotationsView(page);
  await expect(entries(page)).toHaveCount(4);
  const noteEntry = entries(page).nth(3);
  await expect(noteEntry).toContainText('Nota · pág. 2');
  await expect(noteEntry).toContainText(ANNOTATED.note.slice(0, 20));

  // La nota del otro lector: desde la lista, N abre el editor con su texto, y se edita.
  await noteEntry.click();
  await expect(annotationBar(page).getByRole('button', { name: 'Nota' })).toBeVisible();
  await expect(annotationBar(page).getByRole('button', { name: 'Amarillo' })).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(noteEditor(page).getByText('Nota · pág. 2', { exact: true })).toBeVisible();
  await expect(noteField(page)).toHaveValue(ANNOTATED.note);
  await noteField(page).fill('Respuesta');
  await page.keyboard.press('Control+Enter');
  await expect(noteEditor(page)).toHaveCount(0);
  await expect(entries(page).nth(3)).toContainText('Respuesta');
  await expect(entries(page).nth(3)).toBeFocused(); // el foco vuelve a la lista

  // El subrayado, a verde desde la lista (2): en la página y en su barra.
  await entries(page).nth(1).click();
  await expect(textRun(page, 1, underlineLine)).toBeInViewport();
  const underline = withDescent((await textRun(page, 1, underlineLine).boundingBox())!);
  await page.keyboard.press('2');
  await expect(entries(page).nth(1).locator('.bar')).toHaveCSS('background-color', 'rgb(142, 222, 107)');
  await expect.poll(async () => (await colorIn(page, underline, PALETTE.Verde)).count).toBeGreaterThan(20);
  // El tachado, borrado: sale de la lista y de la página.
  await entries(page).nth(2).click();
  await expect(outline(page)).toHaveCount(1);
  const strike = (await textRun(page, 1, strikeLine).boundingBox())!;
  const before = await screenPixels(page, strike);
  await page.keyboard.press('Delete');
  await expect(entries(page)).toHaveCount(3);
  await expect.poll(async () => changed(before, await screenPixels(page, strike))).toBeGreaterThan(0.005);

  // Lo guardado con Ctrl+S: la nota con su texto nuevo y su autor de siempre; el subrayado, verde; el
  // resaltado, igual.
  const [one, two] = await savedAnnotations(page, [1, 2], 'ctrl+s');
  expect(one.map((a) => a.subtype)).toEqual(['Highlight', 'Underline', 'FreeText', 'Link']);
  expect(one[0].color).toEqual([255, 255, 0]);
  expect(one[1].color).toEqual([...PALETTE.Verde]);
  expect(two).toEqual([
    expect.objectContaining({ subtype: 'Text', contents: 'Respuesta', title: ANNOTATED.author }),
  ]);
});

test('T-15: tramo 2 end to end: note of a highlight, loose note by click and by Intro, edit a note, delete the note and then the highlight, undo and redo, and the other reader’s note in anotado.pdf; every request is same-origin', async ({
  page,
  requests,
  baseURL,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  // Nota de un resaltado, con N sobre la selección.
  await dragLine(page, 1, LINE(2));
  await page.keyboard.press('n');
  await page.keyboard.type('Del resaltado');
  await page.keyboard.press('Control+Enter');
  // Nota suelta con un clic (desde el menú) y con Intro (Mayús+N).
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.getByRole('menuitem', { name: /^Añadir nota/ }).click();
  await clickAt(page, 1, 480, 700);
  await page.keyboard.type('Con clic');
  await page.keyboard.press('Control+Enter');
  await viewer(page).focus();
  await page.keyboard.press('Shift+N');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Con Intro');
  await page.keyboard.press('Control+Enter');
  await expect(noteEditor(page)).toHaveCount(0);

  // Editar la nota del resaltado desde la vista Anotaciones.
  await openAnnotationsView(page);
  await expect(entries(page)).toHaveCount(3);
  const marked = entries(page).filter({ hasText: 'Resaltado' });
  await expect(marked).toContainText('· con nota');
  await marked.click();
  await page.keyboard.press('n');
  await expect(noteField(page)).toHaveValue('Del resaltado');
  await noteField(page).fill('Del resaltado, editada');
  await page.keyboard.press('Control+Enter');
  await expect(marked).toContainText('Del resaltado, editada');
  // Borrar la nota (vaciarla) y luego el resaltado.
  await page.keyboard.press('n');
  await noteField(page).fill('');
  await page.keyboard.press('Control+Enter');
  await expect(marked).not.toContainText('· con nota');
  await page.keyboard.press('Delete');
  await expect(entries(page)).toHaveCount(2);
  // Deshacer los dos borrados devuelve el resaltado con su nota; rehacerlos lo quita otra vez.
  await page.keyboard.press('Control+Z');
  await expect(entries(page)).toHaveCount(3);
  await page.keyboard.press('Control+Z');
  await expect(marked).toContainText('Del resaltado, editada');
  await page.keyboard.press('Control+Y');
  await page.keyboard.press('Control+Y');
  await expect(entries(page)).toHaveCount(2);

  // Lo guardado con Ctrl+S: las dos notas sueltas con su texto y su Popup, sin el resaltado y sin /T.
  const saved = await savedNotes(page, 1, 'ctrl+s');
  expect(saved.map((a) => [a.subtype, a.contents]).sort()).toEqual([
    ['Popup', 'Con Intro'],
    ['Popup', 'Con clic'],
    ['Text', 'Con Intro'],
    ['Text', 'Con clic'],
  ]);
  for (const a of saved) expect(a.title).toBe('');

  // anotado.pdf, en otra pestaña: la nota del otro lector se edita en el editor.
  await openPainted(page, ANOTADO);
  await expect(entries(page)).toHaveCount(4);
  await entries(page).nth(3).click();
  await page.keyboard.press('n');
  await expect(noteField(page)).toHaveValue(ANNOTATED.note);
  await noteField(page).fill('Respuesta');
  await page.keyboard.press('Control+Enter');
  await expect(entries(page).nth(3)).toContainText('Respuesta');
  const [note] = await savedNotes(page, 2);
  expect(note).toMatchObject({ subtype: 'Text', contents: 'Respuesta', title: ANNOTATED.author });

  // CA19: toda petición del recorrido es del propio origen (la fixture lo comprueba también al final).
  const origin = new URL(baseURL!).origin;
  expect(requests.filter((u) => !/^(blob|data):/.test(u) && new URL(u).origin !== origin)).toEqual([]);
});
