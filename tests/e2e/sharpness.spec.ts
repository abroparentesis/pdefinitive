// CA4 (spec 001), nitidez: con devicePixelRatio 1, 1,5 y 2 (emulado), el lienzo de la página mide
// CSS × devicePixelRatio píxeles (± 1) y su contenido coincide píxel a píxel con el render directo
// del motor a esa escala. Además, lo que se ve en pantalla (captura en píxeles de dispositivo) es ese
// mismo render, sin reescalar: la página cae en píxel de dispositivo entero.
import { type Page } from '@playwright/test';
import { bitmapSize, type Size } from '../../src/engine/engine';
import { computeLayout } from '../../src/ui/viewer/layout';
import { expect, fixtureCopy, newAppContext, openPainted, test, type HarnessWindow } from './base';

// Con 800 px de ancho, ajustar al ancho deja el A4 del fixture en ~95 % (1,27 px CSS por punto;
// 100 % = 4/3): por debajo del tope de la base (8,5 MP) también con devicePixelRatio 2.
const VIEWPORT = { width: 800, height: 700 };

interface Shown {
  dpr: number;
  clientWidth: number;
  innerHeight: number;
  sizes: Size[];
  box: { left: number; top: number; width: number; height: number };
  canvas: { width: number; height: number };
}

const shown = (page: Page) =>
  page.evaluate(async (): Promise<Shown> => {
    const h = (window as unknown as HarnessWindow).__harness;
    const canvas = document.querySelector<HTMLCanvasElement>('[data-page="1"] canvas')!;
    const r = canvas.getBoundingClientRect();
    return {
      dpr: devicePixelRatio,
      clientWidth: document.querySelector<HTMLElement>('.viewer')!.clientWidth,
      innerHeight,
      sizes: await h.engine.pageSizes(h.docId()!),
      box: { left: r.left, top: r.top, width: r.width, height: r.height },
      canvas: { width: canvas.width, height: canvas.height },
    };
  });

/** Escala de pintado de la página 1, como la calcula la app (layout.ts). */
const renderScale = (s: Shown) => computeLayout(s.sizes, s.clientWidth, s.dpr).renderScales[0];

/** Tamaño del lienzo, su relación con la caja CSS y su posición en píxeles de dispositivo. */
function expectCanvasGeometry(s: Shown) {
  expect(s.canvas).toEqual(bitmapSize(s.sizes[0], renderScale(s)));
  expect(Math.abs(s.canvas.width - s.box.width * s.dpr)).toBeLessThanOrEqual(1);
  expect(Math.abs(s.canvas.height - s.box.height * s.dpr)).toBeLessThanOrEqual(1);
  // En píxel de dispositivo entero, salvo la precisión del layout de Chromium y WebKit (1/64 de px
  // CSS con la escala emulada); al pintar, el navegador lo redondea al píxel de dispositivo.
  expect(Math.abs(s.box.left * s.dpr - Math.round(s.box.left * s.dpr))).toBeLessThanOrEqual(s.dpr / 64);
  expect(Math.abs(s.box.top * s.dpr - Math.round(s.box.top * s.dpr))).toBeLessThanOrEqual(s.dpr / 64);
}

/**
 * Compara con el render directo del motor a `scale` el contenido del lienzo y, con `screen`, una
 * captura de pantalla de casi toda la página visible. Devuelve los píxeles distintos (0 = idénticos).
 */
