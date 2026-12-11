/**
 * Historial de cambios de una pestaña (spec 002, P1; tasks.md, «Lista de cambios, deshacer y D-02»),
 * sin DOM ni motor: los pasos que deshace y rehace Ctrl+Z, sus cambios netos (para guardar y para la
 * caída del Worker) y la vista Anotaciones sobre el fichero tal como está guardado.
 */
import type { AnnotationEntry, AnnotationKey, MarkSubtype, Rect, Rgb } from '../../engine/engine';

/** Una marca creada en la sesión: lo que hace falta para crearla otra vez igual y para listarla. */
export interface Created {
  page: number;
  key: AnnotationKey;
  subtype: MarkSubtype;
  /** Su `/NM`. */
  name: string;
  color: Rgb;
  /** Cuadriláteros que calculó el motor: rehacer tras una caída y D-02 no vuelven a la selección. */
  quads: Rect[];
  /** Texto que tenía la selección (vista Anotaciones). */
  text: string;
  /** Esquina superior izquierda en la página mostrada (fracciones), para ordenar la lista. */
  top: number;
  left: number;
}

/** Un cambio y lo que hace falta para deshacerlo (tasks.md, tabla de cambios). */
export type Change =
  | { kind: 'create'; mark: Created }
  | { kind: 'color'; page: number; key: AnnotationKey; from: Rgb; to: Rgb }
  | { kind: 'delete'; page: number; key: AnnotationKey };

/** Lo que deshace un Ctrl+Z: una selección que cruza dos páginas son dos marcas en un paso. */
export type Step = readonly Change[];

/** Cambios netos: lo que hay que aplicar a los bytes guardados para tener lo que se ve. */
export type NetChange =
  | { kind: 'create'; mark: Created }
  | { kind: 'color'; page: number; key: AnnotationKey; color: Rgb }
  | { kind: 'delete'; page: number; key: AnnotationKey };

/** Pila de hechos y de deshechos. Un paso nuevo vacía la de deshechos. */
export class History {
  done: Step[] = [];
  undone: Step[] = [];

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  counts(): { undo: number; redo: number } {
    return { undo: this.done.length, redo: this.undone.length };
  }

  push(step: Step): void {
    this.done = [...this.done, step];
    this.undone = [];
  }

  /** Saca el último paso hecho (para deshacerlo), o `null`. */
  undo(): Step | null {
    const step = this.done.at(-1);
    if (!step) return null;
    this.done = this.done.slice(0, -1);
    this.undone = [...this.undone, step];
    return step;
  }

  /** Saca el último paso deshecho (para hacerlo otra vez), o `null`. */
  redo(): Step | null {
    const step = this.undone.at(-1);
    if (!step) return null;
    this.undone = this.undone.slice(0, -1);
    this.done = [...this.done, step];
    return step;
  }

  clear(): void {
    this.done = [];
    this.undone = [];
  }
}

const sameColor = (a: Rgb, b: Rgb) => a.r === b.r && a.g === b.g && a.b === b.b;

/**
 * Los hechos, compactados: crear y luego editar es crear con lo último; crear y borrar no es nada;
 * varias ediciones son la última, y ninguna si deja el color que tenía; borrar lo que traía el fichero
 * es borrar. En el orden en que apareció cada anotación.
 */
export function netChanges(steps: readonly Step[]): NetChange[] {
  const slots = new Map<string, { net: NetChange | null; original: Rgb | null }>();
  for (const change of steps.flat()) {
    const page = change.kind === 'create' ? change.mark.page : change.page;
    const key = change.kind === 'create' ? change.mark.key : change.key;
    const id = `${page}\u0000${key}`;
    const slot = slots.get(id);
    switch (change.kind) {
      case 'create':
        slots.set(id, { net: { kind: 'create', mark: change.mark }, original: null });
        break;
      case 'color':
        if (slot?.net?.kind === 'create')
          slot.net = { kind: 'create', mark: { ...slot.net.mark, color: change.to } };
        else if (slot?.net?.kind === 'color') slot.net = { ...slot.net, color: change.to };
        else if (!slot)
          slots.set(id, { net: { kind: 'color', page, key, color: change.to }, original: change.from });
        break;
      case 'delete':
        if (slot?.net?.kind === 'create') slot.net = null;
        else slots.set(id, { net: { kind: 'delete', page, key }, original: slot?.original ?? null });
        break;
    }
  }
  const nets: NetChange[] = [];
  for (const { net, original } of slots.values()) {
    if (!net) continue;
    if (net.kind === 'color' && original && sameColor(net.color, original)) continue;
    nets.push(net);
  }
  return nets;
}

/** Texto de una entrada: en una línea y con los 200 primeros caracteres, como los que da el motor. */
export const entryText = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 200);

/**
 * La vista Anotaciones: las entradas del fichero tal como está guardado, con los cambios de la sesión
 * encima (quita lo borrado, cambia lo editado y añade lo creado), en orden de página y de posición.
 */
export function overlayEntries(base: readonly AnnotationEntry[], steps: readonly Step[]): AnnotationEntry[] {
  const nets = netChanges(steps);
  if (nets.length === 0) return base as AnnotationEntry[];
  const id = (page: number, key: string) => `${page}\u0000${key}`;
  const deleted = new Set<string>();
  const colors = new Map<string, Rgb>();
  const added: AnnotationEntry[] = [];
  for (const net of nets) {
    if (net.kind === 'delete') deleted.add(id(net.page, net.key));
    else if (net.kind === 'color') colors.set(id(net.page, net.key), net.color);
    else {
      const m = net.mark;
      added.push({
        key: m.key,
        subtype: m.subtype,
        page: m.page,
        color: m.color,
        top: m.top,
        left: m.left,
        text: entryText(m.text),
        contents: '',
      });
    }
  }
  const kept = base
    .filter((e) => !deleted.has(id(e.page, e.key)))
    .map((e) => {
      const color = colors.get(id(e.page, e.key));
      return color ? { ...e, color } : e;
    });
  return [...kept, ...added].sort((a, b) => a.page - b.page || a.top - b.top || a.left - b.left);
}
