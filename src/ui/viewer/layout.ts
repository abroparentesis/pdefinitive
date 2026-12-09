/**
 * Disposición del desplazamiento continuo (F-02, CA2): dónde va cada página y cuáles se montan.
 * Sin DOM. Solo las páginas visibles, más una por arriba y otra por abajo, y nunca más de
 * `MAX_PAGES_IN_DOM`.
 *
 * Nitidez (CA4): todo se cuenta en píxeles de dispositivo enteros y se pasa a px CSS dividiendo por
 * `devicePixelRatio`. Así cada página cae en píxel de dispositivo entero y su caja mide exactamente
 * lo que el mapa de bits del motor (`bitmapSize`), y el navegador lo pinta 1:1, sin reescalar.
 */
import { bitmapSize, type Size } from '../../engine/engine';

export const MARGIN = 16; // px alrededor del documento
export const GAP = 12; // px entre páginas
// Ajustar al ancho al abrir, sin pasar del 150 % (spec): 100 % = 4/3 px CSS por punto, así que 2 px por punto.
// Es la escala si no se da otra; los modos de zum están en zoom.ts.
export const MAX_SCALE = 2;
export const MAX_PAGES_IN_DOM = 10;
export const RESERVE_PAGES = 1; // por cada lado de las visibles
// Tope del mapa de bits de cada página (tasks.md, «Pintado a zum alto»). La vista con que se abre (ajustar al
// ancho, hasta 150 %) no lo alcanza con devicePixelRatio de hasta 2 en A4 ni en Carta: lo más grande, un A4 a
// 150 % con devicePixelRatio 2, mide 2.381 × 3.368 px (8,02 MP). Por encima, la página se ve
// ampliada; las teselas nítidas llegan con T-20.
export const MAX_BASE_PIXELS = 8_500_000;
export const MAX_BASE_SIDE = 4096;
// Resolución (tasks.md, «Pintado a zum alto»; RNF-03): las páginas montadas que no se ven ni van a
// verse enseguida bajan a como mucho 1 MP mientras se desplaza, y en reposo se liberan.
export const LOW_RES_PIXELS = 1_000_000;
export const REST_MS = 1000; // sin desplazamiento durante este tiempo, la vista está en reposo
/** Con teselas, la base vuelve al tope solo si el desplazamiento dura esto seguido: en un salto o un
 *  desplazamiento corto, las teselas llegan antes y la base al tope solo las retrasaría (CA4). */
export const SUSTAINED_SCROLL_MS = 150;

/**
 * Lo que guarda el lienzo de una página: la resolución completa (hasta el tope), la baja (como mucho
 * `LOW_RES_PIXELS`) o nada.
 */
export type Resolution = 'full' | 'low' | 'none';

export interface Layout {
  scale: number; // px CSS por punto (el zum)
  dpr: number; // devicePixelRatio con que se calculó
  // En px CSS, múltiplos de 1/dpr: caen en píxel de dispositivo entero.
  tops: Float64Array;
  lefts: Float64Array;
  widths: Float64Array;
  heights: Float64Array;
  /** Píxeles de dispositivo por punto con que se pinta cada página: zum × dpr, con el tope. */
  renderScales: Float64Array;
  totalHeight: number;
  /** Ancho de la pista: el de la vista o, si una página no cabe, esa página más los márgenes. */
  totalWidth: number;
}

/** Escala de pintado que no pasa del tope de la base, contada con el redondeo del motor. */
export function cappedScale(size: Size, scale: number, maxPixels = MAX_BASE_PIXELS): number {
  let s = Math.min(
    scale,
    MAX_BASE_SIDE / Math.max(size.width, size.height),
    Math.sqrt(maxPixels / (size.width * size.height)),
  );
  const over = (b: Size) => b.width * b.height > maxPixels || Math.max(b.width, b.height) > MAX_BASE_SIDE;
  while (s > 0 && over(bitmapSize(size, s))) s *= 0.999;
  return s;
}

/** Escala de la baja resolución: la de pintado, sin pasar de `LOW_RES_PIXELS`. */
export function lowScale(size: Size, scale: number): number {
  return cappedScale(size, scale, LOW_RES_PIXELS);
}

/**
 * Maquetación de páginas de `sizes` puntos (ya giradas) en una vista de `availableWidth` px CSS, a
 * `zoomScale` px CSS por punto; sin ella, ajustar al ancho hasta el 150 %.
 */
