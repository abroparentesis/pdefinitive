// T-13 y T-27 (spec 001): recientes y posición. CA12 en la web, con el zum.
import { type Page } from '@playwright/test';
import {
  expect,
  fixtureCopy,
  openPainted,
  openPdf,
  scrollToPage,
  setZoom,
  storedPage,
  tabState,
  test,
  viewer,
  waitPainted,
  zoomButton,
  type HarnessWindow,
} from './base';

const savedPosition = (page: Page) =>
  page.evaluate(() => (window as unknown as HarnessWindow).__harness.savedPosition());

const scrollTop = (page: Page) => viewer(page).evaluate((v) => v.scrollTop);

test('CA12: page 3, close the tab and reload: first in recents, and it reopens on page 3', async ({
  page,
  tmp,
}) => {
  const file = fixtureCopy(tmp, 'varias-paginas.pdf');
  const other = fixtureCopy(tmp, 'varias-paginas.pdf', 'otro.pdf');
  await page.goto('/');
  await openPainted(page, other);
  await openPainted(page, file);
  const top = await scrollToPage(page, 3, 40);
  await waitPainted(page, 3);
  await page.keyboard.press('Alt+W');
  await page.keyboard.press('Alt+W');
  // Antes de recargar, lo guardado ha llegado a IndexedDB (la escritura es asíncrona).
  await expect.poll(() => storedPage(page, 'varias-paginas.pdf')).toBe(2);
  await page.reload();

  // Pantalla vacía: el fixture, el primero de recientes, con su página.
  const recent = page.getByRole('list', { name: 'Recientes' }).getByRole('button');
  await expect(recent.first()).toContainText('varias-paginas.pdf');
  await expect(recent.first()).toContainText('pág. 3 de 12');
  await expect(recent.nth(1)).toContainText('otro.pdf');

  // En la web, un reciente abre el diálogo; al elegir ese documento vuelve a su posición.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), recent.first().click()]);
  await chooser.setFiles(file);
  await waitPainted(page, 3);
  await expect.poll(async () => Math.abs((await scrollTop(page)) - top)).toBeLessThanOrEqual(1);
  await expect(viewer(page)).toBeFocused(); // al abrir, el foco va al área de lectura

  // El menú también lista los recientes.
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.getByRole('menuitem', { name: 'Recientes' }).click();
  await expect(page.getByRole('menuitem', { name: /varias-paginas\.pdf/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /otro\.pdf/ })).toBeVisible();
});

test('CA12: page 3 at 150 %, close and reload: it reopens on page 3 at 150 %', async ({ page, tmp }) => {
  const file = fixtureCopy(tmp, 'varias-paginas.pdf');
  await page.goto('/?harness');
  await openPainted(page, file);
  await setZoom(page, '150 %');
  const top = await scrollToPage(page, 3, 40);
  await waitPainted(page, 3);
  await expect.poll(async () => (await savedPosition(page))?.zoom).toEqual({ mode: 'percent', percent: 150 });
  await page.keyboard.press('Alt+W');
  await expect.poll(() => storedPage(page, 'varias-paginas.pdf')).toBe(2);
  await page.reload();

  const recent = page.getByRole('list', { name: 'Recientes' }).getByRole('button');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), recent.first().click()]);
  await chooser.setFiles(file);
  await waitPainted(page, 3);
  await expect(zoomButton(page)).toHaveText('150 %');
  await expect.poll(async () => Math.abs((await scrollTop(page)) - top)).toBeLessThanOrEqual(1);
  // A 150 %, la página A4 mide 595,28 × 2 px CSS de ancho.
  const width = await page.locator('[data-page="3"]').evaluate((el) => el.getBoundingClientRect().width);
  expect(Math.abs(width - 595.28 * 2)).toBeLessThanOrEqual(1);
});

test('CA12: without closing anything, the saved position follows scroll stops and page hiding', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  await openPdf(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  await waitPainted(page, 1);

  // Al dejar de desplazarse (500 ms).
  await scrollToPage(page, 4, 10);
  await expect.poll(async () => (await savedPosition(page))?.page, { timeout: 3000 }).toBe(3);

  // Al ocultarse la pestaña del navegador: en el acto, sin esperar al retardo.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.viewer')!.scrollTop = 0;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(async () => (await savedPosition(page))?.page, { timeout: 300 }).toBe(0);
});

test('CA12: in a narrow window (zoom follows the width) the position survives reopening and resizing', async ({
  page,
  tmp,
}) => {
  // Por debajo de ~1.240 px, «ajustar al ancho» no llega al tope del 150 %: el alto de las páginas
  // depende del ancho, y la barra de desplazamiento que aparece al abrir ya lo cambia.
  await page.setViewportSize({ width: 700, height: 700 });
  const file = fixtureCopy(tmp, 'varias-paginas.pdf');
  const placeOf = (number: number) =>
    page.evaluate((number) => {
      const v = document.querySelector<HTMLElement>('.viewer')!;
      const p = document.querySelector<HTMLElement>(`[data-page="${number}"]`)!;
      return (v.scrollTop - p.offsetTop) / p.offsetHeight;
    }, number);
  await page.goto('/');
  await openPainted(page, file);
  await scrollToPage(page, 5, 120);
  const fraction = await placeOf(5);
  await page.keyboard.press('Alt+W');
  await expect.poll(() => storedPage(page, 'varias-paginas.pdf')).toBe(4);

  const recent = page.getByRole('list', { name: 'Recientes' }).getByRole('button').first();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), recent.click()]);
  await chooser.setFiles(file);
  await waitPainted(page, 5);
  await expect.poll(async () => Math.abs((await placeOf(5)) - fraction)).toBeLessThan(0.005);

  await page.setViewportSize({ width: 560, height: 700 });
  await expect.poll(async () => Math.abs((await placeOf(5)) - fraction)).toBeLessThan(0.005);
});

test('CA12: corrupt data in storage does not stop the app from starting', async ({ page, tmp }) => {
  await page.goto('/');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('pdefinitive', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('data');
        request.onsuccess = () => {
          const tx = request.result.transaction('data', 'readwrite');
          tx.objectStore('data').put('{ esto no es json', 'recent');
          tx.objectStore('data').put({ version: 99, theme: 7 }, 'settings');
          tx.oncomplete = () => resolve();
        };
      }),
  );
  await page.reload();
  await expect(page.getByText('Suelta aquí un PDF')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recientes' })).toHaveCount(0);
  await openPdf(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  await waitPainted(page, 1);
  expect((await tabState(page)).names).toEqual(['varias-paginas.pdf']);
});
