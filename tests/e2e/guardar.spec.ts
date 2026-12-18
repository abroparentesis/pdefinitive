// Spec 002, tramo 3 (T-20): guardar desde la interfaz. Ctrl+S y Guardar del menú escriben en el fichero
// (Chromium, por File System Access sobre un fichero del OPFS) o descargan una copia que cuenta como
// guardado (Firefox y WebKit); Ctrl+Shift+S, Guardar como. Lo escrito se lee con pdf.js y en sus bytes.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  ENCRYPTED,
  FIXTURE_PASSWORD,
  KNOWN_LINE,
  PROTECTED_LINE,
  SIGNED,
} from '../../tools/generate-fixtures.mjs';
import { containsPlain, encryptionOf } from '../../tools/qpdf-check.mjs';
import { checkAnnexes, verifySignatures } from '../../tools/verify-signature.mjs';
import {
  LINE,
  PDFJS_FONTS,
  TEXTO,
  activeName,
  annotationsIn,
  dragLine,
  engineNotes,
  history,
  keepForQpdf,
  markBar,
  noteEditor,
  noteField,
  opfsBytes,
  outline,
  saveByUser,
  savedNotes,
  selectRun,
  unsaved,
} from './annotate';
import {
  FIXTURES,
  HAS_CORPUS,
  fixtureCopy,
  openPdf,
  THOUSAND_PAGES,
  expect,
  openPainted,
  recordFigure,
  searchBox,
  test,
  textRun,
  viewer,
  waitPainted,
  type HarnessWindow,
} from './base';

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const startsWith = (data: Uint8Array, prefix: Uint8Array) =>
  data.length > prefix.length && Buffer.from(data.subarray(0, prefix.length)).equals(Buffer.from(prefix));
const activeTab = (page: import('@playwright/test').Page) => page.getByRole('tab', { selected: true });
const menuItem = (page: import('@playwright/test').Page, name: RegExp) =>
  page.getByRole('menuitem', { name });

/** Las formas en que un texto puede quedar en los bytes de un PDF: literal (UTF-8 y PDFDocEncoding),
 *  UTF-16BE, y cada una en hexadecimal (CA8). */
function forms(text: string): Buffer[] {
  const raw = [Buffer.from(text, 'utf8'), Buffer.from(text, 'latin1'), Buffer.from(text, 'utf16le').swap16()];
  return raw.flatMap((b) => [
    b,
    Buffer.from(b.toString('hex')),
    Buffer.from(b.toString('hex').toUpperCase()),
  ]);
}
const holds = (data: Uint8Array, text: string) => forms(text).some((f) => Buffer.from(data).includes(f));

/** Las anotaciones del documento de la pestaña activa en una página, como las da el motor. */
const engineKinds = (page: import('@playwright/test').Page, index = 0) =>
  page.evaluate(async (i) => {
    const h = (window as unknown as HarnessWindow).__harness;
    return (await h.engine.annotations(h.docId()!, i)).map((a) => a.subtype);
  }, index);

test('CA8, CA10 (fixture), CA15 and CA22: Ctrl+S and Save in the menu write the original bytes plus an annex; the indicator comes and goes; nothing left to undo; it reopens with the annotations', async ({
  page,
  tmp,
  browserName,
}) => {
  const original = new Uint8Array(readFileSync(TEXTO));
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  await expect(unsaved(page)).toHaveCount(0);
  // Sin cambios, Guardar está desactivado en el menú; Guardar como, no.
  await page.getByRole('button', { name: 'Menú' }).click();
  await expect(menuItem(page, /^Guardar(?! como)/)).toBeDisabled();
  await expect(menuItem(page, /^Guardar como…/)).toBeEnabled();
  await page.keyboard.press('Escape');

  // CA15: el punto aparece con el primer cambio, con su ayuda.
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  await expect(unsaved(page)).toBeVisible();
  const first = await saveByUser(page);
  await expect(unsaved(page)).toHaveCount(0);
  if (browserName !== 'chromium')
    await expect(page.getByRole('status').filter({ hasText: 'Se ha descargado' })).toHaveText(
      'Se ha descargado una copia con tus anotaciones: texto.pdf. El original no cambia.',
    );
  expect(startsWith(first, original), 'el original, intacto al principio').toBe(true);
  const annex = first.length - original.length;
  recordFigure(browserName, 'ca10-anexo-fixture', { original: original.length, saved: first.length, annex });
  expect(annex).toBeLessThan(16 * 1024);
  // D-02: solo lo que cambió, y en su propia línea (texto.pdf termina en «%%EOF» sin salto).
  expect(String.fromCharCode(...first.slice(original.length - 5, original.length + 1))).toBe('%%EOF\n');
  const { objects, problems } = await checkAnnexes(first, original.length);
  expect(problems).toEqual([]);
  expect(objects.map((o) => o.kind).sort()).toEqual(['Highlight', 'apariencia', 'página']);
  expect((await annotationsIn(first))[0].map((a) => a.subtype)).toEqual(['Highlight']);
  // CA22: tras guardar no queda nada que deshacer.
  expect(await history(page)).toEqual({ undo: 0, redo: 0 });
  await page.getByRole('button', { name: 'Menú' }).click();
  await expect(menuItem(page, /^Deshacer/)).toBeDisabled();
  await page.keyboard.press('Escape');

  // Otro cambio: vuelve el punto; Guardar del menú añade otro anexo y deja intacto el primero.
  await dragLine(page, 1, LINE(2));
  await page.keyboard.press('u');
  await expect(unsaved(page)).toBeVisible();
  const second = await saveByUser(page, 'menu');
  await expect(unsaved(page)).toHaveCount(0);
  expect(startsWith(second, first), 'el primer anexo, intacto').toBe(true);
  expect((await annotationsIn(second))[0].map((a) => a.subtype)).toEqual(['Highlight', 'Underline']);
  keepForQpdf(browserName, 'texto.pdf', second);

  // Se reabre en la app con las anotaciones.
  const path = join(tmp, 'guardado.pdf');
  writeFileSync(path, second);
  await page.keyboard.press('Alt+W');
  await openPainted(page, path);
  await expect.poll(() => engineKinds(page)).toEqual(['Highlight', 'Underline']);
});

