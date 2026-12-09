/**
 * Búsqueda en la interfaz (F-04, T-30): funciones puras. La interfaz pide al motor tramos de páginas
 * desde la actual, con vuelta, y junta lo que llega en orden de documento (tasks.md, «Búsqueda sin
 * acentos», punto 6).
 */
import type { Area, SearchMatch } from '../../engine/engine';

export const CHUNK_PAGES = 25;

/** Coincidencias de la búsqueda en una página: sus cajas y si es la actual (resaltado naranja). */
export interface PageMatch {
  areas: Area[];
  current: boolean;
}

/** Las coincidencias de cada página, con la actual marcada. */
export function matchesByPage(list: readonly SearchMatch[], current: number): Map<number, PageMatch[]> {
  const byPage = new Map<number, PageMatch[]>();
  list.forEach((m, i) => {
    let page = byPage.get(m.page);
    if (!page) byPage.set(m.page, (page = []));
    page.push({ areas: m.areas, current: i === current });
  });
  return byPage;
}

/** Tramos [from, to) de `size` páginas, desde `start` hasta el final y luego desde el principio. */
export function chunkOrder(start: number, count: number, size = CHUNK_PAGES): [number, number][] {
  const first = start >= 0 && start < count ? start : 0;
  const chunks: [number, number][] = [];
  for (let from = first; from < count; from += size) chunks.push([from, Math.min(count, from + size)]);
  for (let from = 0; from < first; from += size) chunks.push([from, Math.min(first, from + size)]);
  return chunks;
}

/** Junta las coincidencias de un tramo con las que ya había, en orden de página. Dentro de cada
 *  página se conserva el orden del motor (el del texto). */
export function mergeMatches(list: readonly SearchMatch[], incoming: readonly SearchMatch[]): SearchMatch[] {
  if (incoming.length === 0) return list as SearchMatch[];
  const page = incoming[0].page;
  const at = list.findIndex((m) => m.page > page);
  const cut = at < 0 ? list.length : at;
  return [...list.slice(0, cut), ...incoming, ...list.slice(cut)];
}

/** La primera coincidencia en la página `page` o después; si no hay, la primera del documento. */
export function firstFrom(list: readonly SearchMatch[], page: number): number {
  if (list.length === 0) return -1;
  const i = list.findIndex((m) => m.page >= page);
  return i >= 0 ? i : 0;
}

/** Siguiente (`1`) o anterior (`-1`), con vuelta al principio. */
export function stepMatch(current: number, total: number, direction: 1 | -1): number {
  if (total === 0) return -1;
  return (((current + direction) % total) + total) % total;
}