async function compareWithEngine(page: Page, s: Shown, scale: number, screen = true) {
  let png = '';
  let origin = { x: 0, y: 0 };
  if (screen) {
    // Recorte en px CSS que también es entero en píxeles de dispositivo (k × dpr entero): así la
    // propia captura no reescala nada.
    const k = [1, 2, 3, 4, 5, 6, 7, 8].find((n) => Number.isInteger(Math.round(n * s.dpr * 1e6) / 1e6))!;
    const snap = (v: number) => Math.ceil(v / k) * k;
    const x = snap(s.box.left + 2);
    const y = snap(s.box.top + 2);
    const width = Math.floor((s.box.left + s.box.width - 2 - x) / k) * k;
    const height = Math.floor((Math.min(s.box.top + s.box.height, s.innerHeight) - 2 - y) / k) * k;
    png = (await page.screenshot({ clip: { x, y, width, height } })).toString('base64');
    origin = { x: Math.round((x - s.box.left) * s.dpr), y: Math.round((y - s.box.top) * s.dpr) };
  }
  return page.evaluate(
    async ({ scale, png, origin }) => {
      const h = (window as unknown as HarnessWindow).__harness;
      const pixels = (source: CanvasImageSource, w: number, hh: number) => {
        const c = Object.assign(document.createElement('canvas'), { width: w, height: hh });
        const ctx = c.getContext('2d')!;
        ctx.drawImage(source, 0, 0);
        return ctx.getImageData(0, 0, w, hh).data;
      };
      const ref = await h.engine.render(h.docId()!, 0, scale);
      const engine = { width: ref.width, height: ref.height };
      const expected = new Uint8ClampedArray(ref.pixels);
      const canvas = document.querySelector<HTMLCanvasElement>('[data-page="1"] canvas')!;
      const content = pixels(canvas, canvas.width, canvas.height);
      let canvasDiff = canvas.width === engine.width && canvas.height === engine.height ? 0 : Infinity;
      for (let i = 0; canvasDiff === 0 && i < expected.length; i++)
        if (content[i] !== expected[i]) canvasDiff++;
      if (!png) return { canvasDiff, screenDiff: null, shotWidth: 0 };

      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const shot = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
      });
      const screen = pixels(shot, shot.width, shot.height);
      const { width: shotWidth, height: shotHeight } = shot;
      shot.close(); // tras cerrarlo, width y height valen 0
      let screenDiff = Infinity;
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
        [-1, 0],
        [0, -1],
        [-1, -1],
        [1, -1],
        [-1, 1],
      ]) {
        let diff = 0;
        for (let yy = 0; yy < shotHeight && diff < screenDiff; yy++) {
          const ry = yy + origin.y + dy;
          for (let xx = 0; xx < shotWidth; xx++) {
            const rx = xx + origin.x + dx;
            const i = (yy * shotWidth + xx) * 4;
            const j = (ry * engine.width + rx) * 4;
            if (
              screen[i] !== expected[j] ||
              screen[i + 1] !== expected[j + 1] ||
              screen[i + 2] !== expected[j + 2]
            ) {
              diff++;
            }
          }
        }
        screenDiff = Math.min(screenDiff, diff);
        if (screenDiff === 0) break;
      }
      return { canvasDiff, screenDiff, shotWidth };
    },
    { scale, png, origin },
  );
}

