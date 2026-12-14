import { describe, expect, test } from 'vitest';
import {
  Engine,
  EngineError,
  nextInQueue,
  type WorkerChannel,
  type WorkerRequest,
  type WorkerResponse,
} from './engine';

/** Worker falso: guarda lo recibido y responde cuando el test lo pide. */
class FakeWorker implements WorkerChannel {
  received: WorkerRequest[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(message: WorkerRequest) {
    this.received.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  respond(response: WorkerResponse) {
    this.onmessage?.({ data: response } as MessageEvent<WorkerResponse>);
  }
  requests() {
    return this.received.filter((p) => p.type === 'request');
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const engine = new Engine(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  return { engine, workers };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof EngineError) return error.code;
    throw error;
  }
  throw new Error('no rechazó');
}

describe('engine client', () => {
  test('waits for PDFium to be ready and matches responses by number', async () => {
    const { engine, workers } = setup();
    const sizes = engine.pageSizes(1);
    await tick();
    expect(workers[0].requests()).toHaveLength(0); // aún no está listo
    workers[0].respond({ type: 'ready' });
    await tick();
    const [p] = workers[0].requests();
    expect(p).toMatchObject({ op: 'pageSizes', args: { id: 1 } });
    workers[0].respond({ type: 'ok', num: p.num, result: [{ width: 10, height: 20 }] });
    expect(await sizes).toEqual([{ width: 10, height: 20 }]);
  });

  test('aborting a render rejects it as cancelled and tells the Worker', async () => {
    const { engine, workers } = setup();
    workers[0].respond({ type: 'ready' });
    const controller = new AbortController();
    const rendering = engine.render(1, 0, 1, { signal: controller.signal });
    await tick();
    const [p] = workers[0].requests();
    controller.abort();
    expect(await codeOf(rendering)).toBe('cancelled');
    expect(workers[0].received).toContainEqual({ type: 'cancel', num: p.num });
    // La respuesta tardía se ignora sin romper nada.
    workers[0].respond({ type: 'ok', num: p.num, result: null });
    expect(await codeOf(engine.render(1, 0, 1, { signal: controller.signal }))).toBe('cancelled');
  });

  test('painted pixels go back to the Worker without copying, also those of a late render (ADR-007)', async () => {
    const { engine, workers } = setup();
    const transfers: Transferable[][] = [];
    const post = workers[0].postMessage.bind(workers[0]);
    workers[0].postMessage = (message, transfer = []) => {
      transfers.push(transfer);
      post(message);
    };
    workers[0].respond({ type: 'ready' });
    const pixels = new ArrayBuffer(16);
    engine.recycle(pixels);
    expect(workers[0].received.at(-1)).toEqual({ type: 'recycle', buffer: pixels });
    expect(transfers.at(-1)).toEqual([pixels]);
    // Un búfer ya separado (byteLength 0) no se envía.
    const count = workers[0].received.length;
    engine.recycle(new ArrayBuffer(0));
    expect(workers[0].received).toHaveLength(count);
    // La respuesta tardía de un pintado cancelado devuelve sus píxeles.
    const controller = new AbortController();
    const rendering = engine.render(1, 0, 1, { signal: controller.signal });
    await tick();
    const [p] = workers[0].requests();
    controller.abort();
    await codeOf(rendering);
    const late = new ArrayBuffer(8);
    workers[0].respond({ type: 'ok', num: p.num, result: { width: 1, height: 2, pixels: late } });
    expect(workers[0].received.at(-1)).toEqual({ type: 'recycle', buffer: late });
  });

  test('the view at rest and scrolling again reach the Worker (its spare buffers)', () => {
    const { engine, workers } = setup();
    workers[0].respond({ type: 'ready' });
    engine.rest(true);
    expect(workers[0].received.at(-1)).toEqual({ type: 'rest', resting: true });
    engine.rest(false);
    expect(workers[0].received.at(-1)).toEqual({ type: 'rest', resting: false });
  });

  test('a low-priority render waits until no other request is queued', async () => {
    const { engine, workers } = setup();
    workers[0].respond({ type: 'ready' });
    void engine.render(1, 0, 1, { priority: 'low' });
    void engine.render(1, 1, 1);
    await tick();
    const queue = workers[0].requests();
    expect(queue.map((q) => q.args)).toEqual([
      { id: 1, page: 0, scale: 1, priority: 'low' },
      { id: 1, page: 1, scale: 1 },
    ]);
    expect(nextInQueue(queue)).toBe(1); // la de prioridad normal pasa delante
    expect(nextInQueue(queue.slice(0, 1))).toBe(0); // sola, se atiende
  });

  test('rotation, region, outline, links and locate reach the Worker as such', async () => {
    const { engine, workers } = setup();
    workers[0].respond({ type: 'ready' });
    const clip = { x: 1024, y: 0, width: 512, height: 1024 };
    void engine.render(1, 2, 3, { rotation: 90, clip });
    void engine.outline(1);
    void engine.links(1, 4);
    void engine.locate(1, { page: 6, x: 0, y: 400 });
    await tick();
    expect(workers[0].requests().map((q) => [q.op, q.args])).toEqual([
      ['render', { id: 1, page: 2, scale: 3, rotation: 90, clip }],
      ['outline', { id: 1 }],
      ['links', { id: 1, page: 4 }],
      ['locate', { id: 1, dest: { page: 6, x: 0, y: 400 } }],
    ]);
  });

  test('Worker errors arrive with their code', async () => {
    const { engine, workers } = setup();
    workers[0].respond({ type: 'ready' });
    const opening = engine.open(new Uint8Array([1, 2, 3]));
    await tick();
    const [p] = workers[0].requests();
    workers[0].respond({ type: 'error', num: p.num, error: { code: 'format', message: 'x' } });
    expect(await codeOf(opening)).toBe('format');
  });

  test('if the Worker dies, it rejects pending calls, notifies and starts another', async () => {
    const { engine, workers } = setup();
    const crashes: string[] = [];
    engine.onCrash = (e) => crashes.push(e.code);
    workers[0].respond({ type: 'ready' });
    const pending = engine.pageSizes(1);
    await tick();
    workers[0].respond({ type: 'crashed', error: { code: 'engine_crashed', message: 'abort' } });
    expect(await codeOf(pending)).toBe('engine_crashed');
    expect(crashes).toEqual(['engine_crashed']);
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(2);

    workers[1].respond({ type: 'ready' });
    const another = engine.pageSizes(2);
    await tick();
    const [p] = workers[1].requests();
    workers[1].respond({ type: 'ok', num: p.num, result: [] });
    expect(await another).toEqual([]);
  });

  test('on a crash it names the document whose request was running; without that, those with pending requests (P5)', async () => {
    const { engine, workers } = setup();
    const suspects: number[][] = [];
    engine.onCrash = (_, docs) => suspects.push([...docs].sort());
    workers[0].respond({ type: 'ready' });
    void engine.pageSizes(1).catch(() => {});
    void engine.render(2, 0, 1).catch(() => {});
    void engine.textRuns(3, 0).catch(() => {});
    await tick();
    const running = workers[0].requests().find((q) => q.op === 'render')!;
    workers[0].respond({
      type: 'crashed',
      error: { code: 'engine_crashed', message: 'abort' },
      num: running.num,
    });
    expect(suspects).toEqual([[2]]);

    // Sin saber cuál se atendía (el Worker murió sin avisar): todos los que tenían algo pendiente.
    workers[1].respond({ type: 'ready' });
    void engine.pageSizes(4).catch(() => {});
    void engine.search(5, 'x', 0, 25).catch(() => {});
    await tick();
    workers[1].onerror?.({ message: 'muerto', preventDefault() {} } as ErrorEvent);
    expect(suspects[1]).toEqual([4, 5]);
  });

  test('search, text runs, verify, invert and the test crash reach the Worker as such; aborting a search cancels it', async () => {
    const { engine, workers } = setup();
    workers[0].respond({ type: 'ready' });
    const controller = new AbortController();
    const searching = engine.search(1, 'año', 25, 50, controller.signal);
    void engine.textRuns(1, 3);
    const bytes = new Uint8Array([37, 80, 68, 70]);
    void engine.verify(bytes);
    void engine.render(1, 0, 2, { invert: true });
    void engine.crashForTest(1, 300);
    await tick();
    const requests = workers[0].requests();
    expect(requests.map((q) => [q.op, q.op === 'verify' ? null : q.args])).toEqual([
      ['search', { id: 1, query: 'año', from: 25, to: 50 }],
      ['textRuns', { id: 1, page: 3 }],
      ['verify', null],
      ['render', { id: 1, page: 0, scale: 2, invert: true }],
      ['crash', { id: 1, afterMs: 300 }],
    ]);
    // verify se lleva una copia: los bytes siguen aquí para guardarlos.
    expect(bytes.byteLength).toBe(4);
    controller.abort();
    expect(await codeOf(searching)).toBe('cancelled');
    expect(workers[0].received).toContainEqual({ type: 'cancel', num: requests[0].num });
  });

  test('annotation operations reach the Worker as such; aborting a chunk of the list cancels it (spec 002)', async () => {
    const { engine, workers } = setup();
    workers[0].respond({ type: 'ready' });
    const controller = new AbortController();
    const listing = engine.annotationList(1, 25, 50, controller.signal);
    const color = { r: 255, g: 212, b: 0 };
    void engine.createAnnotation(1, 2, {
      subtype: 'Underline',
      name: 'pdefinitive-x',
      color,
      chars: { start: 4, count: 9 },
    });
    void engine.updateAnnotation(1, 2, 'nm:pdefinitive-x', { color, contents: 'Nota' });
    void engine.createAnnotation(1, 3, {
      subtype: 'Text',
      name: 'pdefinitive-y',
      at: { x: 0.5, y: 0.25 },
      contents: '',
    });
    void engine.setAnnotationHidden(1, 2, 'obj:12', true);
    await tick();
    const requests = workers[0].requests();
    expect(requests.map((q) => [q.op, q.args])).toEqual([
      ['annotationList', { id: 1, from: 25, to: 50 }],
      [
        'createAnnotation',
        {
          id: 1,
          page: 2,
          annotation: { subtype: 'Underline', name: 'pdefinitive-x', color, chars: { start: 4, count: 9 } },
        },
      ],
      ['updateAnnotation', { id: 1, page: 2, key: 'nm:pdefinitive-x', edit: { color, contents: 'Nota' } }],
      [
        'createAnnotation',
        {
          id: 1,
          page: 3,
          annotation: { subtype: 'Text', name: 'pdefinitive-y', at: { x: 0.5, y: 0.25 }, contents: '' },
        },
      ],
      ['setAnnotationHidden', { id: 1, page: 2, key: 'obj:12', hidden: true }],
    ]);
    controller.abort();
    expect(await codeOf(listing)).toBe('cancelled');
    expect(workers[0].received).toContainEqual({ type: 'cancel', num: requests[0].num });
  });

  test('stops restarting if the Worker never becomes ready', async () => {
    const { engine, workers } = setup();
    for (let i = 0; i < 10 && i < workers.length; i++) {
      workers[i].respond({ type: 'crashed', error: { code: 'engine_crashed', message: 'sin wasm' } });
    }
    expect(workers).toHaveLength(4); // el original y tres reinicios
    expect(await codeOf(engine.pageSizes(1))).toBe('engine_crashed');
  });
});
