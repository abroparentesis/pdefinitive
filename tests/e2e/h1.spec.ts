// T-37 (spec 001): recorrido de extremo a extremo de H1 (CA16), en Chromium, Firefox y WebKit.
// Pantalla vacía → soltar un PDF con contraseña y abrir otro por el diálogo → índice, miniatura y
// enlace interno → buscar → seleccionar y copiar → zum, giro e ir a página → cambiar de pestaña →
// tema oscuro e invertir → cerrar y recargar → reabrir desde recientes en su posición.
// CA14: cada acción de la tabla de atajos (`src/ui/shortcuts.ts`) se ejecuta aquí con el suyo, y el
// test falla si alguna se queda sin usar; las de la spec 002 (`H2_ACTIONS`), en anotar.spec.ts. CA15: el test de red (fixture `requests`) lo cubre entero.
import type { Page } from '@playwright/test';
import { ACTIONS, ariaCombo, combosOf, type Action } from '../../src/ui/shortcuts';
import { FIXTURE_PASSWORD } from '../../tools/generate-fixtures.mjs';
import {
  H2_ACTIONS,
  copied,
  dragAcross,
  dropFile,
  expect,
  fixtureCopy,
  pdfPage,
  scrollToPage,
  searchBox,
  searchCount,
  setZoom,
  tabState,
  test,
  textRun,
  viewer,
  waitPainted,
  watchClipboard,
  written,
  zoomButton,
} from './base';

test.use({ viewport: { width: 1100, height: 800 } });

const LIGHT_SURFACE = 'rgb(255, 255, 255)';
const DARK_SURFACE = 'rgb(34, 35, 38)'; // #222326
const PROTECTED_LINE = 'Documento protegido con contraseña para las pruebas de Pdefinitive.';

const barColor = (page: Page) =>
  page.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor);

/** Un píxel de la esquina de la página `n`, tal como está en su lienzo (fondo de la página). */
const cornerPixel = (page: Page, n: number) =>
  pdfPage(page, n)
    .locator('canvas.base')
    .evaluate((c: HTMLCanvasElement) => Array.from(c.getContext('2d')!.getImageData(4, 4, 1, 1).data));

/** La página `n` queda arriba de la vista (± 1 px). */
async function expectAtTop(page: Page, n: number): Promise<void> {
  await waitPainted(page, n);
  const top = await pdfPage(page, n).evaluate((el: HTMLElement) => el.offsetTop);
  await expect
    .poll(async () => Math.abs((await viewer(page).evaluate((v) => v.scrollTop)) - top))
    .toBeLessThanOrEqual(1);
}