export function computeLayout(
  sizes: readonly Size[],
  availableWidth: number,
  dpr = 1,
  zoomScale?: number,
): Layout {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const n = sizes.length;
  const maxWidth = sizes.reduce((m, s) => Math.max(m, s.width), 0);
  const usable = Math.max(0, availableWidth - 2 * MARGIN);
  const fit = maxWidth > 0 && usable > 0 ? Math.min(MAX_SCALE, usable / maxWidth) : 0;
  const scale =
    zoomScale !== undefined && Number.isFinite(zoomScale) && zoomScale > 0 && n > 0 ? zoomScale : fit;
  const device = scale * ratio;
  const view = Math.round(availableWidth * ratio);
  const margin = Math.round(MARGIN * ratio);
  const gap = Math.round(GAP * ratio);
  const tops = new Float64Array(n);
  const lefts = new Float64Array(n);
  const widths = new Float64Array(n);
  const heights = new Float64Array(n);
  const renderScales = new Float64Array(n);
  const boxes = sizes.map((s) => (device > 0 ? bitmapSize(s, device) : { width: 0, height: 0 }));
  // Si una página no cabe a lo ancho, la pista crece y se desplaza también en horizontal.
  const widest = boxes.reduce((m, b) => Math.max(m, b.width), 0);
  const track = Math.max(view, widest > 0 ? widest + 2 * margin : 0);
  let y = margin; // en píxeles de dispositivo
  for (let i = 0; i < n; i++) {
    const box = boxes[i];
    tops[i] = y / ratio;
    lefts[i] = Math.max(0, Math.round((track - box.width) / 2)) / ratio;
    widths[i] = box.width / ratio;
    heights[i] = box.height / ratio;
    renderScales[i] = device > 0 ? cappedScale(sizes[i], device) : 0;
    y += box.height + gap;
  }
  const totalHeight = n > 0 ? (y - gap + margin) / ratio : 0;
  return {
    scale,
    dpr: ratio,
    tops,
    lefts,
    widths,
    heights,
    renderScales,
    totalHeight,
    totalWidth: track / ratio,
  };
}

/** Primer índice cuya parte inferior queda por debajo de `y` (búsqueda binaria). */
function firstEndingAfter(l: Layout, y: number): number {
  let low = 0;
  let high = l.tops.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (l.tops[mid] + l.heights[mid] > y) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** Último índice que empieza por encima de `y`. */
function lastStartingBefore(l: Layout, y: number): number {
  let low = 0;
  let high = l.tops.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (l.tops[mid] < y) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** Posición en el documento para un desplazamiento: la página que ocupa el borde superior de la vista
 *  y qué parte de ella queda por encima, en fracción de su alto (F-07). No depende del zum. */
export function positionAt(l: Layout, scrollTop: number): { page: number; offset: number } {
  if (l.tops.length === 0) return { page: 0, offset: 0 };
  const page = firstEndingAfter(l, scrollTop);
  const height = l.heights[page];
  return { page, offset: height > 0 ? (scrollTop - l.tops[page]) / height : 0 };
}

/** Desplazamiento que deja la vista en una posición guardada. */
export function scrollTopFor(l: Layout, position: { page: number; offset: number }): number {
  const n = l.tops.length;
  if (n === 0) return 0;
  const page = Math.min(n - 1, Math.max(0, Math.floor(position.page)));
  return l.tops[page] + position.offset * l.heights[page];
}

/** Índices (desde 0, inclusivos) de las páginas que se cortan con la vista. */
export function visiblePages(
  l: Layout,
  scrollTop: number,
  viewHeight: number,
): { first: number; last: number } | null {
  if (l.tops.length === 0 || l.scale <= 0 || viewHeight <= 0) return null;
  const first = firstEndingAfter(l, scrollTop);
  return { first, last: Math.max(first, lastStartingBefore(l, scrollTop + viewHeight)) };
}

/**
 * Resolución que pide una página montada (tasks.md, «Pintado a zum alto»): completa si se ve y, al
 * desplazarse, también la siguiente en el sentido del desplazamiento (precarga); baja para el resto
 * mientras se desplaza; nada en reposo.
 */
export function resolutionFor(
  index: number,
  visible: { first: number; last: number },
  scrolling: boolean,
  direction: 1 | -1,
  /** La página lleva teselas de detalle (tiles.ts): en reposo, lo nítido son ellas, y su base baja
   *  a baja resolución (palanca de memoria de CA5, tasks.md). */
  tiled = false,
): Resolution {
  if (index >= visible.first && index <= visible.last) return tiled && !scrolling ? 'low' : 'full';
  if (!scrolling) return 'none';
  return index === (direction > 0 ? visible.last + 1 : visible.first - 1) ? 'full' : 'low';
}

/** Índices (desde 0, inclusivos) de las páginas que se montan en el DOM. */
export function mountedPages(
  l: Layout,
  scrollTop: number,
  viewHeight: number,
): { start: number; end: number } | null {
  const n = l.tops.length;
  if (n === 0 || l.scale <= 0 || viewHeight <= 0) return null;
  const first = firstEndingAfter(l, scrollTop);
  const last = Math.max(first, lastStartingBefore(l, scrollTop + viewHeight));
  if (last - first + 1 >= MAX_PAGES_IN_DOM) return { start: first, end: first + MAX_PAGES_IN_DOM - 1 };
  const start = Math.max(0, first - RESERVE_PAGES);
  const end = Math.min(n - 1, last + RESERVE_PAGES, start + MAX_PAGES_IN_DOM - 1);
  return { start, end };
}
