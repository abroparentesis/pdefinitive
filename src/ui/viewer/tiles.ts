/**
 * Teselas de detalle (tasks.md, «Pintado a zum alto»; T-20). Sin DOM. Si una página, a escala de
 * pantalla, pasa del tope de su base, la base se ve ampliada y encima van teselas nítidas de la zona
 * visible, en una rejilla fija de 1.024 px de dispositivo de su mapa de bits a escala de pantalla.
 */
import type { Size } from '../../engine/engine';
import type { Layout } from './layout';

export const TILE_SIZE = 1024;
/**
 * La vista cuenta como parada, y se piden teselas, tras TILE_STILL_FRAMES fotogramas seguidos sin
 * desplazamiento y al menos TILE_DELAY_MS desde el último. Por fotogramas y no por un plazo fijo: con
 * la máquina cargada, un fotograma de más de 50 ms bastaba para dar una parada falsa en medio de un
 * desplazamiento seguido y pedir teselas que enseguida quedaban obsoletas. A 60 Hz, unos 33 ms.
 */
export const TILE_STILL_FRAMES = 2;
export const TILE_DELAY_MS = 25;
/** Límites de canvas de WebKit (Safari en iOS, el más estricto). Ningún lienzo los pasa. */
export const MAX_CANVAS_SIDE = 4096;
export const MAX_CANVAS_AREA = 16_777_216;

/** Una tesela: región del mapa de bits de la página a escala de pantalla, en px de dispositivo. */
export interface Tile {
  /** Columna y fila en la rejilla: estable mientras no cambie la escala. */
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Corta la zona visible (si no, es del margen). */
  visible?: boolean;
}

/** Rectángulo en px de dispositivo, con el final excluido. */
export interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** La escala de pantalla de la página pasa del tope de su base. */
export function needsTiles(l: Layout, i: number): boolean {
  return l.renderScales[i] < l.scale * l.dpr * (1 - 1e-9);
}

/** Tamaño del mapa de bits de la página `i` a escala de pantalla: su caja, en px de dispositivo. */
export function pageBitmap(l: Layout, i: number): Size {
  return { width: Math.round(l.widths[i] * l.dpr), height: Math.round(l.heights[i] * l.dpr) };
}

/** Teselas de la rejilla que cortan `area`, recortadas a la página. */
export function gridTiles(page: Size, area: Area): Tile[] {
  const x0 = Math.max(0, area.x0);
  const y0 = Math.max(0, area.y0);
  const x1 = Math.min(page.width, area.x1);
  const y1 = Math.min(page.height, area.y1);
  if (x1 <= x0 || y1 <= y0) return [];
  const tiles: Tile[] = [];
  for (let row = Math.floor(y0 / TILE_SIZE); row * TILE_SIZE < y1; row++) {
    for (let col = Math.floor(x0 / TILE_SIZE); col * TILE_SIZE < x1; col++) {
      const x = col * TILE_SIZE;
      const y = row * TILE_SIZE;
      tiles.push({
        key: `${col}:${row}`,
        x,
        y,
        width: Math.min(TILE_SIZE, page.width - x),
        height: Math.min(TILE_SIZE, page.height - y),
      });
    }
  }
  return tiles;
}

/**
 * Teselas que se quieren para la vista `view` (px CSS de la pista): en cada página visible que las
 * necesita, las que cubren lo que se ve, siempre; con `margin`, además las de media pantalla por
 * encima y por debajo, de la más cercana a la más lejana, mientras el total no pase de dos veces la
 * pantalla (tasks.md, «Presupuesto»). Primero las visibles, que se piden antes.
 */
export function planTiles(
  l: Layout,
  view: { left: number; top: number; width: number; height: number },
  { margin }: { margin: boolean },
): Map<number, Tile[]> {
  const plan = new Map<number, Tile[]>();
  if (view.width <= 0 || view.height <= 0 || l.tops.length === 0) return plan;
  const dpr = l.dpr;
  const screen = view.width * dpr * view.height * dpr;
  const centerY = view.top + view.height / 2;
  const extra = margin ? view.height / 2 : 0;
  const candidates: { page: number; tile: Tile; distance: number }[] = [];
  let used = 0;
  for (let i = 0; i < l.tops.length; i++) {
    if (l.tops[i] >= view.top + view.height + extra) break;
    if (l.tops[i] + l.heights[i] <= view.top - extra || !needsTiles(l, i)) continue;
    const page = pageBitmap(l, i);
    // Zona visible y zona con margen, en px de dispositivo del mapa de bits de la página.
    const toDevice = (left: number, top: number, right: number, bottom: number): Area => ({
      x0: Math.floor((left - l.lefts[i]) * dpr),
      y0: Math.floor((top - l.tops[i]) * dpr),
      x1: Math.ceil((right - l.lefts[i]) * dpr),
      y1: Math.ceil((bottom - l.tops[i]) * dpr),
    });
    const right = view.left + view.width;
    const bottom = view.top + view.height;
    const visible = gridTiles(page, toDevice(view.left, view.top, right, bottom));
    const keys = new Set(visible.map((t) => t.key));
    const tiles = visible.map((t) => ({ ...t, visible: true }));
    if (tiles.length > 0) plan.set(i, tiles);
    used += tiles.reduce((s, t) => s + t.width * t.height, 0);
    if (!margin) continue;
    for (const t of gridTiles(page, toDevice(view.left, view.top - extra, right, bottom + extra))) {
      if (keys.has(t.key)) continue;
      const middle = l.tops[i] + (t.y + t.height / 2) / dpr;
      candidates.push({ page: i, tile: { ...t, visible: false }, distance: Math.abs(middle - centerY) });
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);
  for (const { page, tile } of candidates) {
    const area = tile.width * tile.height;
    if (used + area > 2 * screen) continue;
    used += area;
    const list = plan.get(page) ?? [];
    list.push(tile);
    plan.set(page, list);
  }
  return plan;
}