test('CA8: the visible text layer keeps its nodes through a mark, a save and the repaint at rest (a selection in progress is not lost)', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  const spans = '[data-text-layer="1"] > span';
  await expect(page.locator(spans).first()).toBeVisible();
  const tagged = await page.evaluate((selector) => {
    const w = window as unknown as { taggedSpans: Element[] };
    w.taggedSpans = [...document.querySelectorAll(selector)];
    return w.taggedSpans.length;
  }, spans);
  expect(tagged).toBeGreaterThan(0);
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  await saveByUser(page);
  // En reposo: la página 1, pintada a resolución completa con la revisión de después de marcar.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const h = (window as unknown as HarnessWindow).__harness;
        const doc = h.docId();
        const last = h
          .mounts()
          .filter((e) => e.what === 'paint' && e.doc === doc && e.page === 0)
          .at(-1);
        return h.pageRevision(0) > 0 && last?.detail === `r${h.pageRevision(0)}`;
      }),
    )
    .toBe(true);
  await expect(page.locator('[data-page="1"]')).toHaveAttribute('data-resolution', 'full');
  const after = await page.evaluate((selector) => {
    const before = (window as unknown as { taggedSpans: Element[] }).taggedSpans;
    const now = [...document.querySelectorAll(selector)];
    return {
      count: now.length,
      same: now.length === before.length && now.every((s, k) => s === before[k]),
      detached: before.filter((s) => !s.isConnected).length,
    };
  }, spans);
  expect(after).toEqual({ count: tagged, same: true, detached: 0 });
  expect(
    await page.evaluate(() =>
      (window as unknown as HarnessWindow).__harness.textLayers().filter((m) => m.reason !== 'primera'),
    ),
  ).toEqual([]);
});

test('CA8 and CA4: what is created and deleted before saving never reaches the file, not even hidden; a kept note goes to /Contents with its Popup and no /T', async ({
  page,
}) => {
  const secret = 'Nota borrada: confidencial ñ €';
  await page.goto('/?harness');
  await openPainted(page, TEXTO);

  // Un resaltado con nota, creado y borrado con la interfaz.
  await dragLine(page, 1, LINE(3));
  await page.keyboard.press('n');
  await expect(noteField(page)).toBeFocused();
  await page.keyboard.type(secret);
  await page.keyboard.press('Control+Enter');
  await expect(noteEditor(page)).toHaveCount(0);
  const created = await page.evaluate(async () => {
    const [change] = await (window as unknown as HarnessWindow).__harness.changes();
    return change.kind === 'create' ? change.annotation.name : null;
  });
  expect(created).toMatch(/^pdefinitive-/);
  await textRun(page, 1, LINE(3)).click();
  await page.keyboard.press('Delete');
  await expect.poll(() => engineKinds(page)).toEqual([]);

  // Otro, con su nota, que sí se guarda.
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('n');
  await page.keyboard.type('Nota que se guarda');
  await page.keyboard.press('Control+Enter');
  await expect(noteEditor(page)).toHaveCount(0);

  const saved = await saveByUser(page);
  const notes = await savedNotes(page, 1, saved);
  expect(notes.map((a) => [a.subtype, a.contents])).toEqual([
    ['Highlight', 'Nota que se guarda'],
    ['Popup', 'Nota que se guarda'],
  ]);
  expect(notes.map((a) => a.title)).toEqual(['', '']);
  expect(notes[0].popupRef).toBe(notes[1].id);
  expect(holds(saved, created!), 'el /NM de lo borrado').toBe(false);
  expect(holds(saved, secret), 'el texto de la nota borrada').toBe(false);
  expect(holds(saved, 'Nota que se guarda'), 'la comprobación encuentra lo que sí está').toBe(true);
});

