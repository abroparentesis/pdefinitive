/**
 * Modelo de zum (F-02, T-19). Funciones puras: de un modo de zum a px CSS por punto, los pasos del
 * teclado y de la rueda, el porcentaje escrito y el anclaje que evita que salte la vista.
 */
import type { Zoom } from '../../platform/appdata';
import type { Size } from '../../engine/engine';
import { MARGIN, positionAt, type Layout } from './layout';

export type { Zoom };

/** 100 % es el tamaño real: 1 pt = 1/72 de pulgada = 4/3 px CSS. */
export const PX_PER_PT = 4 / 3;
export const MIN_PERCENT = 25;
export const MAX_PERCENT = 400;
/** La lista del botón de zum (spec, F-02). */
export const PRESETS: readonly number[] = [50, 75, 100, 125, 150, 200, 300, 400];
/** Al abrir, ajustar al ancho no pasa del 150 %, como en H0. Elegido en la lista, llena el ancho
 *  hasta el 400 % (decisión del mantenedor, 2026-12-08). */
export const WIDTH_CAP_PERCENT = 150;
export const DEFAULT_ZOOM: Zoom = { mode: 'width', capped: true };

/** Pasos de Ctrl++ y Ctrl+−: la lista, y el mínimo por debajo. */
const STEPS: readonly number[] = [MIN_PERCENT, ...PRESETS];
/** Factor de la rueda por píxel: una muesca (unos 100 px) es ×1,22. */
const WHEEL_PER_PIXEL = 0.002;
/** Una línea de rueda (Firefox, `deltaMode` 1) son unos 33 px; una página, una vista. */
const WHEEL_LINE = 100 / 3;
const WHEEL_PAGE = 800;

const clampPercent = (p: number) => Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, p));
export const percentOf = (scale: number) => (scale / PX_PER_PT) * 100;
const scaleOf = (percent: number) => (clampPercent(percent) * PX_PER_PT) / 100;

/**
 * Px CSS por punto de un zum, para una vista de `view` px CSS y páginas de `sizes` puntos, ya
 * giradas. Ajustar al ancho usa la página más ancha; ajustar a la página, la más ancha y la más alta.
 */
export function zoomScale(zoom: Zoom, sizes: readonly Size[], view: Size): number {
  if (zoom.mode === 'percent') return scaleOf(zoom.percent);
  const widest = sizes.reduce((m, s) => Math.max(m, s.width), 0);
  const tallest = sizes.reduce((m, s) => Math.max(m, s.height), 0);
  const usableWidth = Math.max(0, view.width - 2 * MARGIN);
  const usableHeight = Math.max(0, view.height - 2 * MARGIN);
  const byWidth = widest > 0 ? usableWidth / widest : 0;
  if (zoom.mode === 'width') {
    return scaleOf(zoom.capped ? Math.min(WIDTH_CAP_PERCENT, percentOf(byWidth)) : percentOf(byWidth));
  }
  const byHeight = tallest > 0 ? usableHeight / tallest : 0;
  return scaleOf(percentOf(Math.min(byWidth, byHeight)));
}

/** Ctrl++ (`+1`) o Ctrl+− (`-1`): el siguiente valor de la lista por encima o por debajo. */
export function stepZoom(scale: number, direction: 1 | -1): Zoom {
  const current = percentOf(scale);
  const epsilon = 1e-3;
  const next =
    direction > 0
      ? (STEPS.find((p) => p > current + epsilon) ?? MAX_PERCENT)
      : ([...STEPS].reverse().find((p) => p < current - epsilon) ?? MIN_PERCENT);
  return { mode: 'percent', percent: next };
}

/** Ctrl+rueda o pellizco: proporcional al giro de la rueda (`deltaY` en el `deltaMode` del evento). */
export function wheelZoom(scale: number, deltaY: number, deltaMode: number): Zoom {
  const pixels = deltaMode === 1 ? deltaY * WHEEL_LINE : deltaMode === 2 ? deltaY * WHEEL_PAGE : deltaY;
  return { mode: 'percent', percent: clampPercent(percentOf(scale) * Math.exp(-pixels * WHEEL_PER_PIXEL)) };
}

