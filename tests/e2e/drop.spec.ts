// T-11 (spec 001): pantalla vacía y soltar. CA1 (soltar, con y sin documento, y un fichero que no es PDF).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dropFile, expect, fixtureCopy, tabState, test, waitPainted } from './base';

test('CA1: dropping a PDF opens it in a new tab, with or without a document open', async ({ page, tmp }) => {
  await page.goto('/');
  const zone = page.getByText('Suelta aquí un PDF');
  await expect(zone).toBeVisible();
  await dropFile(page, fixtureCopy(tmp, 'varias-paginas.pdf', 'primero.pdf'));
  await waitPainted(page, 1);
  expect(await tabState(page)).toEqual({ names: ['primero.pdf'], active: 'primero.pdf' });
  await dropFile(page, fixtureCopy(tmp, 'varias-paginas.pdf', 'segundo.pdf'));
  await expect.poll(async () => (await tabState(page)).names).toEqual(['primero.pdf', 'segundo.pdf']);
  expect((await tabState(page)).active).toBe('segundo.pdf');
  await waitPainted(page, 1);
});

test('CA1: dropping a file that is not a PDF shows a notice and opens no tab', async ({ page, tmp }) => {
  await page.goto('/');
  const text = join(tmp, 'notas.txt');
  writeFileSync(text, 'esto no es un PDF\n');
  await dropFile(page, text, { type: 'text/plain' });
  await expect(page.getByRole('alert')).toContainText('No se pudo abrir «notas.txt»');
  expect((await tabState(page)).names).toEqual([]);
  // Con un documento abierto, tampoco abre pestaña y el documento sigue.
  await dropFile(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  await waitPainted(page, 1);
  await dropFile(page, text, { type: 'text/plain' });
  await expect(page.getByRole('alert')).toContainText('No se pudo abrir «notas.txt»');
  expect((await tabState(page)).names).toEqual(['varias-paginas.pdf']);
  // Y no queda en recientes.
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.getByRole('menuitem', { name: 'Recientes' }).click();
  await expect(page.getByRole('menuitem', { name: /notas\.txt/ })).toHaveCount(0);
});

test('the drop hint shows while a file is dragged over the window', async ({ page }) => {
  await page.goto('/');
  const dataTransfer = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['%PDF-'], 'x.pdf', { type: 'application/pdf' }));
    return dt;
  });
  const hint = page.getByText('Suelta para abrir');
  await expect(hint).toHaveCount(0);
  await page.dispatchEvent('body', 'dragenter', { dataTransfer });
  await expect(hint).toBeVisible();
  await page.dispatchEvent('body', 'dragleave', { dataTransfer });
  await expect(hint).toHaveCount(0);
});