test('CA9: Save as writes to the new destination; the original keeps its hash; the tab and the recent file move to the new one (Chromium, OPFS) or a copy is downloaded (Firefox, WebKit)', async ({
  page,
  browserName,
}) => {
  const original = new Uint8Array(readFileSync(TEXTO));
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  await expect(unsaved(page)).toBeVisible();

  if (browserName === 'chromium') {
    await page.evaluate(() => (window as unknown as HarnessWindow).__harness.useOpfs('texto.pdf'));
    await page.evaluate(() => (window as unknown as HarnessWindow).__harness.saveAsTarget('copia.pdf'));
    await page.keyboard.press('Control+Shift+S');
    await expect(activeTab(page)).toHaveText('copia.pdf');
    await expect(viewer(page)).toHaveAttribute('aria-label', 'Documento copia.pdf');
    await expect(unsaved(page)).toHaveCount(0);
    expect(sha256((await opfsBytes(page, 'texto.pdf'))!)).toBe(sha256(original));
    const copy = (await opfsBytes(page, 'copia.pdf'))!;
    expect(startsWith(copy, original)).toBe(true);
    expect((await annotationsIn(copy))[0].map((a) => a.subtype)).toEqual(['Highlight']);
    const recents = await page.evaluate(async () =>
      (await (window as unknown as HarnessWindow).__harness.platform.recentFiles()).map((e) => e.name),
    );
    expect(recents[0]).toBe('copia.pdf');
    // Lo siguiente se guarda en la copia.
    await dragLine(page, 1, LINE(2));
    await page.keyboard.press('u');
    // Ctrl+S seguido, con la marca aún creándose: el punto puede no haber salido, así que se espera al fichero.
    await page.keyboard.press('Control+S');
    await expect
      .poll(async () => (await annotationsIn((await opfsBytes(page, 'copia.pdf'))!))[0].length)
      .toBe(2);
    await expect(unsaved(page)).toHaveCount(0);
    expect(sha256((await opfsBytes(page, 'texto.pdf'))!)).toBe(sha256(original));
  } else {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.keyboard.press('Control+Shift+S'),
    ]);
    expect(download.suggestedFilename()).toBe('texto.pdf');
    const copy = new Uint8Array(readFileSync((await download.path())!));
    expect(startsWith(copy, original)).toBe(true);
    expect((await annotationsIn(copy))[0].map((a) => a.subtype)).toEqual(['Highlight']);
    await expect(page.getByRole('status').filter({ hasText: 'Se ha descargado' })).toContainText(
      'El original no cambia.',
    );
    await expect(activeTab(page)).toHaveText('texto.pdf');
    await expect(unsaved(page)).toHaveCount(0);
    expect(sha256(new Uint8Array(readFileSync(TEXTO)))).toBe(sha256(original));
  }
});

test('CA13: with OPFS, a refused permission or a full quota leaves the file as it was, says so and offers a downloaded copy; a file changed outside is not written and Save as is offered', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'File System Access y OPFS: Chromium');
  const original = new Uint8Array(readFileSync(TEXTO));
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  await page.evaluate(() => (window as unknown as HarnessWindow).__harness.useOpfs('texto.pdf'));
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  await expect(unsaved(page)).toBeVisible();
  const alert = page.getByRole('alert');
  // Lo que hay en el OPFS: tras un fallo, ningún fichero de intercambio (.crswap) a medias.
  const opfsNames = () =>
    page.evaluate(async () => {
      const root = (await navigator.storage.getDirectory()) as unknown as { keys(): AsyncIterable<string> };
      const names: string[] = [];
      for await (const name of root.keys()) names.push(name);
      return names.sort();
    });
  const failures: { kind: string; before: string; after: string; files: string[] }[] = [];
  const before = sha256((await opfsBytes(page, 'texto.pdf'))!);

  // Permiso denegado y cuota agotada (simulados): el fichero, igual; el documento, con sus cambios.
  for (const [kind, text] of [
    ['permission', 'No hay permiso para escribir en el fichero.'],
    ['quota', 'No queda espacio en el disco.'],
  ] as const) {
    await page.evaluate((k) => (window as unknown as HarnessWindow).__harness.failNextWrite(k), kind);
    await page.keyboard.press('Control+S');
    await expect(alert).toContainText('No se ha guardado «texto.pdf».');
    await expect(alert).toContainText(text);
    await expect(alert.getByRole('button', { name: 'Descargar una copia' })).toBeVisible();
    const after = sha256((await opfsBytes(page, 'texto.pdf'))!);
    failures.push({ kind, before, after, files: await opfsNames() });
    expect(after, kind).toBe(sha256(original));
    expect(await opfsNames()).toEqual(['texto.pdf']);
    await expect(unsaved(page)).toBeVisible();
    expect(await history(page)).toEqual({ undo: 1, redo: 0 });
  }
  // La copia descargada lleva los cambios; el fichero y el indicador no cambian.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    alert.getByRole('button', { name: 'Descargar una copia' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('texto.pdf');
  const copy = new Uint8Array(readFileSync((await download.path())!));
  expect((await annotationsIn(copy))[0].map((a) => a.subtype)).toEqual(['Highlight']);
  expect(sha256((await opfsBytes(page, 'texto.pdf'))!)).toBe(sha256(original));
  await expect(unsaved(page)).toBeVisible();

  // Cambiado fuera (otro tamaño): Guardar avisa y no escribe; Guardar como… escribe en otro fichero.
  const outside = [...original, ...new TextEncoder().encode('\n% cambiado fuera\n')];
  await page.evaluate(
    (bytes) => (window as unknown as HarnessWindow).__harness.writeOpfs('texto.pdf', bytes),
    outside,
  );
  await page.keyboard.press('Control+S');
  await expect(alert).toContainText('«texto.pdf» ha cambiado fuera de la app.');
  await expect(alert).toContainText('No se ha escrito nada');
  expect(Array.from((await opfsBytes(page, 'texto.pdf'))!)).toEqual(outside);
  failures.push({
    kind: 'changed',
    before: sha256(new Uint8Array(outside)),
    after: sha256((await opfsBytes(page, 'texto.pdf'))!),
    files: await opfsNames(),
  });
  expect(await opfsNames()).toEqual(['texto.pdf']);
  recordFigure(browserName, 'ca13-fallos', failures);
  await expect(unsaved(page)).toBeVisible();
  await page.evaluate(() => (window as unknown as HarnessWindow).__harness.saveAsTarget('copia.pdf'));
  await alert.getByRole('button', { name: 'Guardar como…' }).click();
  await expect(activeTab(page)).toHaveText('copia.pdf');
  await expect(unsaved(page)).toHaveCount(0);
  expect((await annotationsIn((await opfsBytes(page, 'copia.pdf'))!))[0].map((a) => a.subtype)).toEqual([
    'Highlight',
  ]);
  expect(Array.from((await opfsBytes(page, 'texto.pdf'))!)).toEqual(outside);
});

