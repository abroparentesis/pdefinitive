/**
 * Modelo de pestañas (spec 001, F-06), sin DOM: abrir sin duplicar un fichero ya abierto, activar,
 * cerrar activando la de al lado y pasar a la siguiente o a la anterior, con vuelta.
 */

export interface TabLike {
  /** Identificador de la pestaña, único en la sesión. */
  uid: number;
  /** El mismo fichero (F-01): ruta en el escritorio; nombre, tamaño y fecha en la web. */
  key: string;
}

export interface Tabs<T extends TabLike> {
  readonly list: readonly T[];
  readonly active: number | null;
}

export const EMPTY_TABS: Tabs<never> = Object.freeze({ list: [], active: null });

export function activeTab<T extends TabLike>(tabs: Tabs<T>): T | null {
  return tabs.list.find((t) => t.uid === tabs.active) ?? null;
}

export function findTab<T extends TabLike>(tabs: Tabs<T>, key: string): T | undefined {
  return tabs.list.find((t) => t.key === key);
}

/** Añade la pestaña al final y la activa. Si su fichero ya está abierto, activa esa otra. */
export function openTab<T extends TabLike>(tabs: Tabs<T>, tab: T): { tabs: Tabs<T>; added: boolean } {
  const existing = findTab(tabs, tab.key);
  if (existing) return { tabs: activateTab(tabs, existing.uid), added: false };
  return { tabs: { list: [...tabs.list, tab], active: tab.uid }, added: true };
}

export function activateTab<T extends TabLike>(tabs: Tabs<T>, uid: number): Tabs<T> {
  if (tabs.active === uid || !tabs.list.some((t) => t.uid === uid)) return tabs;
  return { list: tabs.list, active: uid };
}

/** Cierra una pestaña. Si era la activa, pasa a la de su derecha o, si era la última, a la de su
 *  izquierda. Sin pestañas, ninguna activa. */
export function closeTab<T extends TabLike>(tabs: Tabs<T>, uid: number): Tabs<T> {
  const i = tabs.list.findIndex((t) => t.uid === uid);
  if (i < 0) return tabs;
  const list = tabs.list.filter((t) => t.uid !== uid);
  if (tabs.active !== uid) return { list, active: tabs.active };
  return { list, active: (list[i] ?? list[i - 1])?.uid ?? null };
}

/** Siguiente (`1`) o anterior (`-1`), con vuelta al principio. */
export function cycleTab<T extends TabLike>(tabs: Tabs<T>, step: 1 | -1): Tabs<T> {
  const n = tabs.list.length;
  if (n === 0) return tabs;
  const i = Math.max(
    0,
    tabs.list.findIndex((t) => t.uid === tabs.active),
  );
  return activateTab(tabs, tabs.list[(i + step + n) % n].uid);
}
