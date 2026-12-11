/**
 * Anotaciones de una pestaña (spec 002): crear, cambiar de color, borrar, deshacer y rehacer en el
 * documento de la vista, la anotación seleccionada, lo que hay que volver a pintar y la vista
 * Anotaciones. Cada pestaña tiene la suya (P1).
 */
import type {
  AnnotationEntry,
  AnnotationKey,
  DocumentId,
  Engine,
  MarkSubtype,
  Rgb,
} from '../../engine/engine';
import { History, netChanges, overlayEntries, type Change, type Created, type Step } from './history';

/** Lo seleccionado de una página, en caracteres de PDFium (`TextRun.start`), con su texto y dónde
 *  empieza en la página mostrada. */
export interface MarkRange {
  page: number;
  start: number;
  count: number;
  text: string;
  top: number;
  left: number;
}

/** La anotación seleccionada (spec 002, F-10). */
export interface SelectedAnnotation {
  page: number;
  key: AnnotationKey;
  subtype: string;
  color: Rgb | null;
}

/** Lo que estas anotaciones usan del motor (los tests lo sustituyen). */
export type AnnotationEngine = Pick<
  Engine,
  'createAnnotation' | 'updateAnnotation' | 'setAnnotationHidden' | 'annotationList'
>;

/** Páginas de cada tramo de la vista Anotaciones, como los de la búsqueda. */
export const LIST_CHUNK = 25;

