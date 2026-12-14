import { describe, expect, test } from 'vitest';
import type { AnnotationEntry, Rgb } from '../../engine/engine';
import { History, netChanges, overlayEntries, type Change, type Created } from './history';

const YELLOW: Rgb = { r: 255, g: 212, b: 0 };
const BLUE: Rgb = { r: 92, g: 172, b: 255 };
const RED: Rgb = { r: 229, g: 72, b: 77 };

const created = (page: number, name: string, extra: Partial<Created> = {}): Created => ({
  page,
  key: `nm:${name}`,
  subtype: 'Highlight',
  name,
  color: YELLOW,
  quads: [{ left: 72, bottom: 737, right: 300, top: 750 }],
  text: `texto ${name}`,
  contents: '',
  top: 0.1,
  left: 0.12,
  ...extra,
});
const create = (page: number, name: string, extra: Partial<Created> = {}): Change => ({
  kind: 'create',
  mark: created(page, name, extra),
});
const color = (page: number, key: string, from: Rgb, to: Rgb): Change => ({
  kind: 'color',
  page,
  key,
  from,
  to,
});
const remove = (page: number, key: string): Change => ({ kind: 'delete', page, key });
const note = (page: number, key: string, from: string, to: string): Change => ({
  kind: 'contents',
  page,
  key,
  from,
  to,
});

describe('history (spec 002, P1)', () => {
  test('undo and redo walk the steps; a new step empties the redo stack', () => {
    const h = new History();
    expect(h.canUndo).toBe(false);
    h.push([create(0, 'a')]);
    h.push([color(0, 'nm:a', YELLOW, BLUE)]);
    expect(h.counts()).toEqual({ undo: 2, redo: 0 });
    expect(h.undo()).toEqual([color(0, 'nm:a', YELLOW, BLUE)]);
    expect(h.counts()).toEqual({ undo: 1, redo: 1 });
    expect(h.redo()).toEqual([color(0, 'nm:a', YELLOW, BLUE)]);
    h.undo();
    h.push([remove(0, 'nm:a')]);
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeNull();
    h.clear();
    expect(h.counts()).toEqual({ undo: 0, redo: 0 });
    expect(h.undo()).toBeNull();
  });

  test('net changes: create then edit is a create with the last; create then delete is nothing', () => {
    expect(
      netChanges([[create(0, 'a')], [color(0, 'nm:a', YELLOW, BLUE)], [color(0, 'nm:a', BLUE, RED)]]),
    ).toEqual([{ kind: 'create', mark: created(0, 'a', { color: RED }) }]);
    expect(netChanges([[create(0, 'a')], [color(0, 'nm:a', YELLOW, BLUE)], [remove(0, 'nm:a')]])).toEqual([]);
  });

  test('net changes: several edits are the last; back to where it was is nothing; deleting what the file had is a delete', () => {
    const key = 'obj:12';
    expect(netChanges([[color(1, key, YELLOW, BLUE)], [color(1, key, BLUE, RED)]])).toEqual([
      { kind: 'edit', page: 1, key, color: RED },
    ]);
    expect(netChanges([[color(1, key, YELLOW, BLUE)], [color(1, key, BLUE, YELLOW)]])).toEqual([]);
    expect(netChanges([[color(1, key, YELLOW, BLUE)], [remove(1, key)]])).toEqual([
      { kind: 'delete', page: 1, key },
    ]);
    // La misma identidad en otra página es otra anotación.
    expect(netChanges([[remove(1, key)], [remove(2, key)]])).toHaveLength(2);
  });

  test('net changes with notes: a note joins its create; on what the file had it is an edit, with the color in the same one; back to the original text is nothing', () => {
    expect(
      netChanges([[create(0, 'a')], [note(0, 'nm:a', '', 'Hola')], [note(0, 'nm:a', 'Hola', 'Adiós')]]),
    ).toEqual([{ kind: 'create', mark: created(0, 'a', { contents: 'Adiós' }) }]);
    const key = 'nm:otro-lector-nota';
    expect(netChanges([[note(1, key, 'Suya', 'Mía')], [color(1, key, YELLOW, BLUE)]])).toEqual([
      { kind: 'edit', page: 1, key, contents: 'Mía', color: BLUE },
    ]);
    // Lo que vuelve a como estaba sale del cambio; si no queda nada, no hay cambio.
    expect(
      netChanges([
        [note(1, key, 'Suya', 'Mía')],
        [color(1, key, YELLOW, BLUE)],
        [note(1, key, 'Mía', 'Suya')],
      ]),
    ).toEqual([{ kind: 'edit', page: 1, key, color: BLUE }]);
    expect(netChanges([[note(1, key, 'Suya', 'Mía')], [note(1, key, 'Mía', 'Suya')]])).toEqual([]);
    // Borrar la nota de lo que traía el fichero es dejarla vacía; borrar la anotación lo tapa todo.
    expect(netChanges([[note(1, key, 'Suya', '')]])).toEqual([{ kind: 'edit', page: 1, key, contents: '' }]);
    expect(netChanges([[note(1, key, 'Suya', 'Mía')], [remove(1, key)]])).toEqual([
      { kind: 'delete', page: 1, key },
    ]);
  });

  test('amend: the text the editor applies goes into the step that created the annotation (one Ctrl+Z)', () => {
    const h = new History();
    h.push([create(0, 'a')]);
    h.amend([create(0, 'a', { contents: 'Nota' })]);
    expect(h.counts()).toEqual({ undo: 1, redo: 0 });
    expect(netChanges(h.done)).toEqual([{ kind: 'create', mark: created(0, 'a', { contents: 'Nota' }) }]);
    expect(h.undo()).toEqual([create(0, 'a', { contents: 'Nota' })]);
    // Sin nada hecho, no hay paso que cambiar.
    expect(() => new History().amend([create(0, 'b')])).toThrow();
  });

  test('a step with two pages (a selection across them) is undone and counted as one', () => {
    const h = new History();
    h.push([create(0, 'a'), create(1, 'b')]);
    expect(h.counts().undo).toBe(1);
    expect(netChanges(h.done)).toHaveLength(2);
    h.undo();
    expect(netChanges(h.done)).toEqual([]);
  });
});

