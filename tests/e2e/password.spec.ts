// T-12 (spec 001): diálogo de contraseña. CA3.
import { FIXTURE_PASSWORD } from '../../tools/generate-fixtures.mjs';
import { expect, fixtureCopy, openPdf, tabState, test, waitPainted } from './base';

test('CA3: asks for the password, says when it is wrong, lets you retry and opens with the right one', async ({
  page,
  tmp,
}) => {
  await page.goto('/');
  await openPdf(page, fixtureCopy(tmp, 'contrasena.pdf'));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('«contrasena.pdf» está protegido');
  const field = dialog.getByLabel('Contraseña');
  await expect(field).toBeFocused();
  await expect(dialog.getByText('La contraseña no es correcta')).toHaveCount(0);

  await field.fill('incorrecta');
  await field.press('Enter');
  await expect(dialog.getByText('La contraseña no es correcta')).toBeVisible();
  await expect(field).toHaveValue(''); // no se queda escrita
  await expect(field).toBeFocused();
  expect((await tabState(page)).names).toEqual([]);

  await field.fill(FIXTURE_PASSWORD);
  await dialog.getByRole('button', { name: 'Abrir', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await waitPainted(page, 1);
  expect(await tabState(page)).toEqual({ names: ['contrasena.pdf'], active: 'contrasena.pdf' });

  // La contraseña no se guarda en ningún sitio: ni en recientes ni en los ajustes (IndexedDB).
  const stored = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const request = indexedDB.open('pdefinitive');
        request.onsuccess = () => {
          const store = request.result.transaction('data').objectStore('data');
          const all = store.getAll();
          all.onsuccess = () => resolve(JSON.stringify(all.result));
        };
      }),
  );
  expect(stored).toContain('contrasena.pdf');
  expect(stored).not.toContain(FIXTURE_PASSWORD + '"');
  expect(stored).not.toContain('incorrecta');
});

test('CA3: the dialog traps the focus, and Esc or Cancel open nothing', async ({ page, tmp }) => {
  await page.goto('/');
  const file = fixtureCopy(tmp, 'contrasena.pdf');
  await openPdf(page, file);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // El tabulador da la vuelta dentro del diálogo.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect((await tabState(page)).names).toEqual([]);
  await expect(page.getByRole('alert')).toHaveCount(0);

  await openPdf(page, file, 'button');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await tabState(page)).names).toEqual([]);
  // Cancelar no deja el fichero en recientes.
  await expect(page.getByRole('button', { name: /contrasena\.pdf/ })).toHaveCount(0);
});
