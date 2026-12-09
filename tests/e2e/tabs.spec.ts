// T-10 (spec 001): barra y pestañas. CA10 en lo que toca al tramo 1 (página), y CA1 (un fichero ya
// abierto activa su pestaña).
import { type Page } from '@playwright/test';
import {
  expect,
  fixtureCopy,
  openPainted,
  openPdf,
  pdfPage,
  scrollToPage,
  setZoom,
  tabState,
  test,
  viewer,
  waitPainted,
  zoomButton,
  type HarnessWindow,
} from './base';

const nextTab = (page: Page) => page.keyboard.press('Alt+PageDown'); // web (F-06)
const previousTab = (page: Page) => page.keyboard.press('Alt+PageUp');
const closeTab = (page: Page) => page.keyboard.press('Alt+W');

async function scrollTop(page: Page): Promise<number> {
  return viewer(page).evaluate((v) => v.scrollTop);
}

test('CA10: three PDFs, switching keeps each page; only the active tab has pages; closing frees the document', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  const files = ['uno.pdf', 'dos.pdf', 'tres.pdf'].map((n) => fixtureCopy(tmp, 'varias-paginas.pdf', n));
  for (const file of files) await openPainted(page, file);
  expect(await tabState(page)).toEqual({ names: ['uno.pdf', 'dos.pdf', 'tres.pdf'], active: 'tres.pdf' });

  // Cada pestaña en una página distinta.
  const tops: Record<string, number> = {};
  tops['tres.pdf'] = await scrollToPage(page, 5);
  await page.getByRole('tab', { name: 'dos.pdf' }).click(); // clic
  await waitPainted(page, 1);
  tops['dos.pdf'] = await scrollToPage(page, 3);
  await previousTab(page); // atajo
  expect((await tabState(page)).active).toBe('uno.pdf');
  tops['uno.pdf'] = await scrollTop(page);
  expect(tops['uno.pdf']).toBe(0);

  // Al volver a cada una, sigue en su página.
  for (const [go, name] of [
    [nextTab, 'dos.pdf'],
    [nextTab, 'tres.pdf'],
    [nextTab, 'uno.pdf'],
  ] as const) {
    await go(page);
    expect((await tabState(page)).active).toBe(name);
    await expect.poll(async () => Math.abs((await scrollTop(page)) - tops[name])).toBeLessThanOrEqual(1);
  }

  // Solo la activa tiene páginas en el DOM: un único visor, el suyo.
  await expect(page.locator('.viewer')).toHaveCount(1);
  await expect(viewer(page)).toHaveAttribute('aria-label', 'Documento uno.pdf');
  const pages = await page.locator('[data-page]').count();
  expect(pages).toBeGreaterThan(0);
  expect(pages).toBeLessThanOrEqual(10);

  // Cerrar la activa activa la de al lado, y el motor ya no tiene su documento.
  await page.getByRole('tab', { name: 'dos.pdf' }).click();
  const closedId = await page.evaluate(() => (window as unknown as HarnessWindow).__harness.docId());
  await closeTab(page);
  expect(await tabState(page)).toEqual({ names: ['uno.pdf', 'tres.pdf'], active: 'tres.pdf' });
  const code = await page.evaluate(async (id) => {
    try {
      await (window as unknown as HarnessWindow).__harness.engine.pageSizes(id!);
      return 'abierto';
    } catch (error) {
      return (error as { code?: string }).code;
    }
  }, closedId);
  expect(code).toBe('document');

  // La × y el clic central también cierran; al cerrar la última vuelve la pantalla vacía.
  await page.getByRole('button', { name: 'Cerrar «tres.pdf»' }).click();
  await page.getByRole('tab', { name: 'uno.pdf' }).click({ button: 'middle' });
  expect((await tabState(page)).names).toEqual([]);
  await expect(page.getByText('Suelta aquí un PDF')).toBeVisible();
  await expect(page.locator('[data-page]')).toHaveCount(0);
});

test('CA10: switching tabs with a click or the shortcut, each keeps its zoom and its rotation', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  const files = ['uno.pdf', 'dos.pdf', 'tres.pdf'].map((n) => fixtureCopy(tmp, 'varias-paginas.pdf', n));
  for (const file of files) await openPainted(page, file);
  await setZoom(page, '200 %');
  await viewer(page).focus();
  await page.keyboard.press('r');
  await page.getByRole('tab', { name: 'dos.pdf' }).click();
  await waitPainted(page, 1);
  await setZoom(page, 'Ajustar a la página');
  await previousTab(page);

  const expectTab = async (name: string, zoom: string, rotation: string) => {
    expect((await tabState(page)).active).toBe(name);
    await expect(zoomButton(page)).toHaveText(zoom);
    await expect(viewer(page)).toHaveAttribute('data-rotation', rotation);
  };
  await expectTab('uno.pdf', 'Ancho', '0');
  await nextTab(page);
  await expectTab('dos.pdf', 'Página', '0');
  await nextTab(page);
  await expectTab('tres.pdf', '200 %', '90');
  await page.getByRole('tab', { name: 'uno.pdf' }).click();
  await expectTab('uno.pdf', 'Ancho', '0');
  await page.getByRole('tab', { name: 'tres.pdf' }).click();
  await expectTab('tres.pdf', '200 %', '90');
});

test('CA1: opening a file that is already open activates its tab', async ({ page, tmp }) => {
  await page.goto('/');
  const a = fixtureCopy(tmp, 'varias-paginas.pdf', 'a.pdf');
  const b = fixtureCopy(tmp, 'varias-paginas.pdf', 'b.pdf');
  await openPainted(page, a, 'button'); // el botón de la pantalla vacía
  await openPainted(page, b, 'menu'); // el menú
  await openPdf(page, a); // Ctrl+O, otra vez el primero
  await expect(page.getByRole('tab', { selected: true })).toHaveText('a.pdf');
  expect(await tabState(page)).toEqual({ names: ['a.pdf', 'b.pdf'], active: 'a.pdf' });
  await expect(pdfPage(page, 1)).toHaveAttribute('data-state', 'painted');
});

test('the bar: 40 px, the active tab with a 2 px accent stripe on top, and nothing else fixed but zoom and the menu', async ({
  page,
  tmp,
}) => {
  await page.goto('/');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf', 'uno.pdf'));
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf', 'dos.pdf'));
  const bar = page.getByRole('banner');
  expect((await bar.boundingBox())?.height).toBe(40);
  const stripe = (name: string) =>
    page
      .getByRole('tab', { name })
      .locator('xpath=..')
      .evaluate((el) => {
        const s = getComputedStyle(el);
        return { width: s.borderTopWidth, color: s.borderTopColor };
      });
  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
  );
  const active = await stripe('dos.pdf');
  expect(active.width).toBe('2px');
  expect(active.color).toBe(hexToRgb(accent));
  expect((await stripe('uno.pdf')).color).not.toBe(hexToRgb(accent));
  // Constitución §4: en la barra, las pestañas (cada una con su ×), el zum (con documento, «Interfaz
  // nueva» de la spec) y el menú. «Abrir» ya no está.
  await expect(bar.getByRole('button', { name: /^Abrir/ })).toHaveCount(0);
  await expect(bar.getByRole('tab')).toHaveCount(2);
  const buttons = await bar
    .getByRole('button')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent?.trim()));
  expect(buttons.sort()).toEqual(['Cerrar «dos.pdf»', 'Cerrar «uno.pdf»', 'Zum: Ancho', 'Menú'].sort());
});

function hexToRgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}
