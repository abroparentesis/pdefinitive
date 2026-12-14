// CA4 (spec 001, cambios del 2026-12-07 y del 2026-12-08): por encima del tope de la base, como mucho
// 300 ms después de parar, la zona visible está cubierta de teselas nítidas. En Chromium, a 300 % y
// 400 %, con devicePixelRatio 1,5 y 2.
//
// - Cada tesela: su lienzo mide su mapa de bits, cae en píxel de dispositivo entero y su contenido es
//   el del motor para esa región, píxel a píxel.
// - Sin costuras: las teselas de la zona visible la cubren entera, sin huecos ni solapes, y juntas
//   coinciden con un único render del motor de toda la zona. PDFium no da exactamente los mismos
//   píxeles al mover el origen del mapa de bits (core.ts, TILE_MARGIN): ahí se admiten ±2 niveles.
// - Durante un desplazamiento seguido no se pide ninguna tesela: se piden al parar (tiles.ts,
//   TILE_STILL_FRAMES).
import {
  expect,
  fixtureCopy,
  openPainted,
  scrollToPage,
  setZoom,
  test,
  TIMING,
  type HarnessWindow,
} from './base';

const TILE_DEADLINE_MS = 300;

for (const dpr of [1.5, 2]) {
  test.describe(`devicePixelRatio ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr, viewport: { width: 1000, height: 700 } });

    for (const percent of [300, 400]) {
      test(
        `CA4: at ${percent} % the visible zone is the engine render, seamless, within ${TILE_DEADLINE_MS} ms`,
        TIMING,
        async ({ page, tmp, browserName }) => {
          test.skip(
            browserName !== 'chromium',
            'teselas a 300 % y 400 %: solo en Chromium (tasks.md, «Reparto»)',
          );
          await page.goto('/?harness');
          await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
          await setZoom(page, `${percent} %`);
          await scrollToPage(page, 2);
          await page.waitForTimeout(1200); // en reposo tras el zum y el salto

          // Para: un desplazamiento a media página y medio ancho, y se mide hasta que lo visible está
          // cubierto por teselas pintadas.
          const elapsed = await page.evaluate(async () => {
            const v = document.querySelector<HTMLElement>('.viewer')!;
            const second = document.querySelector<HTMLElement>('[data-page="2"]')!;
            v.scrollTop = second.offsetTop + second.offsetHeight * 0.37;
            v.scrollLeft = (v.scrollWidth - v.clientWidth) * 0.55;
            const stop = performance.now();
            const covered = () => {
              const view = v.getBoundingClientRect();
              const pages = Array.from(document.querySelectorAll<HTMLElement>('[data-page]')).filter((p) => {
                const r = p.getBoundingClientRect();
                return r.bottom > view.top && r.top < view.top + v.clientHeight;
              });
              if (pages.length === 0) return false;
              return pages.every((p) => {
                const r = p.getBoundingClientRect();
                const tiles = Array.from(
                  p.querySelectorAll<HTMLCanvasElement>('canvas.tile[data-state="painted"]'),
                );
                // Puntos de muestra de la parte visible de la página: todos bajo una tesela pintada.
                const x0 = Math.max(r.left, view.left);
                const x1 = Math.min(r.right, view.left + v.clientWidth);
                const y0 = Math.max(r.top, view.top);
                const y1 = Math.min(r.bottom, view.top + v.clientHeight);
                for (let y = y0 + 0.5; y < y1; y += 23)
                  for (let x = x0 + 0.5; x < x1; x += 23) {
                    const hit = tiles.some((t) => {
                      const b = t.getBoundingClientRect();
                      return x >= b.left && x < b.right && y >= b.top && y < b.bottom;
                    });
                    if (!hit) return false;
                  }
                return true;
              });
            };
            while (!covered()) {
              if (performance.now() - stop > 5000) return Infinity;
              await new Promise((r) => requestAnimationFrame(r));
            }
            return performance.now() - stop;
          });
          test.info().annotations.push({ type: 'ms hasta nítida', description: elapsed.toFixed(0) });
          expect(elapsed, 'ms hasta que la zona visible está nítida').toBeLessThanOrEqual(TILE_DEADLINE_MS);

          const result = await page.evaluate(async () => {
            const h = (window as unknown as HarnessWindow).__harness;
            const id = h.docId()!;
            const v = document.querySelector<HTMLElement>('.viewer')!;
            const view = v.getBoundingClientRect();
            const report: string[] = [];
            let tilesChecked = 0;
            for (const p of document.querySelectorAll<HTMLElement>('[data-page]')) {
              const r = p.getBoundingClientRect();
              if (r.bottom <= view.top || r.top >= view.top + v.clientHeight) continue;
              const index = Number(p.dataset.page) - 1;
              const scale = Number(p.dataset.tileScale);
              const dpr = devicePixelRatio;
              // Zona visible de la página, en px de dispositivo de su mapa de bits a escala de pantalla.
              const zone = {
                x: Math.max(0, Math.floor((view.left - r.left) * dpr)),
                y: Math.max(0, Math.floor((view.top - r.top) * dpr)),
                x1: Math.min(
                  Math.round(r.width * dpr),
                  Math.ceil((view.left + v.clientWidth - r.left) * dpr),
                ),
                y1: Math.min(
                  Math.round(r.height * dpr),
                  Math.ceil((view.top + v.clientHeight - r.top) * dpr),
                ),
              };
              const zw = zone.x1 - zone.x;
              const zh = zone.y1 - zone.y;
              const assembled = new Uint8ClampedArray(zw * zh * 4);
              const owner = new Uint16Array(zw * zh); // cuántas teselas cubren cada píxel
              for (const t of p.querySelectorAll<HTMLCanvasElement>('canvas.tile[data-state="painted"]')) {
                const [x, y, w, hh] = t.dataset.tile!.split(',').map(Number);
                if (x >= zone.x1 || y >= zone.y1 || x + w <= zone.x || y + hh <= zone.y) continue;
                tilesChecked++;
                const b = t.getBoundingClientRect();
                // Lienzo = mapa de bits; caja CSS = mapa de bits / dpr; en píxel de dispositivo entero.
                if (t.width !== w || t.height !== hh)
                  report.push(`tesela ${x},${y}: lienzo ${t.width}×${t.height}`);
                if (Math.abs(b.width * dpr - w) > 0.05 || Math.abs(b.height * dpr - hh) > 0.05)
                  report.push(`tesela ${x},${y}: caja ${b.width}×${b.height}`);
                if (
                  Math.abs((b.left - r.left) * dpr - x) > 0.05 ||
                  Math.abs((b.top - r.top) * dpr - y) > 0.05
                )
                  report.push(`tesela ${x},${y}: en ${(b.left - r.left) * dpr},${(b.top - r.top) * dpr}`);
                // Contenido: el render del motor de esa misma región, píxel a píxel.
                const own = t.getContext('2d')!.getImageData(0, 0, w, hh).data;
                const ref = await h.engine.render(id, index, scale, { clip: { x, y, width: w, height: hh } });
                const expected = new Uint8ClampedArray(ref.pixels);
                let diff = 0;
                for (let i = 0; i < expected.length; i++) if (own[i] !== expected[i]) diff++;
                if (diff > 0) report.push(`tesela ${x},${y}: ${diff} bytes distintos del motor`);
                for (let yy = Math.max(y, zone.y); yy < Math.min(y + hh, zone.y1); yy++)
                  for (let xx = Math.max(x, zone.x); xx < Math.min(x + w, zone.x1); xx++) {
                    const k = (yy - zone.y) * zw + (xx - zone.x);
                    owner[k]++;
                    const s = ((yy - y) * w + (xx - x)) * 4;
                    assembled.set(own.subarray(s, s + 4), k * 4);
                  }
              }
              let holes = 0;
              let overlaps = 0;
              for (const n of owner) {
                if (n === 0) holes++;
                if (n > 1) overlaps++;
              }
              if (holes || overlaps)
                report.push(`página ${index + 1}: ${holes} px sin tesela, ${overlaps} con dos`);
              // Sin costuras: un único render del motor de toda la zona visible.
              const whole = await h.engine.render(id, index, scale, {
                clip: { x: zone.x, y: zone.y, width: zw, height: zh },
              });
              const ref = new Uint8ClampedArray(whole.pixels);
              let max = 0;
              for (let i = 0; i < ref.length; i++) max = Math.max(max, Math.abs(ref[i] - assembled[i]));
              if (max > 2) report.push(`página ${index + 1}: hasta ${max} niveles frente a la zona entera`);
            }
            return { report, tilesChecked };
          });
          expect(result.tilesChecked).toBeGreaterThan(0);
          expect(result.report).toEqual([]);
        },
      );
    }
  });
}

test.describe('sustained scroll', () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1000, height: 700 } });

  test('CA4: no tile is requested during a sustained scroll, only after it stops', async ({
    page,
    tmp,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'teselas: solo en Chromium (tasks.md, «Reparto»)');
    await page.goto('/?harness');
    await openPainted(page, fixtureCopy(tmp, 'varias-paginas.pdf'));
    await setZoom(page, '300 %');
    await scrollToPage(page, 2);
    await page.waitForTimeout(1200); // en reposo, con las teselas de esta vista pintadas

    // 1,5 s a 1.200 px/s, moviendo la vista en cada fotograma; luego, quieta. Una tesela se pide al
    // montarse: toda tesela que aparece y no estaba es una petición nueva.
    const result = await page.evaluate(async () => {
      const v = document.querySelector<HTMLElement>('.viewer')!;
      const key = (t: HTMLElement) =>
        `${t.closest<HTMLElement>('[data-page]')?.dataset.page}:${t.dataset.tile}`;
      const before = new Set(Array.from(v.querySelectorAll<HTMLElement>('canvas.tile'), key));
      const added: { key: string; at: number }[] = [];
      const observer = new MutationObserver((records) => {
        for (const r of records)
          for (const node of r.addedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            const tiles = node.matches('canvas.tile')
              ? [node]
              : Array.from(node.querySelectorAll<HTMLElement>('canvas.tile'));
            for (const t of tiles)
              if (!before.has(key(t))) added.push({ key: key(t), at: performance.now() });
          }
      });
      observer.observe(v, { subtree: true, childList: true });
      const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
      const start = await frame();
      let last = start;
      let now = start;
      while (now - start < 1500) {
        v.scrollTop += 1200 * ((now - last) / 1000) || 20;
        last = now;
        now = await frame();
      }
      const stop = performance.now();
      while (performance.now() - stop < 1000 && !added.some((a) => a.at > stop)) await frame();
      observer.disconnect();
      return {
        during: added.filter((a) => a.at <= stop).map((a) => a.key),
        after: added.filter((a) => a.at > stop).length,
      };
    });
    expect(result.during, 'teselas pedidas durante el desplazamiento').toEqual([]);
    expect(result.after, 'teselas pedidas al parar').toBeGreaterThan(0);
  });
});
