// CA8 (F-04): buscar sin mayúsculas ni acentos, con la ñ propia, por tramos y sin congelar la
// interfaz. Fixture: `texto.pdf` (tools/generate-fixtures.mjs, `TEXT_COUNTS`).
import { join } from 'node:path';
import { TEXT_COUNTS } from '../../tools/generate-fixtures.mjs';
import {
  FIXTURES,
  HAS_CORPUS,
  THOUSAND_PAGES,
  expect,
  openPainted,
  pdfPage,
  recordFigure,
  searchBox,
  searchCount,
  test,
  TIMING,
  viewer,
  type HarnessWindow,
} from './base';

const TEXTO = join(FIXTURES, 'texto.pdf');

test('CA8: Ctrl+F and «busqueda» find every form; Enter, Shift+Enter, F3 wrap round; Esc clears it all', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  await page.keyboard.press('Control+F');
  await expect(searchBox(page)).toBeFocused();
  await page.keyboard.type('busqueda');
  await expect(searchCount(page)).toHaveText(`1 de ${TEXT_COUNTS.busqueda}`);
  // Las de la página a la vista, resaltadas: seis en la página 1, una de ellas la actual.
  const page1 = pdfPage(page, 1);
  await expect(page1.locator('[data-match="current"]')).not.toHaveCount(0);
  expect(await page1.locator('[data-match]').count()).toBeGreaterThanOrEqual(6);
  // Naranja la actual y amarillo las demás, que se distinguen por luminosidad.
  const colors = await page1.evaluate((el) => {
    const of = (selector: string) => getComputedStyle(el.querySelector(selector)!).backgroundColor;
    return { current: of('[data-match="current"]'), other: of('[data-match=""]') };
  });
  expect(colors.current).not.toBe(colors.other);

  // Enter recorre hasta la última (página 3) y vuelve a la primera; Shift+Enter, al revés.
  for (let k = 2; k <= TEXT_COUNTS.busqueda; k++) await page.keyboard.press('Enter');
  await expect(searchCount(page)).toHaveText(`${TEXT_COUNTS.busqueda} de ${TEXT_COUNTS.busqueda}`);
  await expect(pdfPage(page, 3).locator('[data-match="current"]')).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(searchCount(page)).toHaveText(`1 de ${TEXT_COUNTS.busqueda}`);
  await expect(page1.locator('[data-match="current"]')).toBeInViewport();
  await page.keyboard.press('Shift+Enter');
  await expect(searchCount(page)).toHaveText(`${TEXT_COUNTS.busqueda} de ${TEXT_COUNTS.busqueda}`);
  // F3 y Shift+F3, también con el foco en el área de lectura.
  await viewer(page).focus();
  await page.keyboard.press('F3');
  await expect(searchCount(page)).toHaveText(`1 de ${TEXT_COUNTS.busqueda}`);
  await page.keyboard.press('Shift+F3');
  await expect(searchCount(page)).toHaveText(`${TEXT_COUNTS.busqueda} de ${TEXT_COUNTS.busqueda}`);

  // «año» encuentra «año» y «AÑO»; «ano», ninguna (la ñ es una letra propia).
  await page.keyboard.press('Control+F');
  await page.keyboard.type('año');
  await expect(searchCount(page)).toHaveText(`1 de ${TEXT_COUNTS.año}`);
  await searchBox(page).fill('AÑO');
  await expect(searchCount(page)).toHaveText(`1 de ${TEXT_COUNTS.año}`);
  await searchBox(page).fill('ano');
  await expect(searchCount(page)).toHaveText('Sin coincidencias');
  await expect(page.locator('[data-match]')).toHaveCount(0);
  await searchBox(page).fill('pinguino');
  await expect(searchCount(page)).toHaveText(`1 de ${TEXT_COUNTS.pinguino}`);

  // Esc lo quita todo y devuelve el foco a la lectura.
  await searchBox(page).press('Escape');
  await expect(searchBox(page)).toHaveValue('');
  await expect(page.locator('[data-match]')).toHaveCount(0);
  await expect(searchCount(page)).toHaveCount(0);
  await expect(viewer(page)).toBeFocused();
});

test('CA8: a PDF without text gives «Sin coincidencias»; each tab keeps its search (F-06)', async ({
  page,
}) => {
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  await page.keyboard.press('Control+F');
  await page.keyboard.type('año');
  await expect(searchCount(page)).toHaveText(`1 de ${TEXT_COUNTS.año}`);
  await page.keyboard.press('Enter');
  await expect(searchCount(page)).toHaveText(`2 de ${TEXT_COUNTS.año}`);

  await openPainted(page, join(FIXTURES, 'sin-texto.pdf'));
  await expect(searchBox(page)).toHaveValue('');
  await page.keyboard.press('Control+F');
  await page.keyboard.type('a');
  await expect(searchCount(page)).toHaveText('Sin coincidencias');

  await page.getByRole('tab', { name: 'texto.pdf', exact: true }).click();
  await expect(searchBox(page)).toHaveValue('año');
  await expect(searchCount(page)).toHaveText(`2 de ${TEXT_COUNTS.año}`);
  await expect(pdfPage(page, 1).locator('[data-match="current"]')).toHaveCount(1);
  await page.getByRole('tab', { name: 'sin-texto.pdf', exact: true }).click();
  await expect(searchBox(page)).toHaveValue('a');
});

test(
  'CA8 (smoke): in the 1,000-page PDF the first result shows in under 2 s and no frame gap passes 200 ms',
  TIMING,
  async ({ page, browserName }) => {
    test.skip(!HAS_CORPUS, 'sin corpus');
    test.setTimeout(90_000);
    await page.goto('/?harness');
    await openPainted(page, THOUSAND_PAGES);
    await page.keyboard.press('Control+F');
    await page.keyboard.type('dulcinea'); // primera aparición en la página 65: tres tramos
    // Huecos entre fotogramas desde el último carácter tecleado hasta que termina la búsqueda.
    await page.evaluate(() => {
      const w = window as unknown as { __gaps: number[]; __gapsStop: boolean };
      w.__gaps = [];
      w.__gapsStop = false;
      let last = performance.now();
      const frame = (now: number) => {
        w.__gaps.push(now - last);
        last = now;
        if (!w.__gapsStop) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    const t0 = Date.now();
    await expect(searchCount(page)).toHaveText(/^1 de \d+$/, { timeout: 10_000 });
    const firstMs = Date.now() - t0;
    await page.waitForFunction(
      () => (window as unknown as HarnessWindow).__harness.search()?.done === true,
      null,
      { timeout: 60_000 },
    );
    const totalMs = Date.now() - t0;
    const { gaps, count } = await page.evaluate(() => {
      const w = window as unknown as { __gaps: number[]; __gapsStop: boolean } & HarnessWindow;
      w.__gapsStop = true;
      return { gaps: w.__gaps, count: w.__harness.search()!.count };
    });
    const maxGap = Math.max(...gaps.slice(1));
    recordFigure(browserName, 'ca8-busqueda-mil-paginas', {
      firstMs,
      totalMs,
      maxGapMs: Math.round(maxGap),
      count,
    });
    expect(count).toBeGreaterThanOrEqual(18);
    expect(firstMs).toBeLessThan(2000);
    expect(maxGap).toBeLessThanOrEqual(200);
    // La actual está en la página 65, a la vista.
    await expect(pdfPage(page, 65).locator('[data-match="current"]')).toBeInViewport();
  },
);