test('CA11 and CA4: the signed fixture with a highlight and its note, saved by OPFS with the note editor still open: the signature stays valid and pdf.js reads the new annotations', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'guardado por OPFS: Chromium');
  const path = join(FIXTURES, 'firmado.pdf');
  const original = new Uint8Array(readFileSync(path));
  const certificate = readFileSync(join(FIXTURES, 'firma-prueba.crt.pem'), 'utf8');
  await page.goto('/?harness');
  await openPainted(page, path);
  await page.evaluate(() => (window as unknown as HarnessWindow).__harness.useOpfs('firmado.pdf'));
  await dragLine(page, 1, SIGNED.lines[1][1]);
  await page.keyboard.press('n');
  await expect(noteField(page)).toBeFocused();
  await page.keyboard.type('Nota después de firmar');
  await expect(unsaved(page)).toBeVisible(); // la marca, creada antes de abrir el editor
  // Ctrl+S con el editor abierto: primero se aplica lo escrito.
  await page.keyboard.press('Control+S');
  await expect(noteEditor(page)).toHaveCount(0);
  await expect(unsaved(page)).toHaveCount(0);
  const saved = (await opfsBytes(page, 'firmado.pdf'))!;
  const [signature, ...more] = await verifySignatures(saved, { certificate });
  expect(more).toEqual([]);
  expect(signature.problems).toEqual([]);
  expect(signature.valid).toBe(true);
  expect(signature.signedRevisionLength).toBe(original.length);
  expect(signature.annexObjects.map((o) => o.kind).sort()).toEqual([
    'Highlight',
    'Popup',
    'apariencia',
    'página',
  ]);
  recordFigure(browserName, 'ca11-firma', {
    valid: signature.valid,
    signedRevisionLength: signature.signedRevisionLength,
    appendedBytes: signature.appendedBytes,
  });
  const notes = await savedNotes(page, 1, saved);
  expect(notes.filter((a) => a.subtype !== 'Widget').map((a) => [a.subtype, a.contents, a.title])).toEqual([
    ['Highlight', 'Nota después de firmar', ''],
    ['Popup', 'Nota después de firmar', ''],
  ]);
  keepForQpdf(browserName, 'firmado.pdf', saved, { note: 'Nota después de firmar' });
});

