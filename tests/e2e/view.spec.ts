// Tramo 2 (spec 001), F-02 Ver: zum (T-21), giro (T-22), ir a página y «Página n de N» (T-23), y los
// límites de canvas y del DOM a 400 % (T-20). CA4 y CA5.
import { type Page } from '@playwright/test';
import { bitmapSize, type Size } from '../../src/engine/engine';
import { PX_PER_PT, zoomScale, type Zoom } from '../../src/ui/viewer/zoom';
import {
  HAS_CORPUS,
  THOUSAND_PAGES,
  expect,
  fixtureCopy,
  openPainted,
  pdfPage,
  scrollToPage,
  setZoom,
  test,
  viewState,
  viewer,
  waitPainted,
  zoomButton,
  type HarnessWindow,
} from './base';

test.use({ viewport: { width: 1000, height: 700 } });

const sizesOf = (page: Page) =>
  page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).__harness;
    return h.engine.pageSizes(h.docId()!);
  });

/** Ancho y alto CSS que debe tener la caja de una página de `size` puntos a `scale` px CSS por punto. */
const expectedBox = (size: Size, scale: number, dpr: number) => {
  const b = bitmapSize(size, scale * dpr);
  return { width: b.width / dpr, height: b.height / dpr };
};

test('CA4: fit width, fit page, 100 %, typed, Ctrl++/Ctrl+− and Ctrl+wheel: expected size, the centre stays', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  const sizes = await sizesOf(page);
  const dpr = await page.evaluate(() => devicePixelRatio);
  await scrollToPage(page, 4, 250);
  await waitPainted(page, 4);

  /** Aplica un cambio de zum y comprueba el tamaño de la página del centro y que sigue en el centro. */
  const step = async (label: string, change: () => Promise<void>, zoom: Zoom, shown: string) => {
    const before = await viewState(page);
    await change();
    await expect(zoomButton(page)).toHaveText(shown);
    const view = { width: before.clientWidth, height: before.clientHeight };
    const want = expectedBox(sizes[before.center.number - 1], zoomScale(zoom, sizes, view), dpr);
    await expect
      .poll(async () => {
        const s = await viewState(page);
        const box = s.boxes.find((b) => b.number === before.center.number);
        return box
          ? Math.max(Math.abs(box.width - want.width), Math.abs(box.height - want.height))
          : Infinity;
      }, label)
      .toBeLessThanOrEqual(1);
    const after = await viewState(page);
    expect(after.center.number, `${label}: la página del centro`).toBe(before.center.number);
    // El mismo punto de la página, en el centro: como mucho 2 px CSS de diferencia.
    expect(Math.abs(after.center.fy - before.center.fy) * after.center.height, label).toBeLessThanOrEqual(2);
    if (after.center.width > after.clientWidth) {
      expect(Math.abs(after.center.fx - before.center.fx) * after.center.width, label).toBeLessThanOrEqual(2);
    }
  };

  await expect(zoomButton(page)).toHaveText('Ancho');
  await step('página', () => setZoom(page, 'Ajustar a la página'), { mode: 'page' }, 'Página');
  await step('100 %', () => setZoom(page, '100 %'), { mode: 'percent', percent: 100 }, '100 %');
  await step('escrito', () => setZoom(page, { typed: '250' }), { mode: 'percent', percent: 250 }, '250 %');
  await viewer(page).focus();
  await step(
    'Ctrl++',
    () => page.keyboard.press('Control+Equal'),
    { mode: 'percent', percent: 300 },
    '300 %',
  );
  await step(
    'Ctrl+−',
    () => page.keyboard.press('Control+Minus'),
    { mode: 'percent', percent: 200 },
    '200 %',
  );
  await step('ancho', () => setZoom(page, 'Ajustar al ancho'), { mode: 'width' }, 'Ancho');

  // Ctrl+rueda, con el puntero en el centro: una muesca hacia arriba amplía ×e^0,2.
  const s = await viewState(page);
  const box = await viewer(page).boundingBox();
  await page.mouse.move(box!.x + s.clientWidth / 2, box!.y + s.clientHeight / 2);
  const widthPercent =
    (zoomScale({ mode: 'width' }, sizes, { width: s.clientWidth, height: s.clientHeight }) / PX_PER_PT) * 100;
  const wheeled = widthPercent * Math.exp(0.2);
  await step(
    'Ctrl+rueda',
    async () => {
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -100);
      await page.keyboard.up('Control');
    },
    { mode: 'percent', percent: wheeled },
    `${Math.round(wheeled)} %`,
  );
  // El navegador no hizo su propio zum.
  expect(await page.evaluate(() => devicePixelRatio)).toBe(dpr);
});

