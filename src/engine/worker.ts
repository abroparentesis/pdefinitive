/// <reference lib="webworker" />
/**
 * Worker del motor (ADR-002). Carga PDFium desde el `.wasm` servido por la propia app y atiende
 * las peticiones de una en una; las canceladas mientras esperan en la cola no se ejecutan.
 */
import { init } from '@embedpdf/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { Core } from './core';
import {
  EngineError,
  nextInQueue,
  type Operations,
  type SerializedError,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';
import { SpareBuffers } from './spare';

type OpRequest = Extract<WorkerRequest, { type: 'request' }>;

const scope = self as unknown as DedicatedWorkerGlobalScope;
const queue: OpRequest[] = [];
let core: Core | null = null;
let busy = false;

// Búferes de píxeles que la interfaz devuelve tras pintarlos (ADR-007): sin ellos, la memoria del
// renderizador sube en dientes de sierra al recorrer el PDF de 1.005 páginas (pico de ~580 MB). Como
// mucho, dos páginas a la escala actual (spare.ts).
const spare = new SpareBuffers();

// Un turno por petición: entre una y otra llegan los mensajes de cancelación.
const tick = new MessageChannel();
tick.port1.onmessage = () => void serveOne();
const schedule = () => {
  if (core && !busy && queue.length > 0) {
    busy = true;
    tick.port2.postMessage(null);
  }
};

const post = (response: WorkerResponse, transfer: Transferable[] = []) =>
  scope.postMessage(response, transfer);

function serialize(error: unknown): SerializedError {
  if (error instanceof EngineError) return { code: error.code, message: error.message };
  return { code: 'unknown', message: error instanceof Error ? error.message : String(error) };
}

async function execute(c: Core, p: OpRequest): Promise<[unknown, Transferable[]]> {
  switch (p.op) {
    case 'open': {
      const a = p.args as Operations['open'][0];
      return [c.open(new Uint8Array(a.data), a.password), []];
    }
    case 'fileId':
      return [c.fileId((p.args as Operations['fileId'][0]).id), []];
    case 'pageSizes':
      return [c.pageSizes((p.args as Operations['pageSizes'][0]).id), []];
    case 'render': {
      const a = p.args as Operations['render'][0];
      // ADR-007: los píxeles salen de la memoria del motor a un ArrayBuffer propio (la única copia),
      // reutilizado si la interfaz devolvió uno del mismo tamaño, y se transfieren sin copiar. Nada de
      // ImageBitmap: probado en H0, uno nacido en la GPU dispara la memoria de WebView2, y uno en
      // memoria normal obliga a dos copias más en el hilo principal para llegar al lienzo.
      // Solo una página entera a resolución completa fija el límite de los búferes guardados: una
      // tesela no (si no, lo bajaría a dos teselas y tiraría los de las páginas).
      const full = a.priority !== 'low' && !a.clip;
      const { width, height, pixels } = c.render(
        a.id,
        a.page,
        a.scale,
        (bytes) => new Uint8ClampedArray(spare.take(bytes, full)),
        { rotation: a.rotation, clip: a.clip, invert: a.invert },
      );
      return [{ width, height, pixels: pixels.buffer }, [pixels.buffer]];
    }
    case 'search': {
      const a = p.args as Operations['search'][0];
      return [c.search(a.id, a.query, a.from, a.to), []];
    }
    case 'textRuns': {
      const a = p.args as Operations['textRuns'][0];
      return [c.textRuns(a.id, a.page), []];
    }
    case 'verify':
      return [c.verify(new Uint8Array((p.args as Operations['verify'][0]).data)), []];
    case 'crash': {
      // Gancho de pruebas (CA21): ocupa el Worker con ese documento y cae como un fallo de PDFium.
      const a = p.args as Operations['crash'][0];
      await new Promise((resolve) => setTimeout(resolve, a.afterMs));
      throw new WebAssembly.RuntimeError(`caída simulada con el documento ${a.id} (gancho de pruebas)`);
    }
    case 'outline':
      return [c.outline((p.args as Operations['outline'][0]).id), []];
    case 'links': {
      const a = p.args as Operations['links'][0];
      return [c.links(a.id, a.page), []];
    }
    case 'locate': {
      const a = p.args as Operations['locate'][0];
      return [c.locate(a.id, a.dest), []];
    }
    case 'annotations': {
      const a = p.args as Operations['annotations'][0];
      return [c.annotations(a.id, a.page), []];
    }
    case 'createAnnotation': {
      const a = p.args as Operations['createAnnotation'][0];
      return [c.createAnnotation(a.id, a.page, a.annotation), []];
    }
    case 'updateAnnotation': {
      const a = p.args as Operations['updateAnnotation'][0];
      return [c.updateAnnotation(a.id, a.page, a.key, a.edit), []];
    }
    case 'annotationList': {
      const a = p.args as Operations['annotationList'][0];
      return [c.annotationList(a.id, a.from, a.to), []];
    }
    case 'setAnnotationHidden': {
      const a = p.args as Operations['setAnnotationHidden'][0];
      return [c.setAnnotationHidden(a.id, a.page, a.key, a.hidden), []];
    }
    case 'saveChanges': {
      const a = p.args as Operations['saveChanges'][0];
      const bytes = c.saveChanges(a.id, a.changes, { breakEncryption: a.breakEncryption === true });
      return [bytes.buffer, [bytes.buffer]];
    }
    case 'markSaved': {
      const a = p.args as Operations['markSaved'][0];
      return [c.markSaved(a.id, new Uint8Array(a.data)), []];
    }
    case 'close':
      return [c.close((p.args as Operations['close'][0]).id), []];
  }
}

async function serveOne(): Promise<void> {
  // Por orden de llegada, salvo las de prioridad baja, que esperan a que no quede otra.
  const p = queue.length > 0 ? queue.splice(nextInQueue(queue), 1)[0] : undefined;
  try {
    if (!p || !core) return;
    try {
      const [result, transfer] = await execute(core, p);
      post({ type: 'ok', num: p.num, result }, transfer);
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) {
        // PDFium abortó: su memoria ya no es fiable. Se avisa y el cliente arranca otro Worker.
        post({ type: 'crashed', error: { code: 'engine_crashed', message: error.message }, num: p.num });
        scope.close();
        return;
      }
      post({ type: 'error', num: p.num, error: serialize(error) });
    }
  } finally {
    busy = false;
    schedule();
  }
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const p = event.data;
  if (p.type === 'recycle') return spare.give(p.buffer);
  if (p.type === 'rest') return spare.rest(p.resting);
  if (p.type === 'cancel') {
    const i = queue.findIndex((q) => q.num === p.num);
    if (i >= 0) queue.splice(i, 1);
    return;
  }
  queue.push(p);
  schedule();
};

(async () => {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`No se pudo cargar el motor (${response.status}).`);
  core = new Core(await init({ wasmBinary: await response.arrayBuffer() }));
  post({ type: 'ready' });
  schedule();
})().catch((error: unknown) => {
  post({ type: 'crashed', error: { code: 'engine_crashed', message: serialize(error).message } });
  scope.close();
});
