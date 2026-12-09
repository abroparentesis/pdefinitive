// CA21 (F-06, P5): si el Worker muere, se reabren solas las pestañas que no estaban en curso, cada una
// en su página, su zum y su giro; la que estaba en curso muestra el aviso y no se reabre.
import type { Page } from '@playwright/test';
import {
  expect,
  fixtureCopy,
  openPainted,
  pdfPage,
  scrollToPage,
  setZoom,
  test,
  viewer,
  type HarnessWindow,
} from './base';

const tabsOf = (page: Page) => page.evaluate(() => (window as unknown as HarnessWindow).__harness.tabs());

test('CA21: with three tabs, killing the Worker brings back the two idle ones where they were; the busy one shows the notice', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  const [uno, dos, tres] = ['uno.pdf', 'dos.pdf', 'tres.pdf'].map((n) =>
    fixtureCopy(tmp, 'varias-paginas.pdf', n),
  );
  await openPainted(page, uno);
  await setZoom(page, '150 %');
  await scrollToPage(page, 3, 25);
  await openPainted(page, dos);
  await viewer(page).focus();
  await page.keyboard.press('r');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '90');
  await openPainted(page, tres);
  const before = await tabsOf(page);
  const busy = before.find((t) => t.name === 'tres.pdf')!.docId;

  // Una petición lenta sobre tres.pdf y el Worker cae por el camino de una caída real.
  await page.evaluate((id) => (window as unknown as HarnessWindow).__harness.killWorker(id, 300), busy);
  await expect(page.getByRole('alert').filter({ hasText: 'tres.pdf' })).toBeVisible();
  await expect
    .poll(async () => (await tabsOf(page)).map((t) => t.status))
    .toEqual(['open', 'open', 'failed']);
  const after = await tabsOf(page);
  // Abiertos de nuevo en el motor (otro Worker: los ids vuelven a empezar), cada uno en su sitio.
  const sizes = await page.evaluate(
    (ids) =>
      Promise.all(ids.map((id) => (window as unknown as HarnessWindow).__harness.engine.pageSizes(id))),
    [after[0].docId, after[1].docId],
  );
  expect(sizes.map((s) => s.length)).toEqual([12, 12]);
  expect(after[0]).toMatchObject({ page: 2, zoom: { mode: 'percent', percent: 150 }, rotation: 0 });
  expect(after[1]).toMatchObject({ page: 0, rotation: 90 });

  await page.getByRole('tab', { name: 'uno.pdf' }).click();
  await expect(pdfPage(page, 3)).toHaveAttribute('data-state', 'painted');
  await expect(page.getByRole('button', { name: /^Zum/ })).toHaveText('150 %');
  const shown = await page.evaluate(() => {
    const v = document.querySelector<HTMLElement>('.viewer')!;
    const p3 = document.querySelector<HTMLElement>('[data-page="3"]')!;
    return v.scrollTop - p3.offsetTop;
  });
  expect(Math.abs(shown - 25)).toBeLessThanOrEqual(2);
  await page.getByRole('tab', { name: 'dos.pdf' }).click();
  await expect(viewer(page)).toHaveAttribute('data-rotation', '90');
  await expect(pdfPage(page, 1)).toHaveAttribute('data-state', 'painted');
  // La que estaba en curso sigue con su aviso; se cierra como cualquier otra.
  await page.getByRole('tab', { name: 'tres.pdf' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'tres.pdf' })).toBeVisible();
  await page.keyboard.press('Alt+W');
  await expect(page.getByRole('tab')).toHaveCount(2);
});
