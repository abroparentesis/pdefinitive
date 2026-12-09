import { describe, expect, it } from 'vitest';
import { MAX_THUMBS_IN_DOM, THUMB_BOX, thumbAt, thumbLayout, thumbRange } from './thumbs';

const A4 = { width: 595.28, height: 841.89 };
const LANDSCAPE = { width: 841.89, height: 595.28 };

describe('thumbLayout', () => {
  it('cada miniatura cabe en su caja, con la proporción de la página', () => {
    const l = thumbLayout([A4, LANDSCAPE]);
    expect(l.heights[0]).toBe(THUMB_BOX.height);
    expect(l.widths[0]).toBe(Math.round((THUMB_BOX.height * A4.width) / A4.height));
    expect(l.widths[1]).toBe(THUMB_BOX.width);
    expect(l.heights[1]).toBe(Math.round((THUMB_BOX.width * LANDSCAPE.height) / LANDSCAPE.width));
    expect(l.tops[1]).toBeGreaterThan(l.tops[0] + l.heights[0]);
    expect(l.totalHeight).toBeGreaterThan(l.tops[1] + l.heights[1]);
  });
});

describe('thumbRange', () => {
  const sizes = Array.from({ length: 1005 }, () => A4);
  const l = thumbLayout(sizes);

  it('cubre lo visible y nunca pasa de 30, de arriba abajo del todo', () => {
    let last = 0;
    for (let top = 0; top <= l.totalHeight; top += 400) {
      const r = thumbRange(l, top, 700)!;
      expect(r.end - r.start + 1).toBeLessThanOrEqual(MAX_THUMBS_IN_DOM);
      const first = thumbAt(l, top);
      expect(r.start).toBeLessThanOrEqual(first);
      expect(r.end).toBeGreaterThanOrEqual(Math.min(sizes.length - 1, thumbAt(l, top + 699)));
      last = r.end;
    }
    expect(last).toBe(sizes.length - 1);
  });

  it('con una vista enorme, también 30 como mucho', () => {
    const r = thumbRange(l, 0, 1e6)!;
    expect(r.end - r.start + 1).toBe(MAX_THUMBS_IN_DOM);
  });

  it('sin páginas o sin alto, nada', () => {
    expect(thumbRange(thumbLayout([]), 0, 700)).toBeNull();
    expect(thumbRange(l, 0, 0)).toBeNull();
  });
});
