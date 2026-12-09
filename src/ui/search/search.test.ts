import { describe, expect, test } from 'vitest';
import type { SearchMatch } from '../../engine/engine';
import { CHUNK_PAGES, chunkOrder, firstFrom, mergeMatches, stepMatch } from './search';

const at = (page: number, k = 0): SearchMatch => ({
  page,
  areas: [{ left: k / 10, top: 0, right: k / 10 + 0.05, bottom: 0.1 }],
});

describe('search model (T-30)', () => {
  test('chunks of 25 pages from the current one, wrapping round to it', () => {
    expect(CHUNK_PAGES).toBe(25);
    expect(chunkOrder(60, 100)).toEqual([
      [60, 85],
      [85, 100],
      [0, 25],
      [25, 50],
      [50, 60],
    ]);
    expect(chunkOrder(0, 30)).toEqual([
      [0, 25],
      [25, 30],
    ]);
    expect(chunkOrder(7, 3)).toEqual([[0, 3]]); // una página fuera de rango empieza por el principio
  });

  test('chunk results merge in document order, whatever order they arrive in', () => {
    let list: SearchMatch[] = [];
    list = mergeMatches(list, [at(60), at(61, 1), at(61, 2)]);
    list = mergeMatches(list, [at(3), at(10)]);
    list = mergeMatches(list, [at(59)]);
    expect(list.map((m) => m.page)).toEqual([3, 10, 59, 60, 61, 61]);
    expect(list[4].areas[0].left).toBeCloseTo(0.1);
    expect(list[5].areas[0].left).toBeCloseTo(0.2);
  });

  test('the first match from the current page; next and previous wrap round', () => {
    const list = [at(3), at(10), at(59), at(60)];
    expect(firstFrom(list, 10)).toBe(1);
    expect(firstFrom(list, 11)).toBe(2);
    expect(firstFrom(list, 70)).toBe(0); // más allá de la última: vuelve a la primera
    expect(firstFrom([], 0)).toBe(-1);
    expect(stepMatch(3, 4, 1)).toBe(0);
    expect(stepMatch(0, 4, -1)).toBe(3);
    expect(stepMatch(1, 4, 1)).toBe(2);
    expect(stepMatch(-1, 0, 1)).toBe(-1);
  });
});
