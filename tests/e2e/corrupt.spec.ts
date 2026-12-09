import { join } from 'node:path';
import { FIXTURES, expect, openPdf, test, waitPainted } from './base';

test('CA4: a corrupt PDF shows an error and another one opens afterwards', async ({ page }) => {
  await page.goto('/');
  await openPdf(page, join(FIXTURES, 'corrupto.pdf'));
  const notice = page.getByRole('alert');
  await expect(notice).toContainText('No se pudo abrir «corrupto.pdf»');
  await expect(page.locator('[data-page]')).toHaveCount(0);

  await openPdf(page, join(FIXTURES, 'varias-paginas.pdf'));
  await waitPainted(page, 1);
  await expect(notice).toHaveCount(0);
});

test('CA4: the notice is translated (en)', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-US' });
  try {
    const page = await context.newPage();
    await page.goto('/');
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Open…', exact: true }).click(),
    ]);
    await chooser.setFiles(join(FIXTURES, 'corrupto.pdf'));
    await expect(page.getByRole('alert')).toContainText('Could not open “corrupto.pdf”');
  } finally {
    await context.close(); // también si falla: un contexto abierto no deja salir al worker
  }
});
