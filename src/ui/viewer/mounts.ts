// Gancho de pruebas (D-03): montajes y desmontajes del visor, de cada página y de su capa de texto,
// en orden, con el motivo de cada montaje de la capa. Sirve para saber si la capa de una página que se
// ve se rehace sin que el usuario desplace, haga zum, gire o cambie de pestaña (se le perdería la
// selección a mitad). Solo apunta con el gancho activo (`?harness`); sin él no guarda nada.

export type MountWhat = 'viewer' | 'page' | 'text-layer' | 'tab' | 'note' | 'paint';

export interface MountEvent {
  /** performance.now(), en ms. */
  at: number;
  what: MountWhat;
  /** Montado (true) o desmontado (false); en 'tab', 'note' y 'paint', sin sentido. */
  mounted: boolean;
  /** Documento del motor. */
  doc: number | null;
  /** Página, desde 0 (página y capa de texto). */
  page?: number;
  /** Número de la instancia del componente, para distinguir una montada de nuevo. */
  serial?: number;
  /** Lo demás: trozos de texto de la capa, estado de la pestaña, una etiqueta de la prueba, la
   *  revisión pintada ('paint': un pintado a resolución completa, «r3»). */
  detail?: string;
}

let events: MountEvent[] | null = null;
let serials = 0;

/** Empieza a apuntar (solo el gancho de pruebas lo llama). */
export function traceMounts(): void {
  events ??= [];
}

/** Número de instancia de un componente: cada montaje, el suyo. */
export function nextSerial(): number {
  return ++serials;
}

export function noteMount(event: Omit<MountEvent, 'at'>): void {
  events?.push({ at: Math.round(performance.now()), ...event });
}

export function mountEvents(): MountEvent[] {
  return events ? events.slice() : [];
}

export interface LayerMount {
  at: number;
  doc: number | null;
  page: number;
  serial: number;
  reason: string;
}

/**
 * Cada montaje de una capa de texto con su motivo, según lo que pasó desde el anterior de esa página
 * de ese documento:
 * - `primera`: no la había;
 * - `visor: cambio de pestaña`: el visor del documento se desmontó y entre medias se montó el de otro;
 * - `visor: rehecho en la misma pestaña`: el visor del documento se rehízo sin pasar por otro;
 * - `página: desmontada y montada`: la página salió de las montadas y volvió;
 * - `capa: rehecha en la misma página`: la página siguió montada y su capa no.
 */
export function layerMounts(list: readonly MountEvent[]): LayerMount[] {
  const out: LayerMount[] = [];
  const last = new Map<string, number>();
  list.forEach((event, i) => {
    if (event.what !== 'text-layer' || !event.mounted || event.page === undefined) return;
    const key = `${event.doc}:${event.page}`;
    const previous = last.get(key);
    last.set(key, i);
    let reason = 'primera';
    if (previous !== undefined) {
      const between = list.slice(previous + 1, i);
      const viewerBack = between.findIndex((e) => e.what === 'viewer' && e.mounted && e.doc === event.doc);
      if (viewerBack >= 0) {
        const other = between
          .slice(0, viewerBack)
          .some((e) => e.what === 'viewer' && e.mounted && e.doc !== event.doc);
        reason = other ? 'visor: cambio de pestaña' : 'visor: rehecho en la misma pestaña';
      } else if (
        between.some((e) => e.what === 'page' && e.mounted && e.doc === event.doc && e.page === event.page)
      )
        reason = 'página: desmontada y montada';
      else reason = 'capa: rehecha en la misma página';
    }
    out.push({ at: event.at, doc: event.doc, page: event.page, serial: event.serial ?? 0, reason });
  });
  return out;
}
