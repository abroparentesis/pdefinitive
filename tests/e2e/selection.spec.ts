// CA9 (F-05): seleccionar arrastrando y copiar, con Ctrl+C o con la pastilla «Copiar». El texto
// copiado se lee del portapapeles en Chromium (con permiso) y del evento `copy` o de la llamada a
// `navigator.clipboard.writeText` en Firefox y WebKit (tasks.md, T-32).
import { join } from 'node:path';
import { KNOWN_LINE, TEXT_LINES } from '../../tools/generate-fixtures.mjs';
import {
  FIXTURES,
  copied,
  dragAcross,
  expect,
  openPainted,
  pdfPage,
  test,
  textRun,
  watchClipboard,
  written,
} from './base';

const TEXTO = join(FIXTURES, 'texto.pdf');

test('CA9: dragging over the known line and Ctrl+C copies exactly it; «Copiar» does the same and goes with the selection', async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await watchClipboard(page);
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  const line = textRun(page, 1, KNOWN_LINE);
  await expect(line).toHaveCount(1);
  await dragAcross(page, line, line);
  await page.keyboard.press('Control+C');
  await expect.poll(() => copied(page)).toBe(KNOWN_LINE);
  if (browserName === 'chromium')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(KNOWN_LINE);

  // La pastilla, sobre la selección, copia lo mismo.
  const pill = page.getByRole('button', { name: 'Copiar' });
  await expect(pill).toBeVisible();
  const pillBox = (await pill.boundingBox())!;
  const lineBox = (await line.boundingBox())!;
  expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(lineBox.y + 1);
  if (browserName === 'chromium') await page.evaluate(() => navigator.clipboard.writeText(''));
  await pill.click();
  await expect.poll(() => written(page)).toBe(KNOWN_LINE);
  if (browserName === 'chromium')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(KNOWN_LINE);

  // Al quitar la selección (un clic en el margen derecho de la página, fuera del texto y a la
  // vista), la pastilla se recoge.
  const box = (await pdfPage(page, 1).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.94, lineBox.y + lineBox.height / 2);
  await expect(pill).toBeHidden();
});

test('CA9: a selection across two consecutive pages copies the text of both, in order', async ({ page }) => {
  await watchClipboard(page);
  await page.goto('/?harness');
  await openPainted(page, TEXTO);
  // El final de la página 1 y el principio de la 2, a la vista a la vez.
  await page.evaluate(() => {
    const v = document.querySelector<HTMLElement>('.viewer')!;
    const p1 = document.querySelector<HTMLElement>('[data-page="1"]')!;
    v.scrollTop = p1.offsetTop + p1.offsetHeight - v.clientHeight / 2;
  });
  const last = TEXT_LINES[0].at(-1)![1];
  const first = TEXT_LINES[1][0][1];
  const from = textRun(page, 1, last);
  const to = textRun(page, 2, first);
  await expect(from).toBeInViewport();
  await expect(to).toBeInViewport();
  await dragAcross(page, from, to);
  await page.keyboard.press('Control+C');
  await expect.poll(() => copied(page)).toBe(`${last}\n${first}`);
});