test('CA10: the 1,000-page PDF gone through, searched and highlighted saves an annex under 64 KB', async ({
  page,
  browserName,
}) => {
  test.skip(!HAS_CORPUS, 'sin corpus');
  test.skip(browserName !== 'chromium', 'CA10 en la web: Chromium (tasks.md, «Reparto en Playwright»)');
  test.setTimeout(150_000);
  const original = new Uint8Array(readFileSync(THOUSAND_PAGES));
  await page.goto('/?harness');
  await openPainted(page, THOUSAND_PAGES);
  // Recorrido entero, a saltos de una vigésima parte del documento, hasta la última página.
  for (let k = 1; k <= 20; k++) {
    await viewer(page).evaluate((v, f) => (v.scrollTop = (v.scrollHeight - v.clientHeight) * f), k / 20);
    await page.waitForTimeout(150);
  }
  const last = await page.evaluate(() => (window as unknown as HarnessWindow).__harness.tabs()[0].page + 1);
  await waitPainted(page, last);
  // Una búsqueda que recorre todas las páginas.
  await searchBox(page).fill('caballero');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as HarnessWindow).__harness.search()?.done), {
      timeout: 60_000,
    })
    .toBe(true);
  expect(
    await page.evaluate(() => (window as unknown as HarnessWindow).__harness.search()!.count),
  ).toBeGreaterThan(100);
  await page.keyboard.press('Escape');
  // Un resaltado en la página que se ve.
  const current = await page.evaluate(
    () => (window as unknown as HarnessWindow).__harness.tabs()[0].page + 1,
  );
  await selectRun(page, page.locator(`[data-text-layer="${current}"] > span`).first());
  await page.keyboard.press('h');
  await expect(unsaved(page)).toBeVisible();
  const saved = await saveByUser(page);
  expect(startsWith(saved, original)).toBe(true);
  const annex = saved.length - original.length;
  recordFigure(browserName, 'ca10-anexo-mil-paginas', {
    original: original.length,
    saved: saved.length,
    annex,
  });
  expect(annex).toBeLessThan(64 * 1024);
  expect(await activeName(page)).toBe('pdf-cervantes-mil-paginas.pdf');
});