for (const dpr of [1, 1.5, 2]) {
  test.describe(`devicePixelRatio ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr, viewport: VIEWPORT });

    test('CA4: the page canvas is CSS × devicePixelRatio and matches the engine render pixel for pixel', async ({
      page,
      tmp,
      browserName,
    }) => {
      // 1,5 (fraccionario) en los tres navegadores; 1 y 2, que no ejercen nada propio de cada motor,
      // solo en Chromium (CA20: tiempo de la suite).
      test.skip(dpr !== 1.5 && browserName !== 'chromium', 'devicePixelRatio 1 y 2: solo en Chromium');
      await page.goto('/?harness');
      await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
      const s = await shown(page);
      expect(s.dpr).toBe(dpr);
      expectCanvasGeometry(s);

      // La captura de pantalla solo cuenta donde el layout va en píxeles de dispositivo. Con la escala
      // emulada y fraccionaria, Chromium y WebKit hacen el layout en px CSS a 1/64 (918,4 px CSS no
      // cabe: queda en 918,390625) y reescalan el lienzo al componer; con la escala real de la
      // pantalla no pasa (test siguiente, y comprobado en WebView2 a 1,25).
      const screen = Number.isInteger(dpr) || browserName === 'firefox';
      const result = await compareWithEngine(page, s, renderScale(s), screen);
      expect(result.canvasDiff, 'píxeles del lienzo distintos del render del motor').toBe(0);
      if (screen) {
        expect(result.shotWidth).toBeGreaterThan(500);
        expect(result.screenDiff, 'píxeles en pantalla distintos del render del motor').toBe(0);
      }
    });
  });
}

test('CA4: an A4 at 150 % with devicePixelRatio 2, the largest page of the default view, is painted 1:1', async ({
  playwright,
  baseURL,
  browserName,
  tmp,
}) => {
  test.skip(browserName !== 'chromium', 'la escala real de la pantalla se fija al lanzar Chromium');
  // Con 1.800 px CSS de ancho (el visor, unos 1.280), ajustar al ancho llega al 150 % (2 px CSS por
  // punto): el lienzo del A4 mide 2.381 × 3.368 px (8,02 MP), por debajo del tope de la base (8,5 MP).
  // Con la escala real, no la emulada: con la emulada, Chromium reescala al componer los lienzos de
  // ancho impar en píxeles de dispositivo (2.381 = 1.190,5 px CSS); con la real, no.
  const browser = await playwright.chromium.launch({
    args: ['--force-device-scale-factor=2', '--window-size=1800,900'],
  });
  try {
    const context = await newAppContext(browser, {
      viewport: null,
      deviceScaleFactor: undefined,
      locale: 'es-ES',
    });
    const page = await context.newPage();
    await page.goto(new URL('/?harness', baseURL).href);
    await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
    const s = await shown(page);
    expect(s.dpr).toBe(2);
    expect(computeLayout(s.sizes, s.clientWidth, s.dpr).scale).toBe(2);
    expect(s.canvas).toEqual({ width: 2381, height: 3368 });
    expectCanvasGeometry(s);
    const result = await compareWithEngine(page, s, renderScale(s));
    expect(result.canvasDiff, 'píxeles del lienzo distintos del render del motor').toBe(0);
    expect(result.shotWidth).toBeGreaterThan(500);
    expect(result.screenDiff, 'píxeles en pantalla distintos del render del motor').toBe(0);
  } finally {
    await browser.close();
  }
});

test('CA4: with the real Windows scale (125 %, 150 %), what is on screen is the engine render', async ({
  playwright,
  baseURL,
  browserName,
  tmp,
}) => {
  test.skip(browserName !== 'chromium', 'la escala real de la pantalla se fija al lanzar Chromium');
  for (const factor of [1.25, 1.5]) {
    // Escala de la pantalla, no emulada: como en Chrome o WebView2 con la escala de Windows.
    const browser = await playwright.chromium.launch({ args: [`--force-device-scale-factor=${factor}`] });
    try {
      // Sin viewport ni escala emulados (el proyecto los trae por defecto).
      const context = await newAppContext(browser, {
        viewport: null,
        deviceScaleFactor: undefined,
        locale: 'es-ES',
      });
      const page = await context.newPage();
      await page.goto(new URL('/?harness', baseURL).href);
      await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
      const s = await shown(page);
      expect(s.dpr).toBe(factor);
      expectCanvasGeometry(s);
      const result = await compareWithEngine(page, s, renderScale(s));
      expect(result.canvasDiff, `${factor}: píxeles del lienzo distintos del render del motor`).toBe(0);
      expect(result.shotWidth).toBeGreaterThan(500);
      expect(result.screenDiff, `${factor}: píxeles en pantalla distintos del render del motor`).toBe(0);
    } finally {
      await browser.close();
    }
  }
});

test.describe('devicePixelRatio change', () => {
  test.use({ viewport: VIEWPORT });

  test('CA4: when devicePixelRatio changes (another screen), the page is painted again at the new scale', async ({
    page,
    tmp,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'el cambio de devicePixelRatio se emula por CDP');
    // La emulación por CDP cambia devicePixelRatio pero no avisa a las consultas de medios, como sí
    // hace el navegador al cambiar de pantalla (comprobado en WebView2): se guardan para avisarlas.
    await page.addInitScript(() => {
      const original = window.matchMedia.bind(window);
      const queries: MediaQueryList[] = [];
      (window as unknown as { __queries: MediaQueryList[] }).__queries = queries;
      window.matchMedia = (query: string) => {
        const list = original(query);
        queries.push(list);
        return list;
      };
    });
    await page.goto('/?harness');
    await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
    const before = await shown(page);
    expect(before.dpr).toBe(1);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      ...VIEWPORT,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(2);
    await page.evaluate(() => {
      for (const list of (window as unknown as { __queries: MediaQueryList[] }).__queries)
        if (/resolution/.test(list.media) && !list.matches) list.dispatchEvent(new Event('change'));
    });
    const expected = bitmapSize(before.sizes[0], renderScale({ ...before, dpr: 2 }));
    await expect.poll(async () => (await shown(page)).canvas).toEqual(expected);

    // Sin captura de pantalla: la de Playwright deshace la emulación por CDP.
    const after = await shown(page);
    expectCanvasGeometry(after);
    const result = await compareWithEngine(page, after, renderScale(after), false);
    expect(result.canvasDiff).toBe(0);
  });
});
