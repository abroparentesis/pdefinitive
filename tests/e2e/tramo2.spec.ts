// T-27 (spec 001): recorrido de extremo a extremo del tramo 2 en la web. Zum (lista, escrito y
// teclado), giro, ir a página, panel lateral (miniatura e índice), enlaces y, al volver a una
// pestaña, su zum y su giro. Los atajos salen de la tabla (`src/ui/shortcuts.ts`). El test de red
// (fixture `requests`) lo cubre entero.
import { type Page } from '@playwright/test';
import { ariaCombo, combosOf, type Action } from '../../src/ui/shortcuts';
import {
  clickLink,
  expect,
  fixtureCopy,
  openPainted,
  pdfPage,
  setZoom,
  tabState,
  test,
  viewState,
  viewer,
  waitPainted,
  zoomButton,
} from './base';

test.use({ viewport: { width: 1100, height: 800 } });

/** Pulsa el atajo web de una acción, tal como está en la tabla. */
const press = (page: Page, action: Action) => page.keyboard.press(ariaCombo(combosOf(action, 'web')[0]));

/** La página `n` queda arriba de la vista (± 1 px). */
async function expectAtTop(page: Page, n: number): Promise<void> {
  await waitPainted(page, n);
  const top = await pdfPage(page, n).evaluate((el: HTMLElement) => el.offsetTop);
  await expect.poll(async () => Math.abs((await viewState(page)).scrollTop - top)).toBeLessThanOrEqual(1);
}

test('tramo 2, web: zoom, rotation, go to page, side panel (thumbnail and index), links, per-tab view', async ({
  page,
  context,
  tmp,
}) => {
  await page.goto('/');
  await openPainted(page, fixtureCopy(tmp, 'indice.pdf'));
  const panel = page.getByRole('complementary', { name: 'Panel lateral' });

  // Zum: se abre ajustado al ancho; la lista, un valor escrito y el teclado.
  await expect(zoomButton(page)).toHaveText('Ancho');
  await setZoom(page, '150 %');
  await expect(zoomButton(page)).toHaveText('150 %');
  await setZoom(page, { typed: '110' });
  await expect(zoomButton(page)).toHaveText('110 %');
  await viewer(page).focus();
  await page.keyboard.press('Control+Minus'); // zoomOut (la tabla da «Control+-»)
  await expect(zoomButton(page)).toHaveText('100 %');

  // Giro: a la derecha y de vuelta a la izquierda.
  await press(page, 'rotateRight');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '90');
  await press(page, 'rotateLeft');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '0');

  // Ir a página.
  await press(page, 'goToPage');
  const goTo = page.getByRole('dialog', { name: 'Ir a página' });
  await goTo.getByRole('textbox', { name: 'Número de página' }).fill('7');
  await goTo.getByRole('textbox', { name: 'Número de página' }).press('Enter');
  await expectAtTop(page, 7);

  // Panel: miniaturas, con la actual marcada; un clic en la 2 lleva a ella.
  await press(page, 'togglePanel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-thumb="7"]')).toHaveAttribute('aria-current', 'page');
  const list = panel.locator('.thumbs');
  await list.evaluate((el) => (el.scrollTop = 0));
  await panel.locator('[data-thumb="2"]').click();
  await expectAtTop(page, 2);
  await expect(panel.locator('[data-thumb="2"]')).toHaveAttribute('aria-current', 'page');

  // Índice: «1.1.1», dos niveles por debajo de «Capítulo 1», lleva a la página 3.
  await panel.getByRole('radio', { name: 'Índice' }).check();
  const item = (name: string) => panel.getByRole('treeitem', { name, exact: true });
  await item('Capítulo 1').getByRole('button', { name: 'Desplegar' }).click();
  await item('1.1').getByRole('button', { name: 'Desplegar' }).click();
  await item('1.1.1').getByRole('button', { name: '1.1.1', exact: true }).click();
  await expectAtTop(page, 3);

  // Otro documento, en otra pestaña: el panel sigue en Índice, que dice que no hay; se pliega.
  await openPainted(page, fixtureCopy(tmp, 'enlaces.pdf'));
  await expect(panel.getByText('Este documento no tiene índice.')).toBeVisible();
  await viewer(page).focus();
  await press(page, 'togglePanel');
  await expect(panel).toHaveCount(0);

  // Enlaces: uno interno con destino con nombre; uno https pide confirmación y se cancela; uno
  // file: no hace nada.
  await setZoom(page, '100 %');
  await waitPainted(page, 1);
  await clickLink(page, 1);
  await expectAtTop(page, 4);
  await viewer(page).evaluate((v) => (v.scrollTop = 0));
  await waitPainted(page, 1);
  const popups: Page[] = [];
  context.on('page', (p) => popups.push(p));
  await clickLink(page, 2);
  const confirmation = page.getByRole('alertdialog', { name: '¿Abrir este enlace?' });
  await expect(confirmation).toContainText('https://example.org/ruta?x=1');
  await confirmation.getByRole('button', { name: 'Cancelar' }).click();
  await expect(confirmation).toBeHidden();
  await clickLink(page, 4);
  await page.waitForTimeout(200);
  await expect(confirmation).toHaveCount(0);
  expect(popups).toHaveLength(0);

  // De vuelta a la primera pestaña: su zum y su giro.
  await press(page, 'previousTab');
  expect((await tabState(page)).active).toBe('indice.pdf');
  await expect(zoomButton(page)).toHaveText('100 %');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '0');
  await expectAtTop(page, 3);
});
