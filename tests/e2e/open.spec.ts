import { join } from 'node:path';
import {
  FIXTURES,
  HAS_CORPUS,
  THOUSAND_PAGES,
  expect,
  firstPageMs,
  openPdf,
  pdfPage,
  recordFigure,
  test,
  TIMING,
  waitEngine,
  waitPainted,
} from './base';

const SMOKE_THRESHOLD_MS = 2000; // constitución §5: humo holgado; la medida fina, antes de una release
const MAX_PAGES_IN_DOM = 10;

test('CA1: opens the multi-page fixture and paints the first page', TIMING, async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByText('Suelta aquí un PDF')).toBeVisible();
  const engineReady = await waitEngine(page);
  await openPdf(page, join(FIXTURES, 'varias-paginas.pdf'));
  await waitPainted(page, 1);
  const ms = await firstPageMs(page);
  recordFigure(info.project.name, 'fixture_first_page_ms', Math.round(ms));
  recordFigure(info.project.name, 'startup_engine_ready_ms', Math.round(engineReady));
  expect(ms).toBeLessThan(SMOKE_THRESHOLD_MS);
  await expect(page.getByRole('banner')).toContainText('varias-paginas.pdf');
  await expect(pdfPage(page, 1)).toHaveAttribute('aria-label', 'Página 1');
});

test.describe('1,000-page PDF from the corpus', () => {
  test.skip(!HAS_CORPUS, 'sin corpus/: se salta');

  test('CA1: first page in under 2 s', TIMING, async ({ page }, info) => {
    await page.goto('/');
    await waitEngine(page);
    await openPdf(page, THOUSAND_PAGES);
    await waitPainted(page, 1);
    const ms = await firstPageMs(page);
    recordFigure(info.project.name, 'thousand_pages_first_page_ms', Math.round(ms));
    expect(ms).toBeLessThan(SMOKE_THRESHOLD_MS);
  });

  test(
    'CA1: opening it right after startup (engine still loading) also passes',
    TIMING,
    async ({ page }, info) => {
      await page.goto('/');
      await openPdf(page, THOUSAND_PAGES);
      await waitPainted(page, 1);
      const ms = await firstPageMs(page);
      recordFigure(info.project.name, 'thousand_pages_first_page_cold_ms', Math.round(ms));
      expect(ms).toBeLessThan(SMOKE_THRESHOLD_MS);
    },
  );

  test('CA2: scrolling through it never mounts more than 10 pages', async ({ page, browserName }, info) => {
    // El recorrido entero, de la primera a la 1.005, en Chromium. En Firefox y WebKit, las primeras
    // 200: montan y desmontan páginas cientos de veces, que es lo que ejerce la virtualización, y el
    // WebKit de Playwright en Windows, que pinta por software, tardaba casi 4 min en el entero (CA20).
    // Cada fotograma avanza casi una página, y al final se comprueba que todas han pasado por el DOM.
    const last = browserName === 'chromium' ? 1005 : 200;
    test.setTimeout(300_000);
    // Ventana estrecha: se montan las mismas páginas, y los navegadores de Playwright, que pintan por
    // software, tardan la mitad en cada una.
    await page.setViewportSize({ width: 640, height: 720 });
    await page.goto('/');
    await openPdf(page, THOUSAND_PAGES);
    await waitPainted(page, 1);
    type Tally = { maxPages: number; mounted: Set<string> };
    const initial = await page.evaluate(() => {
      // Tras cada cambio del DOM: cuántas páginas hay montadas y cuáles han pasado por él.
      const w = window as unknown as Tally;
      const count = () => {
        const pages = document.querySelectorAll('[data-page]');
        w.maxPages = Math.max(w.maxPages, pages.length);
        for (const p of pages) w.mounted.add(p.getAttribute('data-page')!);
      };
      w.maxPages = 0;
      w.mounted = new Set();
      count();
      new MutationObserver(count).observe(document.body, { childList: true, subtree: true });
      return w.maxPages;
    });
    expect(initial).toBeLessThanOrEqual(MAX_PAGES_IN_DOM);

    const t0 = Date.now();
    const steps = await page.evaluate(async (last) => {
      const viewer = document.querySelector<HTMLElement>('.viewer')!;
      const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
      // Hasta que la última página se vea: solo las visibles conservan el lienzo en reposo.
      const shown = () => {
        const p = document.querySelector<HTMLElement>(`[data-page="${last}"]`);
        return !!p && p.offsetTop < viewer.scrollTop + viewer.clientHeight;
      };
      const pageHeight = document.querySelector<HTMLElement>('[data-page]')!.offsetHeight;
      let n = 0;
      while (!shown() && viewer.scrollTop + viewer.clientHeight < viewer.scrollHeight - 1) {
        viewer.scrollTop += pageHeight * 0.95;
        await frame();
        n++;
      }
      return n;
    }, last);
    await waitPainted(page, last);
    const { max, mounted, allUpToLast } = await page.evaluate((last) => {
      const w = window as unknown as Tally;
      const allUpToLast = Array.from({ length: last }, (_, i) => String(i + 1)).every((n) =>
        w.mounted.has(n),
      );
      return { max: w.maxPages, mounted: w.mounted.size, allUpToLast };
    }, last);
    recordFigure(info.project.name, 'thousand_pages_scroll', {
      pages: last,
      steps,
      seconds: (Date.now() - t0) / 1000,
      max_pages_in_dom: max,
      pages_ever_mounted: mounted,
    });
    expect(allUpToLast, `las páginas 1 a ${last} han pasado por el DOM`).toBe(true);
    expect(max).toBeLessThanOrEqual(MAX_PAGES_IN_DOM);
    expect(await page.locator('[data-page]').count()).toBeLessThanOrEqual(MAX_PAGES_IN_DOM);
  });
});
