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
