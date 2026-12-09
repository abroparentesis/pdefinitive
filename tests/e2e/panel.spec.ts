// CA6 (spec 001, T-24): panel lateral con miniaturas e índice.
import { INDEX_XYZ_TOP } from '../../tools/generate-fixtures.mjs';
import {
  HAS_CORPUS,
  THOUSAND_PAGES,
  expect,
  fixtureCopy,
  openPainted,
  pdfPage,
  test,
  viewState,
  viewer,
  waitPainted,
} from './base';

test.use({ viewport: { width: 1100, height: 750 } });

const panel = (page: import('@playwright/test').Page) =>
  page.getByRole('complementary', { name: 'Panel lateral' });

test('CA6: folded at open; F4 and the menu open it, 232 px; thumbnails go to their page and mark it', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press('F4');
  await expect(panel(page)).toBeVisible();
  expect((await panel(page).boundingBox())!.width).toBeCloseTo(232, 0);
  await expect(panel(page).getByRole('radio', { name: 'Miniaturas' })).toBeChecked();

  const thumbs = panel(page).locator('[data-thumb]');
  await expect(thumbs.first()).toBeVisible();
  expect(await thumbs.count()).toBeLessThanOrEqual(30);
  await expect(panel(page).locator('[data-thumb="1"]')).toHaveAttribute('aria-current', 'page');

  // La 10 está más abajo en la lista, aún sin montar (virtualizada): se desplaza la lista hasta que
  // aparece y se pulsa.
  const thumb10 = panel(page).locator('[data-thumb="10"]');
  const list = panel(page).locator('.thumbs');
  await expect
    .poll(async () => {
      await list.evaluate((el) => el.scrollBy(0, el.clientHeight / 2));
      return thumb10.count();
    })
    .toBeGreaterThan(0);
  await thumb10.scrollIntoViewIfNeeded();
  await thumb10.click();
  await waitPainted(page, 10);
  const top10 = await pdfPage(page, 10).evaluate((el: HTMLElement) => el.offsetTop);
  await expect.poll(async () => Math.abs((await viewState(page)).scrollTop - top10)).toBeLessThanOrEqual(1);
  await expect(thumb10).toHaveAttribute('aria-current', 'page');
  await expect(panel(page).locator('[aria-current="page"]')).toHaveCount(1);
  // La miniatura se pinta (una imagen pequeña de la página).
  await expect(thumb10.locator('canvas')).toHaveAttribute('data-state', 'painted');

  // F4 lo pliega; el menú lo despliega otra vez, con el atajo al lado.
  await viewer(page).focus();
  await page.keyboard.press('F4');
  await expect(panel(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Menú' }).click();
  const item = page.getByRole('menuitem', { name: /^Panel lateral/ });
  await expect(item).toContainText('F4');
  await item.click();
  await expect(panel(page)).toBeVisible();
});

test('CA6: the index shows the nested tree and goes to the destination; without bookmarks it says so', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  await page.keyboard.press('F4');
  await panel(page).getByRole('radio', { name: 'Índice' }).click();
  await expect(panel(page).getByText('Este documento no tiene índice.')).toBeVisible();

  await openPainted(page, fixtureCopy(tmp, 'indice.pdf'));
  // El panel es de la vista: sigue abierto y en «Índice» al cambiar de documento.
  const tree = panel(page).getByRole('tree');
  await expect(tree).toBeVisible();
  const item = (name: string) => tree.getByRole('treeitem', { name, exact: true });
  await expect(item('Capítulo 1')).toBeVisible();
  await expect(item('Capítulo 2')).toBeVisible();
  await expect(item('Marcador sin destino')).toBeVisible();
  await expect(item('Capítulo 3')).toBeVisible();
  // Plegado al principio: «1.1» no se ve hasta desplegar «Capítulo 1».
  await expect(item('1.1')).toHaveCount(0);
  await expect(item('Capítulo 1')).toHaveAttribute('aria-expanded', 'false');
  await item('Capítulo 1').getByRole('button', { name: 'Desplegar' }).click();
  await expect(item('Capítulo 1')).toHaveAttribute('aria-expanded', 'true');
  await item('1.1').getByRole('button', { name: 'Desplegar' }).click();
  await expect(item('1.1.1')).toBeVisible();

  // Un clic en «1.1.1» va a la página 3, arriba.
  await item('1.1.1').getByRole('button', { name: '1.1.1', exact: true }).click();
  await waitPainted(page, 3);
  const top3 = await pdfPage(page, 3).evaluate((el: HTMLElement) => el.offsetTop);
  await expect.poll(async () => Math.abs((await viewState(page)).scrollTop - top3)).toBeLessThanOrEqual(1);

  // «2.1» trae posición (/XYZ a 400 pt de la página 7): esa altura queda arriba.
  await item('Capítulo 2').getByRole('button', { name: 'Desplegar' }).click();
  await item('2.1').getByRole('button', { name: '2.1', exact: true }).click();
  await waitPainted(page, 7);
  const target = await pdfPage(page, 7).evaluate(
    (el: HTMLElement, y: number) => el.offsetTop + ((841.89 - y) / 841.89) * el.offsetHeight,
    INDEX_XYZ_TOP,
  );
  await expect.poll(async () => Math.abs((await viewState(page)).scrollTop - target)).toBeLessThanOrEqual(2);

  // Un marcador sin destino no mueve la vista.
  const before = (await viewState(page)).scrollTop;
  await item('Marcador sin destino')
    .getByRole('button', { name: 'Marcador sin destino', exact: true })
    .click();
  expect((await viewState(page)).scrollTop).toBe(before);
});

test('CA6: going through the 1,000 thumbnails never puts more than 30 in the DOM', async ({ page }) => {
  test.skip(!HAS_CORPUS, 'sin corpus/');
  await page.goto('/?harness');
  await openPainted(page, THOUSAND_PAGES);
  await page.keyboard.press('F4');
  const list = panel(page).locator('.thumbs');
  await expect(list).toBeVisible();
  const most = await list.evaluate(async (el) => {
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    let most = 0;
    while (el.scrollTop + el.clientHeight < el.scrollHeight - 1) {
      el.scrollTop += el.clientHeight * 0.9;
      await frame();
      most = Math.max(most, el.querySelectorAll('[data-thumb]').length);
    }
    return { most, last: el.querySelector('[data-thumb]:last-of-type')?.getAttribute('data-thumb') };
  });
  expect(most.most).toBeLessThanOrEqual(30);
  expect(Number(most.last)).toBeGreaterThanOrEqual(1000);
});