test('CA15: closing a tab with changes asks (×, Alt+W and middle click): Cancel keeps it, Do not save closes it and the file does not change, Save writes and closes; without changes there is no dialog; beforeunload only with changes', async ({
  page,
  browserName,
}) => {
  const original = new Uint8Array(readFileSync(TEXTO));
  const chromium = browserName === 'chromium';
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  const dialog = page.getByRole('alertdialog', { name: '¿Guardar los cambios de texto.pdf?' });
  const tabs = page.getByRole('tab');
  const annotate = async () => {
    await dragLine(page, 1, KNOWN_LINE);
    await page.keyboard.press('h');
    await expect(unsaved(page)).toBeVisible();
  };
  await page.goto('/?harness');

  // Sin cambios, cerrar no pregunta.
  await openPainted(page, TEXTO);
  await page.keyboard.press('Alt+W');
  await expect(tabs).toHaveCount(0);
  await expect(dialog).toHaveCount(0);

  // Con cambios: Alt+W y Cancelar (Esc), la × y Cancelar; la pestaña sigue, con su indicador.
  await openPainted(page, TEXTO);
  if (chromium)
    await page.evaluate(() => (window as unknown as HarnessWindow).__harness.useOpfs('texto.pdf'));
  await annotate();
  await page.keyboard.press('Alt+W');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Tienes anotaciones sin guardar. Si cierras sin guardar, se perderán.');
  await expect(dialog.getByRole('button')).toHaveText(['Guardar', 'No guardar', 'Cancelar']);
  await expect(dialog.getByRole('button', { name: 'Guardar', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Cerrar «texto.pdf»' }).click();
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tabs).toHaveCount(1);
  await expect(unsaved(page)).toBeVisible();

  // Clic central y No guardar: se cierra y el fichero no cambia.
  await tabs.first().click({ button: 'middle' });
  await dialog.getByRole('button', { name: 'No guardar' }).click();
  await expect(tabs).toHaveCount(0);
  if (chromium) expect(sha256((await opfsBytes(page, 'texto.pdf'))!)).toBe(sha256(original));
  expect(downloads).toEqual([]);

  // Guardar: escribe y cierra.
  await openPainted(page, TEXTO);
  if (chromium)
    await page.evaluate(() => (window as unknown as HarnessWindow).__harness.useOpfs('texto.pdf'));
  await annotate();
  await page.keyboard.press('Alt+W');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(tabs).toHaveCount(0);
  if (chromium) {
    const saved = (await opfsBytes(page, 'texto.pdf'))!;
    expect(startsWith(saved, original)).toBe(true);
    expect((await annotationsIn(saved))[0].map((a) => a.subtype)).toEqual(['Highlight']);
  } else await expect.poll(() => downloads).toEqual(['texto.pdf']);

  // beforeunload: con cambios, el navegador pregunta (y se queda); sin cambios, la página se cierra.
  // Además, en cada caso, si la app cancela el evento: es lo que hace preguntar al navegador.
  const prevented = () => {
    const event = new Event('beforeunload', { cancelable: true });
    dispatchEvent(event);
    return event.defaultPrevented;
  };
  await openPainted(page, TEXTO);
  await annotate();
  expect(await page.evaluate(prevented)).toBe(true);
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.type());
    void d.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  expect(page.isClosed()).toBe(false);
  await page.keyboard.press('Control+Z');
  await expect(unsaved(page)).toHaveCount(0);
  expect(await page.evaluate(prevented)).toBe(false);
  await page.close({ runBeforeUnload: true });
  if (browserName === 'webkit') {
    // En el WebKit de Playwright, cerrar con runBeforeUnload no cierra una página que no tiene ningún
    // manejador de beforeunload, como esta sin cambios: no pregunta y la deja abierta (CI de fa9d764 y
    // f4d3960; en una página nueva, igual). Se comprueba que no pregunta, y se cierra sin él.
    await page.waitForTimeout(1000);
    expect(asked).toEqual(['beforeunload']);
    await page.close();
  } else await expect.poll(() => page.isClosed()).toBe(true);
  expect(asked).toEqual(['beforeunload']);
});

test('CA14: a PDF with a password is saved encrypted with the same one: reopening asks for it and shows the annotation, pdf.js reads it with it; if the encryption cannot be kept nothing is written and the app says so', async ({
  page,
  tmp,
  browserName,
}) => {
  const path = join(FIXTURES, 'contrasena.pdf');
  const original = new Uint8Array(readFileSync(path));
  const line = 'Documento protegido con contraseña para las pruebas de Pdefinitive.';
  const unlock = async (file: string) => {
    await openPdf(page, file);
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Contraseña').fill(FIXTURE_PASSWORD);
    await dialog.getByLabel('Contraseña').press('Enter');
    await expect(dialog).toHaveCount(0);
    await waitPainted(page, 1);
  };
  await page.goto('/?harness');
  await unlock(path);
  await dragLine(page, 1, line);
  await page.keyboard.press('h');
  const saved = await saveByUser(page);
  expect(startsWith(saved, original)).toBe(true);

  // pdf.js: sin contraseña no abre; con ella, lee el resaltado.
  await expect(
    getDocument({ data: saved.slice(), standardFontDataUrl: PDFJS_FONTS }).promise,
  ).rejects.toMatchObject({
    name: 'PasswordException',
  });
  const task = getDocument({
    data: saved.slice(),
    password: FIXTURE_PASSWORD,
    standardFontDataUrl: PDFJS_FONTS,
  });
  try {
    const annotations = await (await (await task.promise).getPage(1)).getAnnotations();
    expect(annotations.map((a) => a.subtype)).toEqual(['Highlight']);
  } finally {
    await task.destroy();
  }

  // Si el cifrado no se puede conservar (gancho de pruebas), no se escribe nada y lo dice.
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await dragLine(page, 1, line);
  await page.keyboard.press('u');
  await expect(unsaved(page)).toBeVisible();
  await page.evaluate(() => (window as unknown as HarnessWindow).__harness.breakEncryption());
  await page.keyboard.press('Control+S');
  await expect(page.getByRole('alert')).toContainText('No se puede conservar la contraseña del documento');
  await expect(unsaved(page)).toBeVisible();
  if (browserName === 'chromium')
    expect(sha256((await opfsBytes(page, 'contrasena.pdf'))!)).toBe(sha256(saved));
  expect(downloads).toEqual([]);

  // Reabrir lo guardado pide la misma contraseña y muestra la anotación.
  const reopened = join(tmp, 'contrasena-guardado.pdf');
  writeFileSync(reopened, saved);
  await unlock(reopened);
  await expect.poll(() => engineKinds(page)).toEqual(['Highlight']);
});

test('CA14 with every usual encryption (RC4 of 40 and 128 bits, AES-128 and AES-256; with a user password or only an owner one): underline, note, save, close and reopen; the original intact, the same /Encrypt and /P, the same note in the app and in a new PDFium document', async ({
  page,
  tmp,
  browserName,
}) => {
  test.setTimeout(180_000);
  const NOTE = 'Año ñandú, prueba';
  /** Abre un fichero y, si la pide, escribe la contraseña de usuario. */
  const open = async (file: string, user: string) => {
    await openPdf(page, file);
    if (user) {
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Contraseña').fill(user);
      await dialog.getByLabel('Contraseña').press('Enter');
      await expect(dialog).toHaveCount(0);
    }
    await waitPainted(page, 1);
  };
  /** Selecciona el subrayado de una línea con un clic, cuando la página ya lo tiene entre las suyas:
   *  en WebKit, un clic justo después de marcar o de abrir llegaba antes que él (CI, fa9d764). */
  const selectMark = async (line: Locator) => {
    await expect
      .poll(() => page.evaluate(() => (window as unknown as HarnessWindow).__harness.pageAnnotations(0)))
      .toContain('Underline');
    await line.click();
    await expect(outline(page)).toHaveCount(1);
  };
  await page.goto('/?harness');
  for (const { name, user } of ENCRYPTED) {
    const original = new Uint8Array(readFileSync(join(FIXTURES, name)));
    await open(fixtureCopy(tmp, name), user);
    // Subrayar la línea, y la nota de ese subrayado: un clic lo selecciona y N abre su editor.
    const line = await dragLine(page, 1, PROTECTED_LINE);
    await page.keyboard.press('u');
    await expect(markBar(page)).toBeHidden();
    await expect.poll(async () => (await history(page))?.undo, name).toBe(1);
    await selectMark(line);
    await page.keyboard.press('n');
    await expect(noteField(page), name).toBeFocused();
    await page.keyboard.type(NOTE);
    await page.keyboard.press('Control+Enter');
    await expect(noteEditor(page)).toHaveCount(0);
    const saved = await saveByUser(page);

    expect(startsWith(saved, original), `${name}: el original, intacto`).toBe(true);
    expect(encryptionOf(saved), `${name}: el mismo /Encrypt y el mismo /P`).toEqual(encryptionOf(original));
    expect(containsPlain(saved.subarray(original.length), 'ñandú'), `${name}: la nota, cifrada`).toBe(false);
    expect(await engineNotes(page, saved, user), name).toContainEqual(['Underline', NOTE]);
    keepForQpdf(browserName, name, saved, { password: user, note: NOTE });

    // Cerrar y reabrir lo guardado: la misma nota, en su editor.
    await page.keyboard.press('Alt+W');
    const reopened = join(tmp, `guardado-${name}`);
    writeFileSync(reopened, saved);
    await open(reopened, user);
    await selectMark(textRun(page, 1, PROTECTED_LINE));
    await page.keyboard.press('n');
    await expect(noteField(page), name).toHaveValue(NOTE);
    await page.keyboard.press('Escape');
    await expect(noteEditor(page)).toHaveCount(0);
    await page.keyboard.press('Alt+W');
    await expect.poll(async () => await page.getByRole('tab').count()).toBe(0);
  }
});

test('CA17: with two tabs with unsaved changes the Worker is killed: both reopen with their annotations and the indicator, and Save writes them; a file changed outside opens as it is and the app says the changes could not be applied', async ({
  page,
  tmp,
  browserName,
}) => {
  const statuses = () =>
    page.evaluate(() => (window as unknown as HarnessWindow).__harness.tabs().map((t) => [t.name, t.status]));
  const crashWith = async (name: string) => {
    const busy = await page.evaluate(
      (n) => (window as unknown as HarnessWindow).__harness.tabs().find((t) => t.name === n)!.docId,
      name,
    );
    await page.evaluate((id) => (window as unknown as HarnessWindow).__harness.killWorker(id, 300), busy);
  };
  const select = (name: string) => page.getByRole('tab', { name, exact: true }).click();
  await page.goto('/?harness');

  // a.pdf: un resaltado y otro con su nota; b.pdf: un subrayado. c.pdf, sin cambios, está en curso al caer.
  await openPainted(page, fixtureCopy(tmp, 'texto.pdf', 'a.pdf'));
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  await dragLine(page, 1, LINE(2));
  await page.keyboard.press('n');
  await page.keyboard.type('Nota de a');
  await page.keyboard.press('Control+Enter');
  await expect(noteEditor(page)).toHaveCount(0);
  await openPainted(page, fixtureCopy(tmp, 'texto.pdf', 'b.pdf'));
  await dragLine(page, 1, LINE(3));
  await page.keyboard.press('u');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf', 'c.pdf'));
  await crashWith('c.pdf');
  await expect.poll(statuses, { timeout: 15_000 }).toEqual([
    ['a.pdf', 'open'],
    ['b.pdf', 'open'],
    ['c.pdf', 'failed'],
  ]);

  await select('a.pdf');
  await expect(unsaved(page)).toBeVisible();
  await expect.poll(() => engineKinds(page)).toEqual(['Highlight', 'Highlight']);
  expect(await history(page)).toEqual({ undo: 2, redo: 0 });
  const a = await savedNotes(page, 1, 'ctrl+s');
  expect(a.map((n) => [n.subtype, n.contents])).toEqual([
    ['Highlight', ''],
    ['Highlight', 'Nota de a'],
    ['Popup', 'Nota de a'],
  ]);
  await select('b.pdf');
  await expect(unsaved(page)).toBeVisible();
  await expect.poll(() => engineKinds(page)).toEqual(['Underline']);
  expect((await annotationsIn(await saveByUser(page)))[0].map((x) => x.subtype)).toEqual(['Underline']);

  // Cambiado fuera antes de la caída (Chromium, OPFS): se abre lo que hay, sin los cambios, y se avisa.
  if (browserName !== 'chromium') return;
  await openPainted(page, fixtureCopy(tmp, 'texto.pdf', 'd.pdf'));
  await page.evaluate(() => (window as unknown as HarnessWindow).__harness.useOpfs('d.pdf'));
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  const outside = [...readFileSync(TEXTO), ...new TextEncoder().encode('\n% cambiado fuera\n')];
  await page.evaluate(
    (bytes) => (window as unknown as HarnessWindow).__harness.writeOpfs('d.pdf', bytes),
    outside,
  );
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf', 'e.pdf'));
  await crashWith('e.pdf');
  // La pestaña en curso al caer tiene su propio aviso (F-06): hay dos alertas.
  await expect(page.getByRole('alert').filter({ hasText: 'Los cambios sin guardar' })).toHaveText(
    'Los cambios sin guardar de «d.pdf» no se han podido aplicar: el fichero cambió fuera de la app.',
    { timeout: 15_000 },
  );
  await select('d.pdf');
  await expect(unsaved(page)).toHaveCount(0);
  await expect.poll(() => engineKinds(page)).toEqual([]);
  expect(await history(page)).toEqual({ undo: 0, redo: 0 });
});

test('T-24: tramo 3 end to end: annotate, Save, a note and Save in the menu, Save as, close with changes and Save, reopen; every request is same-origin', async ({
  page,
  tmp,
  browserName,
  requests,
  baseURL,
}) => {
  const path = fixtureCopy(tmp, 'texto.pdf', 'recorrido.pdf');
  const original = new Uint8Array(readFileSync(path));
  const chromium = browserName === 'chromium';
  // Chromium escribe en un fichero del OPFS; Firefox descarga una copia en cada guardado.
  const downloads: import('@playwright/test').Download[] = [];
  page.on('download', (d) => downloads.push(d));
  const written = async (name: string, count: number): Promise<Uint8Array> => {
    if (chromium) return (await opfsBytes(page, name))!;
    await expect.poll(() => downloads.length).toBe(count);
    expect(downloads[count - 1].suggestedFilename()).toBe(name);
    return new Uint8Array(readFileSync((await downloads[count - 1].path())!));
  };
  const clean = () =>
    expect
      .poll(() => page.evaluate(() => (window as unknown as HarnessWindow).__harness.dirty()))
      .toBe(false);
  await page.goto('/?harness');
  await openPainted(page, path);
  if (chromium)
    await page.evaluate(() => (window as unknown as HarnessWindow).__harness.useOpfs('recorrido.pdf'));

  // Anotar y Guardar (Ctrl+S).
  await dragLine(page, 1, KNOWN_LINE);
  await page.keyboard.press('h');
  await expect(unsaved(page)).toBeVisible();
  await page.keyboard.press('Control+S');
  await clean();
  await expect(unsaved(page)).toHaveCount(0);
  const first = await written('recorrido.pdf', 1);
  expect(startsWith(first, original)).toBe(true);

  // Otro cambio (un resaltado con su nota) y Guardar del menú: lo nuevo va detrás de lo guardado.
  await dragLine(page, 1, LINE(2));
  await page.keyboard.press('n');
  await page.keyboard.type('Nota del recorrido');
  await page.keyboard.press('Control+Enter');
  await expect(noteEditor(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Menú' }).click();
  await menuItem(page, /^Guardar(?! como)/).click();
  await clean();
  const second = await written('recorrido.pdf', 2);
  expect(startsWith(second, first)).toBe(true);

  // Guardar como (Ctrl+Shift+S): en Chromium, otro fichero, y la pestaña pasa a él.
  const copyName = chromium ? 'recorrido-copia.pdf' : 'recorrido.pdf';
  if (chromium)
    await page.evaluate(() =>
      (window as unknown as HarnessWindow).__harness.saveAsTarget('recorrido-copia.pdf'),
    );
  await page.keyboard.press('Control+Shift+S');
  if (chromium) await expect(activeTab(page)).toHaveText('recorrido-copia.pdf');
  const third = await written(copyName, 3);
  expect((await annotationsIn(third))[0].map((a) => a.subtype)).toEqual(['Highlight', 'Highlight']);
  if (chromium) expect(sha256((await opfsBytes(page, 'recorrido.pdf'))!)).toBe(sha256(second));

  // Cerrar la pestaña con cambios: la pregunta, y Guardar escribe y cierra.
  await dragLine(page, 1, LINE(3));
  await page.keyboard.press('u');
  await expect(unsaved(page)).toBeVisible();
  await page.keyboard.press('Alt+W');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(`¿Guardar los cambios de ${copyName}?`);
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(0);
  const last = await written(copyName, 4);
  expect(startsWith(last, third)).toBe(true);

  // Reabrir lo guardado: las tres marcas; la nota, en /Contents con su Popup y sin /T.
  const reopened = join(tmp, 'reabierto.pdf');
  writeFileSync(reopened, last);
  await openPainted(page, reopened);
  await expect.poll(() => engineKinds(page)).toEqual(['Highlight', 'Highlight', 'Underline']);
  const notes = await savedNotes(page, 1, last);
  expect(notes.filter((n) => n.contents !== '').map((n) => [n.subtype, n.contents])).toEqual([
    ['Highlight', 'Nota del recorrido'],
    ['Popup', 'Nota del recorrido'],
  ]);
  for (const n of notes) expect(n.title).toBe('');

  // Toda petición del recorrido es del propio origen (la fixture lo comprueba también al final).
  const origin = new URL(baseURL!).origin;
  expect(requests.filter((u) => !/^(blob|data):/.test(u) && new URL(u).origin !== origin)).toEqual([]);
});
