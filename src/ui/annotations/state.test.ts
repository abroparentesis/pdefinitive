import { describe, expect, it } from 'vitest';
import type { DocumentId } from '../../engine/protocol';
import { NOTE_RGB, TabAnnotations, type AnnotationEngine } from './state.svelte';

/** Motor falso: anota cada llamada; la creación espera a que el test la suelte. */
function slowEngine() {
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const engine = {
    createAnnotation: async () => {
      calls.push('create');
      await gate;
      return { key: 'k1', quads: [] };
    },
    updateAnnotation: async (_id: DocumentId, _page: number, _key: string, edit: object) => {
      calls.push(`update ${JSON.stringify(edit)}`);
    },
    setAnnotationHidden: async (_id: DocumentId, _page: number, _key: string, hidden: boolean) => {
      calls.push(`hidden ${hidden}`);
    },
    annotations: async () => [],
    annotationList: async () => [],
  } as unknown as AnnotationEngine;
  return { engine, calls, release };
}

describe('note editor and the tab queue', () => {
  it('the text written while its note is being created goes in before a Ctrl+Z that comes after closing the editor', async () => {
    const { engine, calls, release } = slowEngine();
    const tab = new TabAnnotations(engine, 1 as DocumentId, 3);
    const creating = tab.addNote(1, { x: 0.1, y: 0.1 });
    tab.editCreating(1, 'Text', NOTE_RGB, creating);
    // Ctrl+Intro y, enseguida, Ctrl+Z: la nota aún no está creada.
    const closing = tab.closeNote('Hola');
    const undoing = tab.undo();
    release();
    await Promise.all([closing, undoing]);

    // El texto entra en el paso que crea la nota, y Ctrl+Z deshace ese paso entero.
    expect(calls).toEqual(['create', 'update {"contents":"Hola"}', 'hidden true']);
    expect(tab.done).toEqual([]);
    expect(tab.undone).toHaveLength(1);
    const [step] = tab.undone;
    expect(step).toMatchObject([{ kind: 'create', mark: { subtype: 'Text', contents: 'Hola' } }]);

    // Rehacer la trae con su texto, sin otro paso.
    await tab.redo();
    expect(calls.at(-1)).toBe('hidden false');
    expect(tab.done).toHaveLength(1);
    expect(tab.undone).toEqual([]);
  });
});

describe('saving from the tab queue (spec 002, T-20)', () => {
  it('saves the changes made before it; one asked for while writing waits and stays unsaved; a failed write changes nothing', async () => {
    const { engine, release } = slowEngine();
    release();
    const tab = new TabAnnotations(engine, 1 as DocumentId, 3);
    await tab.addNote(0, { x: 0.1, y: 0.1 });
    expect(tab.dirty).toBe(true);

    // La escritura falla: el historial y el indicador siguen.
    await expect(tab.save(async () => Promise.reject(new Error('disco lleno')))).rejects.toThrow(
      'disco lleno',
    );
    expect(tab.done).toHaveLength(1);
    expect(tab.dirty).toBe(true);

    // Un cambio pedido mientras se escribe entra después: no se vacía con lo guardado.
    let finish!: () => void;
    const writing = new Promise<void>((resolve) => (finish = resolve));
    let seen: unknown[] = [];
    const saving = tab.save(async (changes) => {
      seen = changes;
      await writing;
      return true;
    });
    await Promise.resolve();
    const later = tab.addNote(1, { x: 0.2, y: 0.2 });
    finish();
    expect(await saving).toBe(true);
    await later;
    expect(seen).toHaveLength(1);
    expect(tab.done).toHaveLength(1);
    expect(tab.done[0]).toMatchObject([{ kind: 'create', mark: { page: 1 } }]);
    expect(tab.dirty).toBe(true);

    // Sin escribir (cancelado), nada cambia; escrito, el historial queda vacío y sin indicador.
    expect(await tab.save(async () => false)).toBe(false);
    expect(tab.done).toHaveLength(1);
    expect(await tab.save(async () => true)).toBe(true);
    expect(tab.done).toEqual([]);
    expect(tab.undone).toEqual([]);
    expect(tab.dirty).toBe(false);
  });
});

describe('reopening after a Worker crash with unsaved changes (spec 002, CA17, T-23)', () => {
  /** Motor que anota cada llamada con el documento: la clave de lo creado sale de su /NM. */
  function recordingEngine() {
    const calls: string[] = [];
    const engine = {
      createAnnotation: async (
        id: DocumentId,
        page: number,
        annotation: { name: string; contents?: string },
      ) => {
        calls.push(`${id} create ${page} ${annotation.name.slice(-4)} ${annotation.contents ?? ''}`);
        return { key: `nm:${annotation.name}`, quads: [{ left: 1, bottom: 2, right: 3, top: 4 }] };
      },
      updateAnnotation: async (id: DocumentId, _page: number, key: string, edit: object) => {
        calls.push(`${id} update ${key.slice(-4)} ${JSON.stringify(edit)}`);
      },
      setAnnotationHidden: async (id: DocumentId, _page: number, key: string, hidden: boolean) => {
        calls.push(`${id} hidden ${key.slice(-4)} ${hidden}`);
      },
      annotations: async () => [],
      annotationList: async () => [],
    } as unknown as AnnotationEngine;
    return { engine, calls };
  }

  it('replays what was done, in order, on the new document; what was undone stays undoable and redoable', async () => {
    const { engine, calls } = recordingEngine();
    const tab = new TabAnnotations(engine, 1 as DocumentId, 3);
    const one = await tab.addNote(0, { x: 0.1, y: 0.1 });
    tab.edit({ page: 0, key: one.key, subtype: 'Text', color: null }, '');
    await tab.closeNote('Hola');
    const two = await tab.addNote(1, { x: 0.2, y: 0.2 });
    tab.select({ page: 1, key: two.key, subtype: 'Text', color: null });
    await tab.remove();
    const three = await tab.addNote(2, { x: 0.3, y: 0.3 });
    await tab.undo();
    expect(tab.done).toHaveLength(4);
    expect(tab.undone).toHaveLength(1);
    calls.length = 0;

    await tab.restore(2 as DocumentId);
    const tail = (m: { name: string }) => m.name.slice(-4);
    expect(calls).toEqual([
      `2 create 0 ${tail(one)} `,
      `2 update ${tail(one)} {"contents":"Hola"}`,
      `2 create 1 ${tail(two)} `,
      `2 hidden ${tail(two)} true`,
      `2 create 2 ${tail(three)} `,
      `2 hidden ${tail(three)} true`,
    ]);
    // El historial y el indicador siguen; deshacer y rehacer van al documento nuevo.
    expect(tab.done).toHaveLength(4);
    expect(tab.dirty).toBe(true);
    calls.length = 0;
    await tab.redo();
    expect(calls).toEqual([`2 hidden ${tail(three)} false`]);
  });
});
