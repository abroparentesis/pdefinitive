/**
 * Historial de cambios de una pestaña (spec 002, P1; tasks.md, «Lista de cambios, deshacer y D-02»),
 * sin DOM ni motor: los pasos que deshace y rehace Ctrl+Z, sus cambios netos (para guardar y para la
 * caída del Worker) y la vista Anotaciones sobre el fichero tal como está guardado.
 */
import type {
  AnnotationEdit,
  AnnotationEntry,
  AnnotationKey,
  EditableSubtype,
  NewAnnotation,
  Rect,
  Rgb,
  SaveChange,
} from '../../engine/engine';

/** Una marca o una nota suelta creada en la sesión: lo que hace falta para crearla otra vez igual y
 *  para listarla. */
export interface Created {
  page: number;
  key: AnnotationKey;
  subtype: EditableSubtype;
  /** Su `/NM`. */
  name: string;
  color: Rgb;
  /** Cuadriláteros que calculó el motor (en una nota suelta, su rectángulo): rehacer tras una caída y
   *  D-02 no vuelven a la selección ni al clic. */
  quads: Rect[];
  /** Texto que tenía la selección (vista Anotaciones); vacío en una nota suelta. */
  text: string;
  /** Su nota (`/Contents`): el texto que se aplicó al cerrar su editor, en el mismo paso. */
  contents: string;
  /** Esquina superior izquierda en la página mostrada (fracciones), para ordenar la lista. */
  top: number;
  left: number;
}

/** Un cambio y lo que hace falta para deshacerlo (tasks.md, tabla de cambios). */
export type Change =
  | { kind: 'create'; mark: Created }
  | { kind: 'color'; page: number; key: AnnotationKey; from: Rgb; to: Rgb }
  | { kind: 'contents'; page: number; key: AnnotationKey; from: string; to: string }
  | { kind: 'delete'; page: number; key: AnnotationKey };

/** Lo que deshace un Ctrl+Z: una selección que cruza dos páginas son dos marcas en un paso. */
export type Step = readonly Change[];

/** Cambios netos: lo que hay que aplicar a los bytes guardados para tener lo que se ve. */
export type NetChange =
  | { kind: 'create'; mark: Created }
  | { kind: 'edit'; page: number; key: AnnotationKey; color?: Rgb; contents?: string }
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

  /** Cambia el último paso hecho por `step`: el texto que aplica el editor de nota entra en el paso que
   *  creó su anotación («Nota» desde la pastilla de selección o una nota suelta: un solo Ctrl+Z). */
  amend(step: Step): void {
    if (this.done.length === 0) throw new Error('No hay ningún paso que cambiar.');
    this.done = [...this.done.slice(0, -1), step];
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
 * varias ediciones son la última, y el color o el texto que vuelve a como estaba sale del cambio (si
 * no queda nada, no hay cambio); borrar lo que traía el fichero es borrar. En el orden en que apareció
 * cada anotación.
 */
export function netChanges(steps: readonly Step[]): NetChange[] {
  interface Slot {
    net: NetChange | null;
    /** Color y texto que tenía en el fichero, para ver si una edición vuelve a ellos. */
    color?: Rgb;
    contents?: string;
  }
  const slots = new Map<string, Slot>();
  for (const change of steps.flat()) {
    const page = change.kind === 'create' ? change.mark.page : change.page;
    const key = change.kind === 'create' ? change.mark.key : change.key;
    const id = `${page}\u0000${key}`;
    let slot = slots.get(id);
    switch (change.kind) {
      case 'create':
        slots.set(id, { net: { kind: 'create', mark: change.mark } });
        break;
      case 'color':
      case 'contents': {
        const edit = change.kind === 'color' ? { color: change.to } : { contents: change.to };
        if (slot?.net?.kind === 'create') {
          slot.net = { kind: 'create', mark: { ...slot.net.mark, ...edit } };
          break;
        }
        if (!slot) {
          slot = { net: null };
          slots.set(id, slot);
        }
        if (slot.net?.kind === 'delete') break;
        if (change.kind === 'color' && !('color' in slot)) slot.color = change.from;
        if (change.kind === 'contents' && !('contents' in slot)) slot.contents = change.from;
        slot.net = { kind: 'edit', page, key, ...(slot.net?.kind === 'edit' ? slot.net : {}), ...edit };
        break;
      }
      case 'delete':
        if (slot?.net?.kind === 'create') slot.net = null;
        else slots.set(id, { ...slot, net: { kind: 'delete', page, key } });
        break;
    }
  }
  const nets: NetChange[] = [];
  for (const slot of slots.values()) {
    const net = slot.net;
    if (!net) continue;
    if (net.kind === 'edit') {
      const edit: NetChange = { kind: 'edit', page: net.page, key: net.key };
      if (net.color && !(slot.color && sameColor(net.color, slot.color))) edit.color = net.color;
      if (net.contents !== undefined && net.contents !== slot.contents) edit.contents = net.contents;
      if (edit.color || edit.contents !== undefined) nets.push(edit);
      continue;
    }
    nets.push(net);
  }
  return nets;
}

/** Lo que hay que crear para tener otra vez una marca o una nota de la sesión: con los cuadriláteros
 *  (o el rectángulo, una nota suelta) que dio la vista, no con la selección ni el clic. */
export function annotationOf(mark: Created): NewAnnotation {
  const contents = mark.contents;
  return mark.subtype === 'Text'
    ? { subtype: 'Text', name: mark.name, rect: mark.quads[0], contents }
    : { subtype: mark.subtype, name: mark.name, color: mark.color, quads: mark.quads, contents };
}

/** Los cambios netos como los aplica el motor al guardar (D-02). */
export function saveChangesOf(nets: readonly NetChange[]): SaveChange[] {
  return nets.map((net): SaveChange => {
    switch (net.kind) {
      case 'create':
        return { kind: 'create', page: net.mark.page, annotation: annotationOf(net.mark) };
      case 'edit': {
        const edit: AnnotationEdit = {};
        if (net.color) edit.color = net.color;
        if (net.contents !== undefined) edit.contents = net.contents;
        return { kind: 'edit', page: net.page, key: net.key, edit };
      }
      case 'delete':
        return { kind: 'delete', page: net.page, key: net.key };
    }
  });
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
  const edits = new Map<string, { color?: Rgb; contents?: string }>();
  const added: AnnotationEntry[] = [];
  for (const net of nets) {
    if (net.kind === 'delete') deleted.add(id(net.page, net.key));
    else if (net.kind === 'edit') edits.set(id(net.page, net.key), net);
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
        contents: entryText(m.contents),
      });
    }
  }
  const kept = base
    .filter((e) => !deleted.has(id(e.page, e.key)))
    .map((e) => {
      const edit = edits.get(id(e.page, e.key));
      if (!edit) return e;
      return {
        ...e,
        ...(edit.color ? { color: edit.color } : {}),
        ...(edit.contents !== undefined ? { contents: entryText(edit.contents) } : {}),
      };
    });
  return [...kept, ...added].sort((a, b) => a.page - b.page || a.top - b.top || a.left - b.left);
}
