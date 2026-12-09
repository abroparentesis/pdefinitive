import { describe, expect, test } from 'vitest';
import { computeLayout } from './layout';
import {
  MAX_CANVAS_AREA,
  MAX_CANVAS_SIDE,
  TILE_SIZE,
  gridTiles,
  needsTiles,
  planTiles,
  type Tile,
} from './tiles';
import { PX_PER_PT } from './zoom';

const a4 = { width: 595.28, height: 841.89 };
const pages = Array.from({ length: 30 }, () => a4);
const scaleAt = (percent: number) => (percent * PX_PER_PT) / 100;

/** Unión de las teselas: cada píxel de `area` está cubierto exactamente una vez. */
function coverage(tiles: Tile[], area: { x0: number; y0: number; x1: number; y1: number }) {
  let missing = 0;
  let twice = 0;
  for (let y = area.y0; y < area.y1; y += 7) {
    for (let x = area.x0; x < area.x1; x += 7) {
      const n = tiles.filter((t) => x >= t.x && x < t.x + t.width && y >= t.y && y < t.y + t.height).length;
      if (n === 0) missing++;
      if (n > 1) twice++;
    }
  }
  return { missing, twice };
}

describe('detail tiles (tasks.md «Pintado a zum alto», T-20)', () => {
  test('only pages whose screen scale goes past the base cap need tiles', () => {
    expect(needsTiles(computeLayout(pages, 1280, 2, scaleAt(150)), 0)).toBe(false); // 8,02 MP
    expect(needsTiles(computeLayout(pages, 1280, 1, scaleAt(300)), 0)).toBe(false); // 8,0 MP: aún cabe
    expect(needsTiles(computeLayout(pages, 1280, 1.5, scaleAt(300)), 0)).toBe(true);
    expect(needsTiles(computeLayout(pages, 1280, 2, scaleAt(400)), 0)).toBe(true);
  });

  test('the grid: tiles of at most 1,024 px, inside the page, covering the area once', () => {
    const page = { width: 6350, height: 8981 }; // A4 a 400 % con devicePixelRatio 2
    const area = { x0: 900, y0: 2000, x1: 3700, y1: 4100 };
    const tiles = gridTiles(page, area);
    expect(coverage(tiles, area)).toEqual({ missing: 0, twice: 0 });
    for (const t of tiles) {
      expect(t.x % TILE_SIZE).toBe(0);
      expect(t.y % TILE_SIZE).toBe(0);
      expect(t.width).toBeLessThanOrEqual(TILE_SIZE);
      expect(t.x + t.width).toBeLessThanOrEqual(page.width);
      expect(t.y + t.height).toBeLessThanOrEqual(page.height);
    }
    // En el borde de la página, la tesela se recorta a la página.
    const edge = gridTiles(page, { x0: 6200, y0: 8900, x1: 7000, y1: 9500 });
    expect(edge).toEqual([{ key: '6:8', x: 6144, y: 8192, width: 206, height: 789 }]);
    expect(gridTiles(page, { x0: 7000, y0: 0, x1: 8000, y1: 10 })).toEqual([]);
  });

  test.each([
    [1.5, 300],
    [2, 300],
    [1.5, 400],
    [2, 400],
  ])(
    'dpr %s at %s percent: the visible part is covered; with the margin, at most twice the screen',
    (dpr, percent) => {
      const l = computeLayout(pages, 1280, dpr, scaleAt(percent));
      const view = { left: 200, top: l.tops[3] + l.heights[3] - 300, width: 1280, height: 720 };
      const screen = view.width * dpr * view.height * dpr;
      const withMargin = planTiles(l, view, { margin: true });
      const visibleOnly = planTiles(l, view, { margin: false });
      expect([...withMargin.keys()].sort()).toEqual([3, 4]);
      let total = 0;
      for (const [i, tiles] of withMargin) {
        const W = Math.round(l.widths[i] * dpr);
        const H = Math.round(l.heights[i] * dpr);
        const vis = {
          x0: Math.max(0, Math.floor((view.left - l.lefts[i]) * dpr)),
          y0: Math.max(0, Math.floor((view.top - l.tops[i]) * dpr)),
          x1: Math.min(W, Math.ceil((view.left + view.width - l.lefts[i]) * dpr)),
          y1: Math.min(H, Math.ceil((view.top + view.height - l.tops[i]) * dpr)),
        };
        expect(coverage(visibleOnly.get(i)!, vis).missing).toBe(0);
        expect(coverage(tiles, vis).missing).toBe(0);
        // Primero las que se ven; las del margen, detrás.
        const firstMargin = tiles.findIndex((t) => !t.visible);
        if (firstMargin >= 0) expect(tiles.slice(firstMargin).every((t) => !t.visible)).toBe(true);
        expect(visibleOnly.get(i)!.every((t) => t.visible)).toBe(true);
        for (const t of tiles) {
          expect(t.width).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
          expect(t.width * t.height).toBeLessThanOrEqual(MAX_CANVAS_AREA);
          total += t.width * t.height;
        }
      }
      const visibleTotal = [...visibleOnly.values()].flat().reduce((s, t) => s + t.width * t.height, 0);
      expect(total).toBeLessThanOrEqual(Math.max(2 * screen, visibleTotal));
      expect(total).toBeGreaterThanOrEqual(visibleTotal);
    },
  );

  test('no plan for pages that do not need tiles, nor without a view', () => {
    const l = computeLayout(pages, 1280, 2, scaleAt(150));
    expect(planTiles(l, { left: 0, top: 0, width: 1280, height: 720 }, { margin: true }).size).toBe(0);
    const big = computeLayout(pages, 1280, 2, scaleAt(400));
    expect(planTiles(big, { left: 0, top: 0, width: 0, height: 0 }, { margin: true }).size).toBe(0);
  });
});
