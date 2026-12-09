// CA7 (spec 001, T-25): enlaces internos, externos con confirmación y los que nunca se abren.
import { type Page } from '@playwright/test';
import {
  clickLink,
  expect,
  fixtureCopy,
  openPainted,
  pdfPage,
  setZoom,
  test,
  viewState,
  waitPainted,
} from './base';

test.use({ viewport: { width: 1000, height: 800 } });

async function openLinks(page: Page, tmp: string): Promise<void> {
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'enlaces.pdf'));
  await setZoom(page, '100 %');
  await waitPainted(page, 1);
}

const confirmation = (page: Page) => page.getByRole('alertdialog', { name: '¿Abrir este enlace?' });

test('CA7: internal links go to their page (GoTo and named destination)', async ({ page, tmp }) => {
  await openLinks(page, tmp);
  await clickLink(page, 0);
  await waitPainted(page, 3);
  const top = (n: number) => pdfPage(page, n).evaluate((el: HTMLElement) => el.offsetTop);
  await expect
    .poll(async () => Math.abs((await viewState(page)).scrollTop - (await top(3))))
    .toBeLessThanOrEqual(1);
  await page.evaluate(() => (document.querySelector<HTMLElement>('.viewer')!.scrollTop = 0));
  await waitPainted(page, 1);
  await clickLink(page, 1);
  await waitPainted(page, 4);
  await expect
    .poll(async () => Math.abs((await viewState(page)).scrollTop - (await top(4))))
    .toBeLessThanOrEqual(1);
});

test('CA7: https asks first, showing the URL; cancel does nothing; accept opens a new window without the app', async ({
  page,
  context,
  tmp,
}) => {
  await openLinks(page, tmp);
  // La ventana nueva no llega a la red: se le responde aquí.
  await context.route('https://example.org/**', (route) =>
    route.fulfill({ body: 'ok', contentType: 'text/plain' }),
  );
  const popups: Page[] = [];
  context.on('page', (p) => popups.push(p));

  await clickLink(page, 2);
  await expect(confirmation(page)).toBeVisible();
  await expect(confirmation(page)).toContainText('https://example.org/ruta?x=1');
  await confirmation(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(confirmation(page)).toBeHidden();
  await page.waitForTimeout(300);
  expect(popups).toHaveLength(0);

  await clickLink(page, 2);
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    confirmation(page).getByRole('button', { name: 'Abrir' }).click(),
  ]);
  await popup.waitForLoadState();
  expect(popup.url()).toBe('https://example.org/ruta?x=1');
  // Sin acceso a la app: sin `opener`.
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await expect(confirmation(page)).toBeHidden();
});

test('CA7: mailto asks too; file:, a custom scheme, Launch and JavaScript never ask nor open anything', async ({
  page,
  context,
  tmp,
}) => {
  await openLinks(page, tmp);
  const popups: Page[] = [];
  context.on('page', (p) => popups.push(p));

  await clickLink(page, 3);
  await expect(confirmation(page)).toContainText('mailto:alguien@example.org');
  await page.keyboard.press('Escape');
  await expect(confirmation(page)).toBeHidden();

  for (const k of [4, 5, 6, 7]) {
    await clickLink(page, k);
    await page.waitForTimeout(200);
    await expect(confirmation(page), `enlace ${k}`).toHaveCount(0);
  }
  expect(popups).toHaveLength(0);
  expect((await viewState(page)).scrollTop).toBe(0);
});
