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
  SaveChange,
} from '../../engine/engine';
import {
  History,
  annotationOf,
  netChanges,
  overlayEntries,
  saveChangesOf,
  type Change,
  type Created,
  type Step,
} from './history';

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

/** El editor de nota abierto (spec 002, F-10): su anotación y el texto con que se abrió. */
export interface NoteEditing extends Omit<SelectedAnnotation, 'key'> {
  /** `null` mientras se crea su anotación: el editor se abre sin esperarla, y lo que se escribe
   *  entretanto no se pierde. */
  key: AnnotationKey | null;
  /** Esc descarta lo escrito: vuelve a este texto. */
  text: string;
  /** Lo escrito entra en el paso que creó la anotación («Nota» desde la selección, nota suelta). */
  joins: boolean;
  /** Cambia con cada apertura: el editor empieza de nuevo. */
  serial: number;
  /** La anotación que se está creando, si aún no está. */
  creating?: Promise<Created | undefined>;
}

/** El amarillo de una nota suelta (el del motor: el amarillo de P2). */
export const NOTE_RGB: Rgb = { r: 255, g: 212, b: 0 };

/** Lo que estas anotaciones usan del motor (los tests lo sustituyen). */
export type AnnotationEngine = Pick<
  Engine,
  'annotations' | 'createAnnotation' | 'updateAnnotation' | 'setAnnotationHidden' | 'annotationList'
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
  /** El editor de nota, si está abierto. */
  editing = $state.raw<NoteEditing | null>(null);
  /** «Añadir nota» activo: el siguiente clic en una página, o Intro, coloca una nota suelta. */
  placing = $state(false);
  /** Entradas del fichero tal como está guardado, leídas por tramos, y si ya están todas. */
  base = $state.raw<AnnotationEntry[]>([]);
  baseDone = $state(false);
  /** Lo que lista la vista Anotaciones: lo guardado con los cambios de la sesión encima. */
  readonly entries = $derived(overlayEntries(this.base, this.done));
  /** Hay cambios netos: el indicador de cambios sin guardar (F-11). */
  readonly dirty = $derived(netChanges(this.done).length > 0);

  /** Los cambios netos de la sesión como los aplica el motor al guardar (D-02). */
  saveChanges(): SaveChange[] {
    return saveChangesOf(netChanges(this.done));
  }
  /** Cambios de cada página: al cambiar, la página, sus teselas y su miniatura se pintan de nuevo. */
  private revisions = $state<Record<number, number>>({});
  private readonly history = new History();
  private queue: Promise<unknown> = Promise.resolve();
  private listing: AbortController | null = null;
  /** Primera página que falta por leer en la vista Anotaciones: al volver a ella, sigue de ahí. */
  private listedUpTo = 0;
  private serial = 0;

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

  /** El documento se reabrió con otro id (caída del Worker) y el fichero cambió fuera: la sesión
   *  empieza de cero, sobre lo que hay ahora en el fichero (CA17). */
  reopened(docId: DocumentId): void {
    this.history.clear();
    this.sync();
    this.moveTo(docId);
  }

  /**
   * El documento se reabrió con otro id tras una caída del Worker, y el fichero sigue como se abrió o
   * se guardó (CA17): los pasos hechos se aplican otra vez al documento nuevo, en orden; lo creado en
   * los deshechos se crea oculto, para que rehacerlo siga valiendo. El historial y el indicador siguen.
   */
  restore(docId: DocumentId): Promise<void> {
    this.moveTo(docId);
    return this.run(async () => {
      for (const step of this.history.done) for (const change of step) await this.replay(change);
      for (const step of this.history.undone)
        for (const change of step) {
          if (change.kind !== 'create') continue;
          await this.replay(change);
          await this.engine.setAnnotationHidden(this.docId, change.mark.page, change.mark.key, true);
        }
    });
  }

  /** Pasa a otro documento del motor: sin selección ni editor, y la vista Anotaciones se lee de él. */
  private moveTo(docId: DocumentId): void {
    this.docId = docId;
    this.selected = null;
    this.editing = null;
    this.placing = false;
    this.stopList();
    this.base = [];
    this.baseDone = false;
    this.listedUpTo = 0;
  }

  /** Un cambio hecho, otra vez sobre el documento nuevo; lo creado, con lo que tenía al crearse. */
  private async replay(change: Change): Promise<void> {
    if (change.kind !== 'create') return this.apply(change, true);
    await this.engine.createAnnotation(this.docId, change.mark.page, annotationOf(change.mark));
    this.bump(change.mark.page);
  }

  select(annotation: SelectedAnnotation | null): void {
    this.selected = annotation;
  }

  /** Crea una marca en cada página de la selección: un solo paso del historial. Devuelve las creadas. */
  mark(subtype: MarkSubtype, ranges: readonly MarkRange[], color: Rgb): Promise<Created[]> {
    return this.run(async () => {
      const step: Change[] = [];
      const created: Created[] = [];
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
            contents: '',
            top: range.top,
            left: range.left,
          };
          step.push({ kind: 'create', mark });
          created.push(mark);
          this.bump(range.page);
        }
      } finally {
        // Lo que llegó a crearse queda en el historial: se puede deshacer aunque falle el resto.
        if (step.length > 0) this.commit(step);
      }
      return created;
    });
  }

  /** Coloca una nota suelta (F-10) con su esquina superior izquierda en `at` (fracciones de la página
   *  mostrada sin girar): un paso del historial. Sale de «Añadir nota». */
  addNote(page: number, at: { x: number; y: number }): Promise<Created> {
    this.placing = false;
    return this.run(async () => {
      const name = newAnnotationName();
      const { key, quads } = await this.engine.createAnnotation(this.docId, page, {
        subtype: 'Text',
        name,
        at,
      });
      const note: Created = {
        page,
        key,
        subtype: 'Text',
        name,
        color: NOTE_RGB,
        quads,
        text: '',
        contents: '',
        top: at.y,
        left: at.x,
      };
      this.bump(page);
      this.commit([{ kind: 'create', mark: note }]);
      return note;
    });
  }

  /** Abre el editor de nota de una anotación, con su texto. */
  edit(target: SelectedAnnotation, text: string, joins = false): void {
    this.placing = false;
    this.editing = { ...target, text, joins, serial: ++this.serial };
  }

  /**
   * Abre el editor de la nota de una anotación que se está creando («Nota» desde la selección, nota
   * suelta): enseguida, para que lo que se escribe no se pierda. Lo escrito entra en el paso que la
   * crea. Creada, queda seleccionada; si no se pudo crear, el editor se cierra.
   */
  editCreating(page: number, subtype: string, color: Rgb, creating: Promise<Created | undefined>): void {
    this.placing = false;
    const serial = ++this.serial;
    this.editing = { page, key: null, subtype, color, text: '', joins: true, serial, creating };
    creating.then(
      (created) => {
        if (!created) {
          if (this.editing?.serial === serial) this.editing = null;
          return;
        }
        const target = {
          page: created.page,
          key: created.key,
          subtype: created.subtype,
          color: created.color,
        };
        this.selected = target;
        if (this.editing?.serial === serial)
          this.editing = { ...this.editing, ...target, creating: undefined };
      },
      () => {
        if (this.editing?.serial === serial) this.editing = null;
      },
    );
  }

  /** Abre el editor de la nota de la anotación seleccionada, con su texto entero (el de la vista
   *  Anotaciones va recortado a 200 caracteres). */
  editSelected(): Promise<void> {
    return this.run(async () => {
      const target = this.selected;
      if (!target) return;
      const found = (await this.engine.annotations(this.docId, target.page)).find(
        (a) => a.key === target.key,
      );
      if (found && this.selected === target) this.edit(target, found.contents);
    });
  }

  /** Cierra el editor: con `text`, aplica lo escrito si cambió; con `null`, lo descarta (Esc). Entra
   *  en la cola al cerrar, aunque su anotación aún se esté creando: lo que venga detrás (un Ctrl+Z)
   *  espera a que el texto esté puesto. */
  closeNote(text: string | null): Promise<void> {
    const editing = this.editing;
    this.editing = null;
    if (!editing || text === null || text === editing.text) return Promise.resolve();
    return this.run(async () => {
      // La creación va antes en la cola: aquí ya terminó. Si falló, ya se avisó al crear.
      const created = editing.creating ? await editing.creating.catch(() => undefined) : undefined;
      const key = editing.key ?? created?.key;
      if (!key) return;
      const target = { page: created?.page ?? editing.page, key };
      await this.writeContents(target, editing.text, text, editing.joins);
    });
  }

  /**
   * Cambia el texto de la nota de una anotación (vacío: sin nota). Es un paso nuevo; con `joins`, entra
   * en el último si es el que creó la anotación, y deshacerlo la quita con su nota (tasks.md).
   */
  setContents(
    target: { page: number; key: AnnotationKey },
    from: string,
    to: string,
    joins: boolean,
  ): Promise<void> {
    return this.run(() => this.writeContents(target, from, to, joins));
  }

  /**
   * Guardar (D-02), en la cola de cambios: `write` recibe los cambios netos hechos hasta ahora y los
   * escribe; lo que se pida mientras tanto espera detrás. Si `write` da `true`, lo guardado es la base:
   * historial vacío, sin indicador, y la vista Anotaciones lo toma como lo leído del fichero. Si falla
   * o da `false` (cancelado), nada cambia.
   */
  save(write: (changes: SaveChange[]) => Promise<boolean>): Promise<boolean> {
    return this.run(async () => {
      if (!(await write(this.saveChanges()))) return false;
      // Lo que se veía es lo guardado. Si la lista se estaba leyendo, lo ya leído se queda y la lectura
      // sigue sobre lo guardado (sin repetir lo creado en las páginas que faltan).
      const reading = this.listing !== null;
      this.stopList();
      const upTo = this.listedUpTo;
      this.base = this.baseDone ? this.entries : this.entries.filter((e) => e.page < upTo);
      this.history.clear();
      this.sync();
      if (reading) this.loadList();
      return true;
    });
  }

  /** Espera a que la cola de cambios quede vacía (el arnés de los tests lee el estado después). */
  settled(): Promise<void> {
    return this.queue.then(() => {});
  }

  /** `setContents`, ya dentro de la cola. */
  private async writeContents(
    target: { page: number; key: AnnotationKey },
    from: string,
    to: string,
    joins: boolean,
  ): Promise<void> {
    if (from === to) return;
    await this.engine.updateAnnotation(this.docId, target.page, target.key, { contents: to });
    this.bump(target.page);
    const last = this.history.done.at(-1);
    const at =
      joins && last && this.history.undone.length === 0
        ? last.findIndex(
            (c) => c.kind === 'create' && c.mark.page === target.page && c.mark.key === target.key,
          )
        : -1;
    if (last && at >= 0) {
      this.history.amend(
        last.map((c) =>
          c.kind === 'create' && c === last[at] ? { kind: 'create', mark: { ...c.mark, contents: to } } : c,
        ),
      );
      this.sync();
    } else this.commit([{ kind: 'contents', page: target.page, key: target.key, from, to }]);
  }

  /** Cambia el color de la anotación seleccionada (no el de una nota suelta). */
  setColor(color: Rgb): Promise<void> {
    return this.run(async () => {
      const target = this.selected;
      if (!target || target.subtype === 'Text') return;
      const from = target.color;
      if (from && from.r === color.r && from.g === color.g && from.b === color.b) return;
      await this.engine.updateAnnotation(this.docId, target.page, target.key, { color });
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
        await this.engine.updateAnnotation(this.docId, page, key, {
          color: forward ? change.to : change.from,
        });
        if (this.selected?.key === key && this.selected.page === page)
          this.selected = { ...this.selected, color: forward ? change.to : change.from };
        break;
      case 'contents':
        await this.engine.updateAnnotation(this.docId, page, key, {
          contents: forward ? change.to : change.from,
        });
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