test.describe('wide window', () => {
  test.use({ viewport: { width: 1900, height: 800 } });

  test('CA4: on opening, fit width stops at 150 %; chosen from the list, it fills the width (up to 400 %)', async ({
    page,
    tmp,
  }) => {
    await page.goto('/?harness');
    await openPainted(page, fixtureCopy(tmp, 'enlaces.pdf')); // cuatro A4 verticales
    const sizes = await sizesOf(page);
    const dpr = await page.evaluate(() => devicePixelRatio);
    const pageWidth = async () => (await pdfPage(page, 1).boundingBox())!.width;
    await expect(zoomButton(page)).toHaveText('Ancho');
    // Al abrir: 150 %, aunque la ventana dé para más.
    const capped = expectedBox(sizes[0], (150 * PX_PER_PT) / 100, dpr).width;
    expect(Math.abs((await pageWidth()) - capped)).toBeLessThanOrEqual(1);

    await setZoom(page, 'Ajustar al ancho');
    await expect(zoomButton(page)).toHaveText('Ancho');
    const s = await viewState(page);
    const scale = zoomScale({ mode: 'width' }, sizes, { width: s.clientWidth, height: s.clientHeight });
    expect((scale / PX_PER_PT) * 100, 'el ancho de esta ventana pasa del 150 %').toBeGreaterThan(200);
    const filled = expectedBox(sizes[0], scale, dpr).width;
    await expect.poll(async () => Math.abs((await pageWidth()) - filled)).toBeLessThanOrEqual(1);
  });
});

/** El punto del documento bajo `p` (px de la ventana): su página y sus fracciones en ella. */
const pointUnder = (page: Page, p: { x: number; y: number }) =>
  page.evaluate((p) => {
    const el = document.elementsFromPoint(p.x, p.y).find((e) => e instanceof HTMLElement && e.dataset.page);
    const b = (el as HTMLElement).getBoundingClientRect();
    return {
      number: Number((el as HTMLElement).dataset.page),
      fx: (p.x - b.left) / b.width,
      fy: (p.y - b.top) / b.height,
      w: b.width,
      h: b.height,
    };
  }, p);

