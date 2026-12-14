import { describe, expect, test } from 'vitest';
import {
  DEFAULT_SETTINGS,
  MAX_RECENTS,
  documentIdentity,
  forgetRecent,
  parseRecents,
  parseSettings,
  registerRecent,
  replaceRecent,
  restoreFor,
  sameDocumentElsewhere,
  updateRecent,
  type FileFacts,
  type RecentFile,
} from './appdata';

const facts = (n: number, extra: Partial<FileFacts> = {}): FileFacts => ({
  key: `C:\\docs\\doc${n}.pdf`,
  name: `doc${n}.pdf`,
  folder: 'C:\\docs',
  size: 1000 + n,
  modified: 1_700_000_000_000 + n,
  ...extra,
});

const position = { page: 2, offset: 0.25, zoom: { mode: 'width' as const } };

describe('settings v1', () => {
  test('valid data is kept', () => {
    expect(parseSettings({ version: 1, theme: 'dark', invertPages: true, markColor: 'pink' })).toEqual({
      version: 1,
      theme: 'dark',
      invertPages: true,
      markColor: 'pink',
    });
  });

  test('unreadable data or another version gives the defaults', () => {
    for (const bad of [null, undefined, 'x', 42, [], {}, { version: 2, theme: 'dark' }, { version: '1' }]) {
      expect(parseSettings(bad), JSON.stringify(bad)).toEqual(DEFAULT_SETTINGS);
    }
    expect(DEFAULT_SETTINGS).toEqual({
      version: 1,
      theme: 'system',
      invertPages: false,
      markColor: 'yellow',
    });
  });

  test('a wrong field falls back to its default, the rest is kept', () => {
    expect(parseSettings({ version: 1, theme: 'sepia', invertPages: true })).toEqual({
      version: 1,
      theme: 'system',
      invertPages: true,
      markColor: 'yellow',
    });
  });

  test('markColor (spec 002, P2): without it, or with an unknown value, yellow; the version stays 1', () => {
    expect(parseSettings({ version: 1, theme: 'dark', invertPages: false }).markColor).toBe('yellow');
    for (const bad of ['orange', '#FFD400', 3, null, true])
      expect(parseSettings({ version: 1, markColor: bad }).markColor, String(bad)).toBe('yellow');
    for (const color of ['yellow', 'green', 'blue', 'pink', 'red'])
      expect(parseSettings({ version: 1, markColor: color }).markColor).toBe(color);
    expect(DEFAULT_SETTINGS.version).toBe(1);
  });
});

describe('recent files v1', () => {
  test('registering puts the file first, without duplicates, and keeps the last 10', () => {
    let list: RecentFile[] = [];
    for (let n = 1; n <= 12; n++) list = registerRecent(list, facts(n), 100 + n);
    expect(list).toHaveLength(MAX_RECENTS);
    expect(list[0].name).toBe('doc12.pdf');
    expect(list[9].name).toBe('doc3.pdf');

    list = registerRecent(list, facts(5), 500);
    expect(list).toHaveLength(MAX_RECENTS);
    expect(list.map((e) => e.name).slice(0, 2)).toEqual(['doc5.pdf', 'doc12.pdf']);
    expect(list.filter((e) => e.key === facts(5).key)).toHaveLength(1);
    expect(list[0].openedAt).toBe(500);
  });

  test('registering again keeps the identity and position, and refreshes size and date', () => {
    let list = registerRecent([], facts(1), 1);
    list = updateRecent(list, facts(1).key, { identity: 'id:ab', pageCount: 12, position });
    list = registerRecent(list, facts(1, { size: 9, modified: 9 }), 2);
    expect(list[0]).toMatchObject({ identity: 'id:ab', pageCount: 12, position, size: 9, modified: 9 });
  });

  test('update only touches an existing entry: it never adds one', () => {
    const list = registerRecent([], facts(1), 1);
    expect(updateRecent(list, 'C:\\otro.pdf', { identity: 'id:cd', pageCount: 1, position })).toEqual(list);
    expect(updateRecent(list, facts(1).key, { identity: 'id:cd', pageCount: 3, position })[0]).toMatchObject({
      identity: 'id:cd',
      pageCount: 3,
      position,
    });
  });

  test('replace: a file saved in place (web, its key changes) keeps its entry, first, with what it had', () => {
    let list = registerRecent(registerRecent([], facts(1), 1), facts(2), 2);
    list = updateRecent(list, facts(1).key, { identity: 'id:ab', pageCount: 12, position });
    const saved = facts(1, { key: 'doc1.pdf|2000|99', size: 2000, modified: 99 });
    const replaced = replaceRecent(list, facts(1).key, saved, 3);
    expect(replaced.map((e) => e.key)).toEqual(['doc1.pdf|2000|99', facts(2).key]);
    expect(replaced[0]).toMatchObject({
      identity: 'id:ab',
      pageCount: 12,
      position,
      size: 2000,
      modified: 99,
      openedAt: 3,
    });
    // Sin entrada anterior (no estaba en recientes), se registra como nueva.
    expect(replaceRecent([], 'otra', saved, 4)[0]).toMatchObject({ key: saved.key, identity: null });
  });

  test('forget removes the entry', () => {
    const list = registerRecent(registerRecent([], facts(1), 1), facts(2), 2);
    expect(forgetRecent(list, facts(1).key).map((e) => e.name)).toEqual(['doc2.pdf']);
  });

  test('parse: valid data is kept; invalid entries are dropped; another version gives an empty list', () => {
    const list = updateRecent(registerRecent([], facts(1), 1), facts(1).key, {
      identity: 'id:ab',
      pageCount: 12,
      position,
    });
    expect(parseRecents({ version: 1, entries: list })).toEqual(list);
    expect(parseRecents({ version: 1, entries: [...list, { name: 'sin clave' }, 7] })).toEqual(list);
    const withBadPosition = [{ ...list[0], position: { page: -1, offset: 0, zoom: { mode: 'width' } } }];
    expect(parseRecents({ version: 1, entries: withBadPosition })[0].position).toBeNull();
    for (const bad of [null, 'x', {}, { version: 2, entries: list }, { version: 1, entries: 'x' }]) {
      expect(parseRecents(bad), JSON.stringify(bad)).toEqual([]);
    }
    const eleven = Array.from({ length: 11 }, (_, n) => ({ ...list[0], key: `k${n}` }));
    expect(parseRecents({ version: 1, entries: eleven })).toHaveLength(MAX_RECENTS);
  });

  test('parse: the zoom of opening (fit width with its 150 % cap) is told apart from fit width chosen', () => {
    const zoomOf = (zoom: unknown) =>
      parseRecents({ version: 1, entries: [{ ...facts(1), openedAt: 1, identity: 'id:ab', pageCount: 3, position: { page: 0, offset: 0, zoom } }] })[0]
        .position?.zoom; // prettier-ignore
    expect(zoomOf({ mode: 'width', capped: true })).toEqual({ mode: 'width', capped: true });
    expect(zoomOf({ mode: 'width' })).toEqual({ mode: 'width' });
    expect(zoomOf({ mode: 'width', capped: 'yes' })).toEqual({ mode: 'width' });
    expect(zoomOf({ mode: 'page', capped: true })).toEqual({ mode: 'page' });
  });
});

