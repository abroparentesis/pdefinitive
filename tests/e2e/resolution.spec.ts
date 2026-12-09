// tasks.md, «Pintado a zum alto» (RNF-03): a resolución completa, solo las páginas visibles y, al
// desplazarse, la siguiente en el sentido del desplazamiento; el resto de las montadas, a baja
// resolución (como mucho 1 MP) o sin nada; en reposo (1 s sin desplazarse), solo las visibles.
import { type Page } from '@playwright/test';
import { expect, fixtureCopy, openPainted, scrollToPage, test } from './base';

interface PageState {
  number: number;
  visible: boolean;
  resolution: string;
  pixels: number; // del lienzo
  box: number; // la caja en píxeles de dispositivo
}

const pagesNow = (page: Page) =>
  page.evaluate((): PageState[] => {
    const view = document.querySelector<HTMLElement>('.viewer')!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>('[data-page]')].map((p) => {
      const r = p.getBoundingClientRect();
      const c = p.querySelector('canvas')!;
      return {
        number: Number(p.dataset.page),
        visible: r.bottom > view.top && r.top < view.bottom,
        resolution: p.dataset.resolution ?? '',
        pixels: c.width * c.height,
        box: Math.round(r.width * devicePixelRatio) * Math.round(r.height * devicePixelRatio),
      };
    });
  });

/** Lleva la vista a `fraction` de la página `number` (0, arriba; 1, abajo), de golpe. */
const scrollInto = (page: Page, number: number, fraction: number) =>
  page.evaluate(
    ({ number, fraction }) => {
      const viewer = document.querySelector<HTMLElement>('.viewer')!;
      const p = document.querySelector<HTMLElement>(`[data-page="${number}"]`)!;
      viewer.scrollTop = p.offsetTop + (p.offsetHeight - viewer.clientHeight) * fraction;
    },
    { number, fraction },
  );

/** En reposo: las visibles, a resolución completa (lienzo = caja); las demás montadas, sin nada. */
async function expectAtRest(page: Page, visible: number[]) {
  await expect
    .poll(async () => {
      const s = await pagesNow(page);
      return {
        visible: s.filter((p) => p.visible).map((p) => p.number),
        full: s.filter((p) => p.resolution === 'full' && p.pixels === p.box).map((p) => p.number),
        others: s.filter((p) => !p.visible && (p.resolution !== 'none' || p.pixels > 0)).map((p) => p.number),
      };
    })
    .toEqual({ visible, full: visible, others: [] });
}

test.use({ viewport: { width: 800, height: 600 } });

test('at rest only the visible pages keep a full-resolution canvas; scrolling preloads the next one', async ({
  page,
  tmp,
}) => {
  await page.goto('/');
  await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));

  // En medio de la página 3, que es más alta que la vista: solo se ve ella; están montadas la 2 y la 4.
  await scrollToPage(page, 3);
  await scrollInto(page, 3, 0.5);
  await expect(page.locator('[data-page="4"]')).toBeAttached();
  await expectAtRest(page, [3]);

  // Hacia abajo, sin parar: la 4 (la siguiente) se pinta a resolución completa antes de verse, y
  // ninguna página que no se vea, salvo ella, tiene la resolución completa.
  const preloaded = await page.evaluate(async () => {
    const viewer = document.querySelector<HTMLElement>('.viewer')!;
    const view = viewer.getBoundingClientRect();
    const deadline = performance.now() + 15_000;
    const strays = new Set<number>();
    while (performance.now() < deadline) {
      viewer.scrollTop += 1;
      await new Promise((r) => setTimeout(r, 50));
      for (const p of document.querySelectorAll<HTMLElement>('[data-page]')) {
        const r = p.getBoundingClientRect();
        const seen = r.bottom > view.top && r.top < view.bottom;
        if (!seen && p.dataset.resolution === 'full' && p.dataset.page !== '4')
          strays.add(Number(p.dataset.page));
      }
      const next = document.querySelector<HTMLElement>('[data-page="4"]')!;
      const seen = next.getBoundingClientRect().top < view.bottom;
      if (next.dataset.resolution === 'full') return { seen, strays: [...strays] };
    }
    return null;
  });
  expect(preloaded, 'la 4 llega a resolución completa mientras se desplaza').toEqual({
    seen: false,
    strays: [],
  });

  // Al parar, en 1 s, la 4 suelta su lienzo: sigue sin verse.
  await expectAtRest(page, [3]);

  // Entre la 3 y la 4: se ven las dos y, en reposo, las dos guardan la resolución completa.
  await scrollInto(page, 3, 1.3);
  await expectAtRest(page, [3, 4]);
});
