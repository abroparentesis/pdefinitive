/**
 * Miniaturas del panel lateral (spec 001, F-03), sin DOM: dónde va cada una en la lista y cuáles se
 * montan. Virtualizadas: nunca más de 30 en el DOM.
 */
import type { Size } from '../../engine/engine';

export const MAX_THUMBS_IN_DOM = 30;
/** Caja en px CSS en la que cabe cada miniatura, con la proporción de su página. */
export const THUMB_BOX: Size = { width: 150, height: 200 };
/** Alto del número de página bajo cada miniatura, y separación entre una y la siguiente. */
export const THUMB_LABEL = 22;
export const THUMB_GAP = 10;
export const THUMB_PADDING = 12;
/** Miniaturas de más por encima y por debajo de las visibles. */
const OVERSCAN = 2;

export interface ThumbLayout {
  tops: Float64Array;
  widths: Float64Array;
  heights: Float64Array;
  totalHeight: number;
}

export function thumbLayout(sizes: readonly Size[]): ThumbLayout {
  const n = sizes.length;
  const tops = new Float64Array(n);
  const widths = new Float64Array(n);
  const heights = new Float64Array(n);
  let y = THUMB_PADDING;
  for (let i = 0; i < n; i++) {
    const { width, height } = sizes[i];
    const s = Math.min(THUMB_BOX.width / width, THUMB_BOX.height / height);
    widths[i] = Math.max(1, Math.round(width * s));
    heights[i] = Math.max(1, Math.round(height * s));
    tops[i] = y;
    y += heights[i] + THUMB_LABEL + THUMB_GAP;
  }
  return { tops, widths, heights, totalHeight: y - THUMB_GAP + THUMB_PADDING };
}

/** Índice de la miniatura que ocupa la altura `y` de la lista (o la anterior, entre dos). */
export function thumbAt(l: ThumbLayout, y: number): number {
  let lo = 0;
  let hi = l.tops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (l.tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Miniaturas que se montan para la vista de la lista: las visibles y dos más por cada lado, sin
 *  pasar de 30. */
export function thumbRange(
  l: ThumbLayout,
  scrollTop: number,
  viewHeight: number,
): { start: number; end: number } | null {
  const n = l.tops.length;
  if (n === 0 || viewHeight <= 0) return null;
  const first = thumbAt(l, scrollTop);
  const last = thumbAt(l, scrollTop + viewHeight);
  const start = Math.max(0, first - OVERSCAN);
  const end = Math.min(n - 1, last + OVERSCAN, start + MAX_THUMBS_IN_DOM - 1);
  return { start, end };
}
