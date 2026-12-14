/**
 * API tipada del motor para el hilo de la interfaz (ADR-002). Habla con el Worker por mensajes;
 * si el Worker muere, rechaza lo pendiente con `engine_crashed` y arranca otro.
 */
import {
  EngineError,
  type Annotation,
  type AnnotationEntry,
  type AnnotationEdit,
  type AnnotationKey,
  type Clip,
  type Destination,
  type DocumentId,
  type NewAnnotation,
  type OpenDocument,
  type OperationName,
  type Operations,
  type OutlineItem,
  type PageLink,
  type Place,
  type Rect,
  type RenderedPage,
  type Rotation,
  type SaveChange,
  type SearchMatch,
  type SerializedError,
  type Size,
  type TextRun,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';

export * from './protocol';

export interface RenderOptions {
  signal?: AbortSignal;
  priority?: 'high' | 'low';
  rotation?: Rotation;
  clip?: Clip;
  invert?: boolean;
}

/** Lo mínimo que el cliente usa de un Worker (los tests lo sustituyen por uno falso). */
export interface WorkerChannel {
  postMessage(message: WorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

/** Reinicios seguidos sin llegar a `ready` antes de rendirse (p. ej. el `.wasm` no carga). */
const MAX_RESTARTS = 3;

const realWorker = (): WorkerChannel =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerChannel;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: EngineError) => void;
  /** Documento de la petición, si es de uno: el que estaba en curso al caer el Worker (P5). */
  doc: DocumentId | null;
}

export class Engine {
  private worker!: WorkerChannel;
  private readyPromise!: Promise<void>;
  private readonly pending = new Map<number, Pending>();
  private nextNum = 1;
  private consecutiveRestarts = 0;
  /**
   * Aviso a la interfaz: los documentos abiertos se han perdido. `suspects`: el documento de la
   * petición que se atendía al caer o, si no se sabe, los que tenían peticiones pendientes. Esos no
   * se reabren solos (spec, F-06: sin bucles de caídas).
   */
  onCrash: ((error: EngineError, suspects: ReadonlySet<DocumentId>) => void) | null = null;

  constructor(private readonly factory: () => WorkerChannel = realWorker) {
    this.start();
  }

  /** Resuelve cuando PDFium está cargado. */
  get ready(): Promise<void> {
    return this.readyPromise;
  }

  private start(): void {
    const worker = this.factory();
    this.worker = worker;
    let markReady!: () => void;
    let failStart!: (e: EngineError) => void;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      failStart = reject;
    });
    this.readyPromise.catch(() => {}); // el rechazo se entrega a cada llamada, no queda suelto

    worker.onmessage = ({ data }) => {
      if (worker !== this.worker) return;
      switch (data.type) {
        case 'ready':
          this.consecutiveRestarts = 0;
          markReady();
          break;
        case 'ok':
          this.deliver(data.num, (p) => p.resolve(data.result), data.result);
          break;
        case 'error':
          this.deliver(data.num, (p) => p.reject(new EngineError(data.error.code, data.error.message)));
          break;
        case 'crashed':
          failStart(new EngineError('engine_crashed', data.error.message));
          this.handleCrash(data.error, data.num);
          break;
      }
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      if (worker !== this.worker) return;
      const error = {
        code: 'engine_crashed' as const,
        message: event.message || 'El motor dejó de responder.',
      };
      failStart(new EngineError(error.code, error.message));
      this.handleCrash(error);
    };
  }

  private deliver(num: number, action: (p: Pending) => void, result?: unknown): void {
    const pending = this.pending.get(num);
    if (!pending) {
      // Respuesta a una petición cancelada que ya estaba en marcha: si trae píxeles, vuelven al Worker.
      const pixels = (result as Partial<RenderedPage> | undefined)?.pixels;
      if (pixels instanceof ArrayBuffer) this.recycle(pixels);
      return;
    }
    this.pending.delete(num);
    action(pending);
  }

  private handleCrash(error: SerializedError, running?: number): void {
    const reason = new EngineError('engine_crashed', error.message);
    this.worker.terminate();
    const culprit = running === undefined ? null : (this.pending.get(running)?.doc ?? null);
    const suspects = new Set<DocumentId>();
    if (culprit !== null) suspects.add(culprit);
    else for (const p of this.pending.values()) if (p.doc !== null) suspects.add(p.doc);
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
    this.onCrash?.(reason, suspects);
    if (++this.consecutiveRestarts <= MAX_RESTARTS) this.start();
  }

  private async call<K extends OperationName>(
    op: K,
    args: Operations[K][0],
    { signal, transfer = [] }: { signal?: AbortSignal; transfer?: Transferable[] } = {},
  ): Promise<Operations[K][1]> {
    if (signal?.aborted) throw new EngineError('cancelled', 'Petición cancelada.');
    await this.readyPromise;
    if (signal?.aborted) throw new EngineError('cancelled', 'Petición cancelada.');
    const num = this.nextNum++;
    return new Promise<Operations[K][1]>((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(num)) return;
        this.worker.postMessage({ type: 'cancel', num });
        reject(new EngineError('cancelled', 'Petición cancelada.'));
      };
      const doc = (args as { id?: unknown }).id;
      this.pending.set(num, {
        doc: typeof doc === 'number' ? doc : null,
        resolve: (value) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(value as Operations[K][1]);
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.worker.postMessage({ type: 'request', num, op, args }, transfer);
    });
  }

  /** Abre un PDF desde sus bytes. Los bytes pasan al Worker sin copia: no se reutilizan aquí. */
  open(data: Uint8Array, password?: string): Promise<OpenDocument> {
    const buffer =
      data.byteOffset === 0 &&
      data.byteLength === data.buffer.byteLength &&
      data.buffer instanceof ArrayBuffer
        ? data.buffer
        : data.slice().buffer;
    return this.call('open', { data: buffer, password }, { transfer: [buffer] });
  }

  /** Primer elemento del /ID en hexadecimal, o `null` si el documento no lo tiene. */
  fileId(id: DocumentId): Promise<string | null> {
    return this.call('fileId', { id });
  }

  /** Tamaño de cada página, en puntos, en orden. */
  pageSizes(id: DocumentId): Promise<Size[]> {
    return this.call('pageSizes', { id });
  }

  /**
   * Pinta una página (índice desde 0) a `scale` píxeles por punto. Abortar `signal` la descarta.
   * Con prioridad baja, el Worker la atiende cuando no le queda otra petición. Con `rotation`, girada
   * a la derecha; con `clip`, solo esa región (una tesela). Una vez copiados al lienzo, los píxeles
   * se devuelven con `recycle`.
   */
  render(
    id: DocumentId,
    page: number,
    scale: number,
    { signal, priority = 'high', rotation = 0, clip, invert = false }: RenderOptions = {},
  ): Promise<RenderedPage> {
    const args: Operations['render'][0] = { id, page, scale };
    if (priority === 'low') args.priority = 'low';
    if (rotation !== 0) args.rotation = rotation;
    if (clip) args.clip = clip;
    if (invert) args.invert = true;
    return this.call('render', args, { signal });
  }

  /** Coincidencias de `query` en las páginas [from, to) (F-04). Abortar `signal` cancela el tramo. */
  search(
    id: DocumentId,
    query: string,
    from: number,
    to: number,
    signal?: AbortSignal,
  ): Promise<SearchMatch[]> {
    return this.call('search', { id, query, from, to }, { signal });
  }

  /** Trozos de texto de una página, en orden de lectura, con su caja (F-05). */
  textRuns(id: DocumentId, page: number, signal?: AbortSignal): Promise<TextRun[]> {
    return this.call('textRuns', { id, page }, { signal });
  }

  /** D-04: comprueba que unos bytes abren como PDF (`not_a_pdf` si no). Se lleva una copia: los bytes
   *  siguen aquí para guardarlos. */
  verify(data: Uint8Array): Promise<void> {
    const copy = data.slice().buffer;
    return this.call('verify', { data: copy }, { transfer: [copy] });
  }

  /** Solo para el gancho de pruebas (CA21): el Worker se ocupa `afterMs` con el documento `id` y cae
   *  por el mismo camino que un fallo de PDFium. */
  crashForTest(id: DocumentId, afterMs: number): Promise<void> {
    return this.call('crash', { id, afterMs });
  }

  /** Árbol de marcadores del documento. */
  outline(id: DocumentId): Promise<OutlineItem[]> {
    return this.call('outline', { id });
  }

  /** Enlaces de una página, con su rectángulo en puntos y lo que hacen. */
  links(id: DocumentId, page: number, signal?: AbortSignal): Promise<PageLink[]> {
    return this.call('links', { id, page }, { signal });
  }

  /** Lleva un destino a la página mostrada: fracciones desde arriba a la izquierda. */
  locate(id: DocumentId, dest: Destination): Promise<Place> {
    return this.call('locate', { id, dest });
  }

  /**
   * Devuelve al Worker, sin copia, los píxeles de una página ya pintada para que los reutilice
   * (ADR-007). El búfer queda separado: no se puede volver a leer.
   */
  recycle(pixels: ArrayBuffer): void {
    if (pixels.byteLength > 0) this.worker.postMessage({ type: 'recycle', buffer: pixels }, [pixels]);
  }

  /**
   * La vista en reposo (REST_MS sin desplazarse) o desplazándose otra vez. En reposo, el Worker suelta
   * los búferes que guarda para reutilizar (spare.ts): no ocupan memoria mientras nada se mueve.
   */
  rest(resting: boolean): void {
    this.worker.postMessage({ type: 'rest', resting });
  }

  annotations(id: DocumentId, page: number, signal?: AbortSignal): Promise<Annotation[]> {
    return this.call('annotations', { id, page }, { signal });
  }

  /** Crea una marca o una nota suelta en el documento de la vista (spec 002). Devuelve su identidad y
   *  sus cuadriláteros (el rectángulo, en una nota suelta). */
  createAnnotation(
    id: DocumentId,
    page: number,
    annotation: NewAnnotation,
  ): Promise<{ key: AnnotationKey; quads: Rect[] }> {
    return this.call('createAnnotation', { id, page, annotation });
  }

  /** Cambia el color de una marca o el texto de una nota en el documento de la vista. */
  updateAnnotation(id: DocumentId, page: number, key: AnnotationKey, edit: AnnotationEdit): Promise<void> {
    return this.call('updateAnnotation', { id, page, key, edit });
  }

  /** Entradas de la vista Anotaciones de las páginas [from, to), del fichero tal como está guardado. */
  annotationList(id: DocumentId, from: number, to: number, signal?: AbortSignal): Promise<AnnotationEntry[]> {
    return this.call('annotationList', { id, from, to }, { signal });
  }

  /** Oculta (borrar) o muestra (deshacer el borrado) una anotación en el documento de la vista. */
  setAnnotationHidden(id: DocumentId, page: number, key: AnnotationKey, hidden: boolean): Promise<void> {
    return this.call('setAnnotationHidden', { id, page, key, hidden });
  }

  /** D-02: los bytes del fichero con los cambios netos, en un anexo incremental, comprobados (abren y
   *  conservan el cifrado: si no, `encryption`). `breakEncryption`, solo para el gancho de pruebas. */
  async saveChanges(
    id: DocumentId,
    changes: SaveChange[],
    test: { breakEncryption?: boolean } = {},
  ): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await this.call('saveChanges', { id, changes, ...test }));
  }

  /** Cuando la plataforma confirma la escritura: el documento pasa a esos bytes. Se lleva una copia. */
  markSaved(id: DocumentId, data: Uint8Array): Promise<void> {
    const copy = data.slice().buffer;
    return this.call('markSaved', { id, data: copy }, { transfer: [copy] });
  }

  close(id: DocumentId): Promise<void> {
    return this.call('close', { id });
  }
}
