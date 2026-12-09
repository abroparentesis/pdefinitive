// CA13 (F-08): tema Sistema | Claro | Oscuro e invertir páginas, por menú y por atajo, guardados en
// los ajustes.
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { FIXTURES, expect, openPainted, pdfPage, searchBox, test, viewer } from './base';

const TEXTO = join(FIXTURES, 'texto.pdf');
const LIGHT_SURFACE = 'rgb(255, 255, 255)';
const DARK_SURFACE = 'rgb(34, 35, 38)'; // #222326

const barColor = (page: Page) =>
  page.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor);

/** Un píxel de la esquina superior izquierda de la página 1, tal como está en su lienzo. */
const cornerPixel = (page: Page) =>
  pdfPage(page, 1)
    .locator('canvas.base')
    .evaluate((c: HTMLCanvasElement) => Array.from(c.getContext('2d')!.getImageData(4, 4, 1, 1).data));

async function chooseTheme(page: Page, name: 'Sistema' | 'Claro' | 'Oscuro'): Promise<void> {
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.getByRole('menuitemradio', { name }).click();
  await expect(page.getByRole('menuitemradio', { name })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Menú' })).toBeHidden();
}

test('CA13: dark changes the bar, panel and menu but not the pages; invert darkens the page but not the theme; System follows the OS; all of it survives a reload', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  expect(await barColor(page)).toBe(LIGHT_SURFACE);
  expect(await cornerPixel(page)).toEqual([255, 255, 255, 255]);

  // Oscuro: la barra, el panel y el menú cambian; la página, no.
  await chooseTheme(page, 'Oscuro');
  await expect.poll(() => barColor(page)).toBe(DARK_SURFACE);
  await page.keyboard.press('F4');
  const panel = page.getByRole('complementary', { name: 'Panel lateral' });
  expect(await panel.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(DARK_SURFACE);
  await page.getByRole('button', { name: 'Menú' }).click();
  const menu = page.getByRole('menu', { name: 'Menú' });
  await expect(menu).toBeVisible();
  expect(await menu.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(DARK_SURFACE);
  await page.keyboard.press('Escape');
  expect(await cornerPixel(page)).toEqual([255, 255, 255, 255]);

  // Invertir, con su atajo en el área de lectura: el blanco de la página pasa a negro, el tema sigue.
  await viewer(page).focus();
  await page.keyboard.press('i');
  await expect(pdfPage(page, 1)).toHaveAttribute('data-inverted', '');
  expect(await cornerPixel(page)).toEqual([0, 0, 0, 255]);
  expect(await barColor(page)).toBe(DARK_SURFACE);
  await page.getByRole('button', { name: 'Menú' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: /Invertir páginas/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');

  // T e I solo con el foco en el área de lectura: en el campo de búsqueda se escriben.
  await page.keyboard.press('Control+F');
  await page.keyboard.type('ti');
  await expect(searchBox(page)).toHaveValue('ti');
  expect(await barColor(page)).toBe(DARK_SURFACE);
  await expect(pdfPage(page, 1)).toHaveAttribute('data-inverted', '');
  await searchBox(page).press('Escape');

  // Sistema sigue a prefers-color-scheme.
  await chooseTheme(page, 'Sistema');
  await expect.poll(() => barColor(page)).toBe(LIGHT_SURFACE);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => barColor(page)).toBe(DARK_SURFACE);
  // T, desde Sistema, pasa al contrario del que se ve.
  await viewer(page).focus();
  await page.keyboard.press('t');
  await expect.poll(() => barColor(page)).toBe(LIGHT_SURFACE);
  await page.keyboard.press('t');
  await expect.poll(() => barColor(page)).toBe(DARK_SURFACE);
  await chooseTheme(page, 'Sistema');

  // Tras recargar, Sistema (oscuro, emulado) e invertir siguen como estaban.
  await page.reload();
  await expect.poll(() => barColor(page)).toBe(DARK_SURFACE);
  await openPainted(page, TEXTO);
  await expect(pdfPage(page, 1)).toHaveAttribute('data-inverted', '');
  expect(await cornerPixel(page)).toEqual([0, 0, 0, 255]);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => barColor(page)).toBe(LIGHT_SURFACE);
  await page.getByRole('button', { name: 'Menú' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Sistema' })).toHaveAttribute('aria-checked', 'true');
});
