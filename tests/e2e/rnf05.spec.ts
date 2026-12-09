// T-14 (spec 001): un fallo, una pestaña (RNF-05). CA11.
import { join } from 'node:path';
import {
  FIXTURES,
  expect,
  fixtureCopy,
  openPainted,
  openPdf,
  pdfPage,
  scrollToPage,
  tabState,
  test,
  waitPainted,
} from './base';

test('CA11: with two tabs open, a corrupt PDF gives a notice, leaves no broken tab, and the others keep working', async ({
  page,
  tmp,
}) => {
  await page.goto('/');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf', 'uno.pdf'));
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf', 'dos.pdf'));

  await openPdf(page, join(FIXTURES, 'corrupto.pdf'));
  await expect(page.getByRole('alert')).toContainText('No se pudo abrir «corrupto.pdf»');
  expect(await tabState(page)).toEqual({ names: ['uno.pdf', 'dos.pdf'], active: 'dos.pdf' });

  // Las otras dos siguen desplazándose y pintando.
  for (const name of ['dos.pdf', 'uno.pdf']) {
    await page.getByRole('tab', { name }).click();
    await waitPainted(page, 1);
    await scrollToPage(page, 8);
    await waitPainted(page, 8);
    await expect(pdfPage(page, 8).getByText('No se pudo pintar')).toHaveCount(0);
  }
  // El aviso se puede cerrar.
  await page.getByRole('button', { name: 'Cerrar aviso' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