test('CA4: Ctrl+wheel keeps the point under the pointer where it was', async ({ page, tmp }) => {
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  await setZoom(page, '100 %');
  await scrollToPage(page, 3, 100);
  const box = (await viewer(page).boundingBox())!;
  const pointer = { x: box.x + 300, y: box.y + 150 };
  const pointAt = () => pointUnder(page, pointer);
  const before = await pointAt();
  await page.mouse.move(pointer.x, pointer.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await expect(zoomButton(page)).not.toHaveText('100 %');
  await expect.poll(async () => (await pointAt()).w).toBeGreaterThan(before.w * 1.3);
  const after = await pointAt();
  expect(after.number).toBe(before.number);
  expect(Math.abs(after.fx - before.fx) * after.w).toBeLessThanOrEqual(2);
  expect(Math.abs(after.fy - before.fy) * after.h).toBeLessThanOrEqual(2);
});

test('CA4: rotating the view makes the page landscape; four turns leave it as it was; also from the menu', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  await setZoom(page, '75 %');
  const first = async () => (await viewState(page)).boxes.find((b) => b.number === 1)!;
  const upright = await first();
  expect(upright.height).toBeGreaterThan(upright.width);
  const canvasShape = () =>
    page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('[data-page="1"] canvas')!;
      return c.width > c.height ? 'apaisado' : 'vertical';
    });

  await viewer(page).focus();
  await page.keyboard.press('r');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '90');
  await expect.poll(async () => Math.abs((await first()).width - upright.height)).toBeLessThanOrEqual(1);
  await waitPainted(page, 1);
  await expect.poll(canvasShape).toBe('apaisado');
  for (const turns of ['180', '270', '0']) {
    await page.keyboard.press('r');
    await expect(viewer(page)).toHaveAttribute('data-rotation', turns);
  }
  await expect.poll(async () => Math.abs((await first()).width - upright.width)).toBeLessThanOrEqual(1);
  await expect.poll(canvasShape).toBe('vertical');

  // Shift+R y el menú giran a la izquierda y a la derecha.
  await page.keyboard.press('Shift+R');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '270');
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.getByRole('menuitem', { name: 'Girar a la derecha' }).click();
  await expect(viewer(page)).toHaveAttribute('data-rotation', '0');
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.getByRole('menuitem', { name: 'Girar a la izquierda' }).click();
  await expect(viewer(page)).toHaveAttribute('data-rotation', '270');

  // R fuera del área de lectura (en el campo del zum) no gira.
  await zoomButton(page).click();
  await page.getByRole('textbox', { name: 'Porcentaje' }).press('r');
  await expect(viewer(page)).toHaveAttribute('data-rotation', '270');
});

