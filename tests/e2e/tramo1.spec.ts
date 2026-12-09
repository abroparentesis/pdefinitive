// T-15 (spec 001): recorrido de extremo a extremo del tramo 1 en la web. Pantalla vacía → diálogo →
// soltar → contraseña → pestañas → recargar → recientes con su posición. Los atajos salen de la
// tabla (`src/ui/shortcuts.ts`), no escritos a mano (CA14 en lo que toca al tramo). El test de red
// (fixture `requests`) lo cubre entero (CA15).
import { type Page } from '@playwright/test';
import { ariaCombo, combosOf, type Action } from '../../src/ui/shortcuts';
import { FIXTURE_PASSWORD } from '../../tools/generate-fixtures.mjs';
import {
  dropFile,
  expect,
  fixtureCopy,
  scrollToPage,
  storedPage,
  tabState,
  test,
  viewer,
  waitPainted,
} from './base';

/** Pulsa el atajo web de una acción, tal como está en la tabla (`aria-keyshortcuts` usa los mismos
 *  nombres de tecla que Playwright). */
const press = (page: Page, action: Action) => page.keyboard.press(ariaCombo(combosOf(action, 'web')[0]));

test('tramo 1, web: empty screen, dialog, drop, password, tabs, reload, recents at their position', async ({
  page,
  tmp,
}) => {
  const file = fixtureCopy(tmp, 'varias-paginas.pdf');
  const locked = fixtureCopy(tmp, 'contrasena.pdf');

  // 1. Pantalla vacía.
  await page.goto('/');
  await expect(page.getByText('Suelta aquí un PDF')).toBeVisible();
  expect((await tabState(page)).names).toEqual([]);

  // 2. Diálogo, con el atajo de abrir.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press(page, 'open')]);
  await chooser.setFiles(file);
  await waitPainted(page, 1);
  await expect(viewer(page)).toBeFocused();

  // 3. Soltar el PDF con contraseña, y 4. la contraseña.
  await dropFile(page, locked);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Contraseña').fill(FIXTURE_PASSWORD);
  await dialog.getByLabel('Contraseña').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('contrasena.pdf');
  await waitPainted(page, 1);

  // 5. Pestañas, con sus atajos: cada una conserva su página.
  await press(page, 'previousTab');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('varias-paginas.pdf');
  const top = await scrollToPage(page, 3, 25);
  await press(page, 'nextTab');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('contrasena.pdf');
  await press(page, 'nextTab');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('varias-paginas.pdf');
  await expect
    .poll(async () => Math.abs((await viewer(page).evaluate((v) => v.scrollTop)) - top))
    .toBeLessThanOrEqual(1);
  await press(page, 'closeTab');
  await press(page, 'closeTab');
  expect((await tabState(page)).names).toEqual([]);
  const recent = page.getByRole('list', { name: 'Recientes' }).getByRole('button');
  await expect(recent.filter({ hasText: 'varias-paginas.pdf' })).toContainText('pág. 3 de 12');
  await expect.poll(() => storedPage(page, 'varias-paginas.pdf')).toBe(2); // ya en IndexedDB

  // 6. Recargar: recientes, el último abierto primero, con su página.
  await page.reload();
  await expect(recent.first()).toContainText('contrasena.pdf');
  await expect(recent.nth(1)).toContainText('varias-paginas.pdf');
  await expect(recent.nth(1)).toContainText('pág. 3 de 12');

  // 7. Reabrir desde recientes: en la web, por el diálogo, y vuelve a su posición.
  const [again] = await Promise.all([page.waitForEvent('filechooser'), recent.nth(1).click()]);
  await again.setFiles(file);
  await waitPainted(page, 3);
  await expect
    .poll(async () => Math.abs((await viewer(page).evaluate((v) => v.scrollTop)) - top))
    .toBeLessThanOrEqual(1);
});