describe('the Annotations view over the file as saved (spec 002, «Vista Anotaciones»)', () => {
  const entry = (
    page: number,
    key: string,
    top: number,
    extra: Partial<AnnotationEntry> = {},
  ): AnnotationEntry => ({
    key,
    subtype: 'Highlight',
    page,
    color: YELLOW,
    top,
    left: 0.1,
    text: key,
    contents: '',
    ...extra,
  });

  test('removes what was deleted, changes what was edited and adds what was created, in page and position order', () => {
    const base = [entry(0, 'obj:5', 0.2), entry(0, 'obj:6', 0.4), entry(2, 'obj:9', 0.1)];
    const steps = [
      [remove(0, 'obj:5')],
      [color(2, 'obj:9', YELLOW, BLUE)],
      [create(0, 'n', { top: 0.3, text: 'lo seleccionado' })],
      [create(1, 'm', { subtype: 'StrikeOut', color: RED })],
    ];
    const list = overlayEntries(base, steps);
    expect(list.map((e) => [e.page, e.key])).toEqual([
      [0, 'nm:n'],
      [0, 'obj:6'],
      [1, 'nm:m'],
      [2, 'obj:9'],
    ]);
    expect(list[0]).toMatchObject({
      subtype: 'Highlight',
      text: 'lo seleccionado',
      contents: '',
      color: YELLOW,
    });
    expect(list[2]).toMatchObject({ subtype: 'StrikeOut', color: RED });
    expect(list[3].color).toEqual(BLUE);
  });

  test('notes: the text of a created one, of an edited one (cut to 200) and an empty one; a loose note has no marked text', () => {
    const base = [entry(0, 'obj:5', 0.2, { contents: 'Suya' }), entry(1, 'obj:7', 0.2, { contents: 'Otra' })];
    const steps = [
      [create(0, 'a', { top: 0.5, contents: 'Con nota' })],
      [create(1, 't', { subtype: 'Text', text: '', top: 0.6, contents: 'Suelta' })],
      [note(0, 'obj:5', 'Suya', 'y'.repeat(300))],
      [note(1, 'obj:7', 'Otra', '')],
    ];
    const list = overlayEntries(base, steps);
    expect(list.map((e) => [e.page, e.key, e.subtype, e.text, e.contents.length])).toEqual([
      [0, 'obj:5', 'Highlight', 'obj:5', 200],
      [0, 'nm:a', 'Highlight', 'texto a', 8],
      [1, 'obj:7', 'Highlight', 'obj:7', 0],
      [1, 'nm:t', 'Text', '', 6],
    ]);
  });

  test('the text of a created mark is cut to 200 characters, like the engine’s', () => {
    const [only] = overlayEntries([], [[create(0, 'a', { text: 'x'.repeat(300) })]]);
    expect(only.text).toHaveLength(200);
  });
});