test('CA4: Ctrl+G goes to the page; out of range says so and the view does not move', async ({
  page,
  tmp,
}) => {
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  const dialog = page.getByRole('dialog', { name: 'Ir a página' });
  const pageTop = (n: number) => pdfPage(page, n).evaluate((el: HTMLElement) => el.offsetTop);

  await page.keyboard.press('Control+G');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Número de página' })).toBeFocused();
  await dialog.getByRole('textbox', { name: 'Número de página' }).fill('9');
  await dialog.getByRole('textbox', { name: 'Número de página' }).press('Enter');
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => Math.abs((await viewState(page)).scrollTop - (await pageTop(9))))
    .toBeLessThanOrEqual(1);
  await expect(viewer(page)).toBeFocused();
  const top = (await viewState(page)).scrollTop;

  for (const wrong of ['0', '13', 'abc']) {
    await page.keyboard.press('Control+G');
    await dialog.getByRole('textbox', { name: 'Número de página' }).fill(wrong);
    await dialog.getByRole('button', { name: 'Ir' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Escribe un número de página entre 1 y 12.');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toBeHidden();
    expect((await viewState(page)).scrollTop).toBe(top);
  }

  // También desde el menú.
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.getByRole('menuitem', { name: /^Ir a página…/ }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('CA4: in the 1,000-page PDF, Ctrl+G with 500 leaves page 500 at the top', async ({ page }) => {
  test.skip(!HAS_CORPUS, 'sin corpus/');
  await page.goto('/?harness');
  await openPainted(page, THOUSAND_PAGES);
  await page.keyboard.press('Control+G');
  const input = page
    .getByRole('dialog', { name: 'Ir a página' })
    .getByRole('textbox', { name: 'Número de página' });
  await input.fill('500');
  await input.press('Enter');
  await waitPainted(page, 500);
  const top = await pdfPage(page, 500).evaluate((el: HTMLElement) => el.offsetTop);
  await expect.poll(async () => Math.abs((await viewState(page)).scrollTop - top)).toBeLessThanOrEqual(1);
});

test('CA4: «Página n de N» appears while scrolling and goes away when it stops', async ({ page, tmp }) => {
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  const pill = page.getByText(/^Página \d+ de 12$/);
  await expect(pill).toBeHidden();
  await scrollToPage(page, 5, 100);
  await expect(pill).toBeVisible();
  await expect(pill).toHaveText(/^Página [56] de 12$/);
  await expect(pill).toBeHidden({ timeout: 3000 });
});

test('CA5/T-20: at 400 %, no canvas over 4,096 px a side or 16.7 MP, never more than 10 pages in the DOM', async ({
  page,
  tmp,
  browserName,
}) => {
  await page.goto('/?harness');
  await openPainted(page, HAS_CORPUS ? THOUSAND_PAGES : fixtureCopy(tmp, 'varias-paginas.pdf'));
  await setZoom(page, '400 %');
  // Las 50 páginas seguidas de CA5, en Chromium. En Firefox y WebKit, 15 (unas 120 paradas de
  // desplazamiento), que ya montan y desmontan páginas y teselas muchas veces: con 50, los dos no
  // cabían en el plazo de la pasada (CA20), como el recorrido entero de CA2. Sin corpus, el fixture.
  const pages = !HAS_CORPUS ? 11 : browserName === 'chromium' ? 50 : 15;
  const worst = await page.evaluate(async (pages) => {
    const v = document.querySelector<HTMLElement>('.viewer')!;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const start = Number(document.querySelector('[data-page]')!.getAttribute('data-page'));
    const result = { maxPages: 0, maxSide: 0, maxArea: 0 };
    const sample = () => {
      result.maxPages = Math.max(result.maxPages, document.querySelectorAll('[data-page]').length);
      for (const c of document.querySelectorAll('canvas')) {
        result.maxSide = Math.max(result.maxSide, c.width, c.height);
        result.maxArea = Math.max(result.maxArea, c.width * c.height);
      }
    };
    // Al ritmo de un desplazamiento normal, con una parada cada dos páginas para que se pidan teselas.
    for (let step = 0; ; step++) {
      v.scrollTop += v.clientHeight * 0.8;
      await frame();
      sample();
      if (step % 16 === 15) {
        await new Promise((r) => setTimeout(r, 400));
        sample();
      }
      const top = Number(document.querySelector('[data-page]')!.getAttribute('data-page'));
      if (top - start >= pages || v.scrollTop + v.clientHeight >= v.scrollHeight) break;
    }
    return result;
  }, pages);
  expect(worst.maxPages).toBeLessThanOrEqual(10);
  expect(worst.maxSide).toBeLessThanOrEqual(4096);
  expect(worst.maxArea).toBeLessThanOrEqual(16_777_216);
});

test('CA4: a pinch, on a touchpad or a touchscreen, zooms the view and keeps the point under the fingers where it was', async ({
  page,
  tmp,
  browserName,
}) => {
  // Pellizco sintético por CDP: solo Chromium. En Firefox, el del touchpad llega como Ctrl+rueda (arriba).
  test.skip(browserName !== 'chromium', 'Input.synthesizePinchGesture es de CDP');
  await page.goto('/?harness');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
  const session = await page.context().newCDPSession(page);
  // «mouse»: touchpad (Ctrl+rueda con deltaY = −100·ln(escala)); «touch»: dos dedos en la pantalla.
  for (const source of ['mouse', 'touch'] as const) {
    await setZoom(page, '100 %');
    await expect(zoomButton(page)).toHaveText('100 %');
    await scrollToPage(page, 3, 100);
    const box = (await viewer(page).boundingBox())!;
    const fingers = { x: Math.round(box.x + 300), y: Math.round(box.y + 150) };
    const before = await pointUnder(page, fingers);
    await session.send('Input.synthesizePinchGesture', {
      ...fingers,
      scaleFactor: 1.5,
      gestureSourceType: source,
    });
    // Sigue a los dedos: al 150 % o más (el táctil sintético suma la holgura del gesto).
    await expect
      .poll(async () => (await pointUnder(page, fingers)).w, { message: source })
      .toBeGreaterThan(before.w * 1.4);
    await expect(zoomButton(page)).not.toHaveText('100 %');
    const after = await pointUnder(page, fingers);
    expect(after.number, source).toBe(before.number);
    expect(Math.abs(after.fx - before.fx) * after.w, source).toBeLessThanOrEqual(4);
    expect(Math.abs(after.fy - before.fy) * after.h, source).toBeLessThanOrEqual(4);
    // El navegador no hizo su propio zum.
    expect(await page.evaluate(() => visualViewport!.scale), source).toBe(1);
  }
});