test('H1, web (CA16): empty screen, drop with password and dialog, index, thumbnail, link, search, copy, zoom, rotation, go to page, tabs, dark theme and invert, close, reload, recents at their position', async ({
  page,
  context,
  browserName,
  tmp,
}) => {
  const pressed = new Set<Action>();
  /** Pulsa el atajo web de una acción, tal como está en la tabla. «Plus» (el + en
   *  aria-keyshortcuts) no es un nombre de tecla de Playwright: con el +, la otra combinación (=). */
  const press = (action: Action) => {
    const combo = combosOf(action, 'web').find((c) => c.key !== '+')!;
    pressed.add(action);
    return page.keyboard.press(ariaCombo(combo));
  };
  const locked = fixtureCopy(tmp, 'contrasena.pdf');
  const indice = fixtureCopy(tmp, 'indice.pdf');
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await watchClipboard(page);
  await page.emulateMedia({ colorScheme: 'light' });

  // 1. Pantalla vacía.
  await page.goto('/');
  await expect(page.getByText('Suelta aquí un PDF')).toBeVisible();
  await expect.poll(async () => (await tabState(page)).names).toEqual([]);
  expect(await barColor(page)).toBe(LIGHT_SURFACE);

  // 2. Soltar el PDF con contraseña, y la contraseña; después, otro por el diálogo (Ctrl+O).
  await dropFile(page, locked);
  const password = page.getByRole('dialog');
  await password.getByLabel('Contraseña').fill(FIXTURE_PASSWORD);
  await password.getByLabel('Contraseña').press('Enter');
  await expect(password).toHaveCount(0);
  await waitPainted(page, 1);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press('open')]);
  await chooser.setFiles(indice);
  // Hasta que no está la pestaña nueva, la página 1 pintada es la del otro PDF.
  await expect
    .poll(() => tabState(page))
    .toEqual({ names: ['contrasena.pdf', 'indice.pdf'], active: 'indice.pdf' });
  await waitPainted(page, 1);

  // 3. Miniatura, índice y enlace interno, en indice.pdf.
  const panel = page.getByRole('complementary', { name: 'Panel lateral' });
  await press('togglePanel');
  await expect(panel).toBeVisible();
  await panel.locator('[data-thumb="5"]').click();
  await expectAtTop(page, 5);
  await expect(panel.locator('[data-thumb="5"]')).toHaveAttribute('aria-current', 'page');
  await panel.getByRole('radio', { name: 'Índice' }).check();
  const item = (name: string) => panel.getByRole('treeitem', { name, exact: true });
  await item('Capítulo 1').getByRole('button', { name: 'Desplegar' }).click();
  await item('1.2').getByRole('button', { name: '1.2', exact: true }).click();
  await expectAtTop(page, 4);
  await press('togglePanel');
  await expect(panel).toHaveCount(0);
  await viewer(page).evaluate((v) => (v.scrollTop = 0));
  await waitPainted(page, 1);
  await pdfPage(page, 1).getByRole('button', { name: 'Ir a la página 12' }).click();
  await expectAtTop(page, 12);

  // 4. Buscar, en el PDF con contraseña: la ñ es una letra propia; Enter y Shift+Enter recorren las
  //    coincidencias con vuelta al principio; Esc lo quita todo.
  await press('previousTab');
  await expect.poll(async () => (await tabState(page)).active).toBe('contrasena.pdf');
  await waitPainted(page, 1);
  await press('find');
  await expect(searchBox(page)).toBeFocused();
  await page.keyboard.type('contrasena');
  await expect(searchCount(page)).toHaveText('Sin coincidencias');
  await searchBox(page).fill('contraseña');
  await expect(searchCount(page)).toHaveText('1 de 2');
  await expect(pdfPage(page, 1).locator('[data-match="current"]')).toHaveCount(1);
  await press('findNext');
  await expect(searchCount(page)).toHaveText('2 de 2');
  await press('findNext');
  await expect(searchCount(page)).toHaveText('1 de 2');
  await press('findPrevious');
  await expect(searchCount(page)).toHaveText('2 de 2');
  await press('closeFind');
  await expect(searchBox(page)).toHaveValue('');
  await expect(page.locator('[data-match]')).toHaveCount(0);

  // 5. Seleccionar arrastrando y copiar, con Ctrl+C y con «Copiar».
  await viewer(page).evaluate((v) => (v.scrollTop = 0));
  await waitPainted(page, 1);
  const line = textRun(page, 1, PROTECTED_LINE);
  await expect(line).toHaveCount(1);
  await dragAcross(page, line, line);
  await press('copy');
  await expect.poll(() => copied(page)).toBe(PROTECTED_LINE);
  const pill = page.getByRole('button', { name: 'Copiar' });
  await pill.click();
  await expect.poll(() => written(page)).toBe(PROTECTED_LINE);
  if (browserName === 'chromium')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PROTECTED_LINE);
  const box = (await pdfPage(page, 1).boundingBox())!;
  const lineBox = (await line.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.94, lineBox.y + lineBox.height / 2);
  await expect(pill).toBeHidden();

  // 6. Zum (lista y teclado), giro e ir a página.
  await setZoom(page, '150 %');
  await expect(zoomButton(page)).toHaveText('150 %');
  await viewer(page).focus();
  await press('zoomIn');
  await expect(zoomButton(page)).not.toHaveText('150 %');
  await press('zoomOut');
  await expect(zoomButton(page)).toHaveText('150 %');
  await press('rotateRight');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '90');
  await press('rotateLeft');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '0');
  await press('rotateRight');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '90');
  await press('goToPage');
  const goTo = page.getByRole('dialog', { name: 'Ir a página' });
  await goTo.getByRole('textbox', { name: 'Número de página' }).fill('2');
  await goTo.getByRole('textbox', { name: 'Número de página' }).press('Enter');
  await expectAtTop(page, 2);

  // 7. Cambiar de pestaña: cada una conserva su página, su zum y su giro.
  await press('nextTab');
  await expect.poll(async () => (await tabState(page)).active).toBe('indice.pdf');
  await expect(zoomButton(page)).toHaveText('Ancho');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '0');
  await expectAtTop(page, 12);
  const top = await scrollToPage(page, 7, 25);
  await press('previousTab');
  await expect.poll(async () => (await tabState(page)).active).toBe('contrasena.pdf');
  await expect(zoomButton(page)).toHaveText('150 %');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '90');
  await expectAtTop(page, 2);

  // 8. Tema oscuro (cambia la barra, no las páginas) e invertir (oscurece la página, no el tema).
  await viewer(page).focus();
  expect(await cornerPixel(page, 2)).toEqual([255, 255, 255, 255]);
  await press('toggleTheme');
  await expect.poll(() => barColor(page)).toBe(DARK_SURFACE);
  expect(await cornerPixel(page, 2)).toEqual([255, 255, 255, 255]);
  await press('invertPages');
  await expect(pdfPage(page, 2)).toHaveAttribute('data-inverted', '');
  expect(await cornerPixel(page, 2)).toEqual([0, 0, 0, 255]);
  expect(await barColor(page)).toBe(DARK_SURFACE);

  // 9. Cerrar las dos pestañas y recargar: el tema y la inversión siguen.
  await press('closeTab');
  await expect.poll(async () => (await tabState(page)).active).toBe('indice.pdf');
  await press('closeTab');
  await expect.poll(async () => (await tabState(page)).names).toEqual([]);
  const recent = page.getByRole('list', { name: 'Recientes' }).getByRole('button');
  await expect(recent.filter({ hasText: 'indice.pdf' })).toContainText('pág. 7 de 12');
  await page.reload();
  await expect(recent.filter({ hasText: 'indice.pdf' })).toContainText('pág. 7 de 12');
  await expect(recent.filter({ hasText: 'contrasena.pdf' })).toHaveCount(1);
  expect(await barColor(page)).toBe(DARK_SURFACE);

  // 10. Reabrir desde recientes (en la web, por el diálogo): en su posición, invertido.
  const [again] = await Promise.all([
    page.waitForEvent('filechooser'),
    recent.filter({ hasText: 'indice.pdf' }).click(),
  ]);
  await again.setFiles(indice);
  await waitPainted(page, 7);
  await expect
    .poll(async () => Math.abs((await viewer(page).evaluate((v) => v.scrollTop)) - top))
    .toBeLessThanOrEqual(1);
  await expect(pdfPage(page, 7)).toHaveAttribute('data-inverted', '');

  // CA14: ninguna acción de la tabla (salvo las de H2) se ha quedado sin su atajo.
  expect([...pressed].sort()).toEqual(ACTIONS.filter((a) => !H2_ACTIONS.includes(a)).sort());
});