/** `/NM` de una anotación nueva: `pdefinitive-` y un UUID (tasks.md, «Identidad»). */
export function newAnnotationName(): string {
  if (typeof crypto.randomUUID === 'function') return `pdefinitive-${crypto.randomUUID()}`;
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `pdefinitive-${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const pageOf = (change: Change) => (change.kind === 'create' ? change.mark.page : change.page);
const keyOf = (change: Change) => (change.kind === 'create' ? change.mark.key : change.key);

export class TabAnnotations {
  /** Pasos hechos y deshechos (copias de `History` para la interfaz). */
  done = $state.raw<readonly Step[]>([]);
  undone = $state.raw<readonly Step[]>([]);
  selected = $state.raw<SelectedAnnotation | null>(null);
  /** Entradas del fichero tal como está guardado, leídas por tramos, y si ya están todas. */
  base = $state.raw<AnnotationEntry[]>([]);
  baseDone = $state(false);
  /** Lo que lista la vista Anotaciones: lo guardado con los cambios de la sesión encima. */
  readonly entries = $derived(overlayEntries(this.base, this.done));
  /** Hay cambios netos: el indicador de cambios sin guardar (F-11). */
  readonly dirty = $derived(netChanges(this.done).length > 0);
  /** Cambios de cada página: al cambiar, la página, sus teselas y su miniatura se pintan de nuevo. */
  private revisions = $state<Record<number, number>>({});
  private readonly history = new History();
  private queue: Promise<unknown> = Promise.resolve();
  private listing: AbortController | null = null;
  /** Primera página que falta por leer en la vista Anotaciones: al volver a ella, sigue de ahí. */
  private listedUpTo = 0;

  constructor(
    private readonly engine: AnnotationEngine,
    private docId: DocumentId,
    private readonly pageCount: number,
  ) {}

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  revision(page: number): number {
    return this.revisions[page] ?? 0;
  }

  /** El documento se reabrió con otro id (caída del Worker). Hasta T-23, que vuelve a aplicar los
   *  cambios, la sesión empieza de cero: el documento nuevo no los tiene. */
  reopened(docId: DocumentId): void {
    this.docId = docId;
    this.history.clear();
    this.sync();
    this.selected = null;
    this.stopList();
    this.base = [];
    this.baseDone = false;
    this.listedUpTo = 0;
  }

  select(annotation: SelectedAnnotation | null): void {
    this.selected = annotation;
  }

  /** Crea una marca en cada página de la selección: un solo paso del historial. */
  mark(subtype: MarkSubtype, ranges: readonly MarkRange[], color: Rgb): Promise<void> {
    return this.run(async () => {
      const step: Change[] = [];
      try {
        for (const range of ranges) {
          const name = newAnnotationName();
          const { key, quads } = await this.engine.createAnnotation(this.docId, range.page, {
            subtype,
            name,
            color,
            chars: { start: range.start, count: range.count },
          });
          const mark: Created = {
            page: range.page,
            key,
            subtype,
            name,
            color,
            quads,
            text: range.text,
            top: range.top,
            left: range.left,
          };
          step.push({ kind: 'create', mark });
          this.bump(range.page);
        }
      } finally {
        // Lo que llegó a crearse queda en el historial: se puede deshacer aunque falle el resto.
        if (step.length > 0) this.commit(step);
      }
    });
  }

  /** Cambia el color de la anotación seleccionada (no el de una nota suelta). */
  setColor(color: Rgb): Promise<void> {
    return this.run(async () => {
      const target = this.selected;
      if (!target || target.subtype === 'Text') return;
      const from = target.color;
      if (from && from.r === color.r && from.g === color.g && from.b === color.b) return;
      await this.engine.updateAnnotation(this.docId, target.page, target.key, color);
      this.bump(target.page);
      this.commit([{ kind: 'color', page: target.page, key: target.key, from: from ?? color, to: color }]);
      if (this.selected?.key === target.key && this.selected.page === target.page)
        this.selected = { ...target, color };
    });
  }

  /** Borra la anotación seleccionada: en el documento de la vista, la oculta. */
  remove(): Promise<void> {
    return this.run(async () => {
      const target = this.selected;
      if (!target) return;
      await this.engine.setAnnotationHidden(this.docId, target.page, target.key, true);
      this.bump(target.page);
      this.commit([{ kind: 'delete', page: target.page, key: target.key }]);
      this.selected = null;
    });
  }

  /** Deshace el último paso. Devuelve su página (para llevarla a la vista), o `null`. */
  undo(): Promise<number | null> {
    return this.run(async () => {
      const step = this.history.done.at(-1);
      if (!step) return null;
      for (const change of [...step].reverse()) await this.apply(change, false);
      this.history.undo();
      this.sync();
      return pageOf(step[0]);
    });
  }

  /** Hace otra vez el último paso deshecho. Devuelve su página, o `null`. */
  redo(): Promise<number | null> {
    return this.run(async () => {
      const step = this.history.undone.at(-1);
      if (!step) return null;
      for (const change of step) await this.apply(change, true);
      this.history.redo();
      this.sync();
      return pageOf(step[0]);
    });
  }

  /** Empieza a leer la vista Anotaciones por tramos, si no se leyó ya. */
  loadList(): void {
    if (this.baseDone || this.listing) return;
    const controller = new AbortController();
    this.listing = controller;
    const docId = this.docId;
    void (async () => {
      try {
        for (let from = this.listedUpTo; from < this.pageCount; from += LIST_CHUNK) {
          const chunk = await this.engine.annotationList(docId, from, from + LIST_CHUNK, controller.signal);
          if (controller.signal.aborted) return;
          if (chunk.length > 0) this.base = [...this.base, ...chunk];
          this.listedUpTo = from + LIST_CHUNK;
        }
        this.baseDone = true;
      } catch {
        // Cancelada o el motor cayó: se lee otra vez al volver a la vista.
      } finally {
        if (this.listing === controller) this.listing = null;
      }
    })();
  }

  /** Deja de leer la vista Anotaciones (se cierra la pestaña o el panel cambia de vista). */
  stopList(): void {
    this.listing?.abort();
    this.listing = null;
  }

  private async apply(change: Change, forward: boolean): Promise<void> {
    const page = pageOf(change);
    const key = keyOf(change);
    switch (change.kind) {
      // Crear se deshace ocultando; rehacer la muestra otra vez (el documento de la vista no borra).
      case 'create':
        await this.engine.setAnnotationHidden(this.docId, page, key, !forward);
        break;
      case 'color':
        await this.engine.updateAnnotation(this.docId, page, key, forward ? change.to : change.from);
        if (this.selected?.key === key && this.selected.page === page)
          this.selected = { ...this.selected, color: forward ? change.to : change.from };
        break;
      case 'delete':
        await this.engine.setAnnotationHidden(this.docId, page, key, forward);
        break;
    }
    const hidden = (change.kind === 'create' && !forward) || (change.kind === 'delete' && forward);
    if (hidden && this.selected?.key === key && this.selected.page === page) this.selected = null;
    this.bump(page);
  }

  private commit(step: Step): void {
    this.history.push(step);
    this.sync();
  }

  private sync(): void {
    this.done = this.history.done;
    this.undone = this.history.undone;
  }

  private bump(page: number): void {
    this.revisions[page] = (this.revisions[page] ?? 0) + 1;
  }

  /** Los cambios llegan al motor de uno en uno y en orden: dos Ctrl+Z seguidos deshacen dos pasos. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }
}
