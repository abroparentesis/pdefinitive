import { describe, expect, test } from 'vitest';
import { EngineError, type SearchMatch } from '../../engine/engine';
import { TabSearch, type Searcher } from './state.svelte';

const match = (page: number): SearchMatch => ({
  page,
  areas: [{ left: 0, top: 0, right: 0.1, bottom: 0.1 }],
});

/** Motor falso: coincidencias en las páginas dadas; guarda los tramos pedidos. */
function fakeEngine(pages: number[]) {
  const asked: [number, number][] = [];
  const engine: Searcher = {
    async search(_id, _query, from, to, signal) {
      asked.push([from, to]);
      await Promise.resolve();
      if (signal?.aborted) throw new EngineError('cancelled', 'cancelada');
      return pages.filter((p) => p >= from && p < to).map(match);
    },
  };
  return { engine, asked };
}

describe('tab search (T-30)', () => {
  test('runs chunk by chunk from the current page, reveals the first match there, and finishes', async () => {
    const { engine, asked } = fakeEngine([3, 30, 40]);
    const search = new TabSearch();
    const revealed: number[] = [];
    await search.start(engine, 1, 'x', 60, 26, (m) => revealed.push(m.page));
    expect(asked).toEqual([
      [26, 51],
      [51, 60],
      [0, 25],
      [25, 26],
    ]);
    expect(search.matches.map((m) => m.page)).toEqual([3, 30, 40]);
    // La actual sigue siendo la de la página 30 aunque la de la 3 llegara después.
    expect(search.current).toBe(1);
    expect(revealed).toEqual([30]);
    expect(search.done).toBe(true);
  });

  test('a new text cancels the previous search; an empty one clears it all', async () => {
    const { engine } = fakeEngine([1, 2]);
    const search = new TabSearch();
    const first = search.start(engine, 1, 'uno', 100, 0, () => {});
    const second = search.start(engine, 1, 'dos', 100, 0, () => {});
    await Promise.all([first, second]);
    expect(search.query).toBe('dos');
    expect(search.matches.map((m) => m.page)).toEqual([1, 2]); // sin duplicados de la primera
    await search.start(engine, 1, '  ', 100, 0, () => {});
    expect(search.matches).toEqual([]);
    expect(search.current).toBe(-1);
    expect(search.done).toBe(true);
  });

  test('without matches it ends done with no current one', async () => {
    const { engine } = fakeEngine([]);
    const search = new TabSearch();
    await search.start(engine, 1, 'nada', 30, 0, () => {});
    expect(search.done).toBe(true);
    expect(search.current).toBe(-1);
  });
});