/**
 * El pellizco del touchpad llega como deltaY pequeños: más de esto por evento es una rueda (una muesca
 * son unos 100 px). Con la máquina cargada, Chromium junta varios eventos en uno: con la CPU frenada
 * ×6, deltaY de hasta −11 (cierre de H1, CI de Linux). 50 px es un pellizco de ×1,65 en un evento.
 */
const PINCH_MAX_DELTA = 50;

/**
 * Ctrl+rueda que es un pellizco del touchpad. Chromium (también WebView2) y Firefox lo mandan así:
 * con `ctrlKey` pero sin la tecla Ctrl pulsada (`ctrlHeld`), en píxeles y con deltaY pequeños
 * (el criterio de pdf.js). Una muesca de rueda son unos 100 px.
 */
export function isPinchWheel(
  event: { ctrlKey: boolean; deltaMode: number; deltaX: number; deltaY: number },
  ctrlHeld: boolean,
): boolean {
  return (
    event.ctrlKey &&
    !ctrlHeld &&
    event.deltaMode === 0 &&
    event.deltaX === 0 &&
    Math.abs(event.deltaY) < PINCH_MAX_DELTA
  );
}

/** Zum de un pellizco del touchpad: sigue a los dedos. El navegador manda deltaY = −100·ln(escala). */
export function pinchWheelZoom(scale: number, deltaY: number): Zoom {
  return { mode: 'percent', percent: clampPercent(percentOf(scale) * Math.exp(-deltaY / 100)) };
}

/** Porcentaje escrito: «150», «150 %», «87,5». Fuera de 25–400 se lleva al límite; si no es un
 *  número, `null`. */
export function parsePercent(text: string): number | null {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*%?\s*$/.exec(text);
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  return Number.isFinite(value) ? clampPercent(value) : null;
}

/**
 * Desde dónde calcula el siguiente cambio de zum el desplazamiento anclado: el exacto del cambio
 * anterior (`last`) si la vista sigue ahí, o el que tiene (`now`). El contenedor redondea su
 * desplazamiento a píxeles enteros; en un pellizco, con muchos cambios seguidos, partir de lo
 * redondeado acumulaba el error de cada paso (4,5 px en un test de CA4).
 */
export function zoomScrollBase(
  now: { left: number; top: number },
  last: { left: number; top: number } | null,
): { left: number; top: number } {
  const there = last !== null && Math.abs(now.left - last.left) < 1 && Math.abs(now.top - last.top) < 1;
  return there ? last : now;
}

/**
 * Desplazamiento que deja bajo `anchor` (px CSS desde la esquina de la vista) el mismo punto del
 * documento al pasar de la maquetación `before` a `after` (spec, F-02: al cambiar el zum no salta la
 * vista). El punto se cuenta en fracciones de su página, así que vale con cualquier zum.
 */
export function anchoredScroll(
  before: Layout,
  after: Layout,
  scroll: { left: number; top: number },
  anchor: { x: number; y: number },
): { left: number; top: number } {
  if (before.tops.length === 0 || after.tops.length === 0) return { left: 0, top: 0 };
  const docY = scroll.top + anchor.y;
  const docX = scroll.left + anchor.x;
  const { page } = positionAt(before, docY);
  const fy = before.heights[page] > 0 ? (docY - before.tops[page]) / before.heights[page] : 0;
  const fx = before.widths[page] > 0 ? (docX - before.lefts[page]) / before.widths[page] : 0;
  return {
    left: Math.max(0, after.lefts[page] + fx * after.widths[page] - anchor.x),
    top: Math.max(0, after.tops[page] + fy * after.heights[page] - anchor.y),
  };
}