describe('document identity (ADR-004)', () => {
  test('by the first element of /ID when the PDF has one', () => {
    expect(documentIdentity('00ff10', facts(1))).toBe('id:00ff10');
    // Otra ruta, otro tamaño, otra fecha: el mismo documento.
    expect(documentIdentity('00ff10', facts(2))).toBe('id:00ff10');
  });

  test('without /ID, by path (on the web, name), size and date', () => {
    const desktop = documentIdentity(null, facts(1));
    expect(desktop).toBe(`file:C:\\docs\\doc1.pdf|1001|1700000000001`);
    expect(documentIdentity(null, facts(1, { size: 5 }))).not.toBe(desktop);
    expect(documentIdentity(null, facts(1, { modified: 5 }))).not.toBe(desktop);
    expect(documentIdentity(null, facts(1, { key: 'C:\\otra\\doc1.pdf' }))).not.toBe(desktop);
    const web = documentIdentity(null, {
      key: 'doc1.pdf|1001|5',
      name: 'doc1.pdf',
      folder: null,
      size: 1001,
      modified: 5,
    });
    expect(web).toBe('file:doc1.pdf|1001|5');
  });
});

describe('where a document reopens (F-07, ADR-004)', () => {
  const opened = (n: number, identity: string | null, pos: typeof position | null, at = n) =>
    updateRecent(registerRecent([], facts(n), at), facts(n).key, {
      identity,
      pageCount: 12,
      position: pos,
    })[0];
  const other = { ...position, page: 7 };

  const none = new Set<string>(); // ninguna de las otras rutas existe ya

  test('its own entry, if it is the same document', () => {
    const list = [opened(1, 'id:ab', position)];
    expect(restoreFor(list, facts(1).key, 'id:ab', none)).toEqual({ position, forget: [] });
  });

  test('a never-opened entry (just registered) has nothing to restore', () => {
    expect(restoreFor(registerRecent([], facts(1), 1), facts(1).key, 'id:ab', none)).toEqual({
      position: null,
      forget: [],
    });
  });

  test('another document now at the same path does not take its position', () => {
    const list = [opened(1, 'id:ab', position)];
    expect(restoreFor(list, facts(1).key, 'id:cd', none)).toEqual({ position: null, forget: [] });
  });

  test('the other entries of the same /ID are the ones to check on disk', () => {
    const list = [
      registerRecent([], facts(2), 9)[0],
      opened(1, 'id:ab', position),
      opened(3, 'id:cd', other),
    ];
    expect(sameDocumentElsewhere(list, facts(2).key, 'id:ab').map((e) => e.key)).toEqual([facts(1).key]);
  });

  test('moved (same /ID, the old path no longer exists): the old entry gives its position and leaves', () => {
    const list = [
      registerRecent([], facts(2), 9)[0],
      opened(1, 'id:ab', position),
      opened(3, 'id:ab', other),
    ];
    expect(restoreFor(list, facts(2).key, 'id:ab', none)).toEqual({
      position,
      forget: [facts(1).key, facts(3).key],
    });
  });

  test('a copy (same /ID, the old path still exists): both entries stay, each with its own position', () => {
    const list = [registerRecent([], facts(2), 9)[0], opened(1, 'id:ab', position)];
    expect(restoreFor(list, facts(2).key, 'id:ab', new Set([facts(1).key]))).toEqual({
      position: null,
      forget: [],
    });
  });

  test('a copy and a moved file at once: only the moved one leaves and gives its position', () => {
    const list = [
      registerRecent([], facts(2), 9)[0],
      opened(1, 'id:ab', position),
      opened(3, 'id:ab', other),
    ];
    expect(restoreFor(list, facts(2).key, 'id:ab', new Set([facts(1).key]))).toEqual({
      position: other,
      forget: [facts(3).key],
    });
  });

  test('its own position wins over a moved entry of the same document', () => {
    const list = [opened(2, 'id:ab', other), opened(1, 'id:ab', position)];
    expect(restoreFor(list, facts(2).key, 'id:ab', none)).toEqual({
      position: other,
      forget: [facts(1).key],
    });
  });
});
