import { describe, expect, test } from 'vitest';
import { findAll, foldPage, foldQuery } from './text';

describe('text folding for search (tasks.md, «Búsqueda sin acentos»)', () => {
  test('tildes and diaeresis go, case goes, ñ and Ñ stay their own letter', () => {
    expect(foldPage('Búsqueda BÚSQUEDA pingüino', false).text).toBe('busqueda busqueda pinguino');
    expect(foldPage('año AÑO Año', false).text).toBe('año año año');
    // Una n seguida de la tilde combinante (U+0303) es una ñ.
    expect(foldPage('año AÑO', false).text).toBe('año año');
    expect(foldQuery('ano')).toBe('ano');
    expect(foldQuery(' Año ')).toBe('año');
  });

  test('a character can give several (ligatures) or none', () => {
    expect(foldPage('ﬁn', false).text).toBe('fin');
    const { text, map } = foldPage('aﬁb', true);
    expect(text).toBe('afib');
    expect(Array.from(map!)).toEqual([0, 1, 1, 2]);
  });

  test('runs of spaces and line breaks count as one space; the end-of-line hyphen PDFium joins disappears', () => {
    expect(foldPage('uno  \r\n dos\ttres', false).text).toBe('uno dos tres');
    // PDFium une «bús-⏎queda» con un U+FFFE (o U+0002) marcado como guion, sin salto.
    expect(foldPage('la bús￾queda', false).text).toBe('la busqueda');
    expect(foldPage('la bús\u0002queda', false).text).toBe('la busqueda');
  });

  test('the map takes each folded position to its PDFium character', () => {
    const raw = 'La Búsqueda\r\nsigue';
    const { text, map } = foldPage(raw, true);
    expect(text).toBe('la busqueda sigue');
    const at = text.indexOf('busqueda');
    expect(raw.slice(map![at], map![at + 'busqueda'.length - 1] + 1)).toBe('Búsqueda');
    expect(raw[map![text.indexOf('sigue')]]).toBe('s');
  });

  test('findAll: every match, without overlaps', () => {
    expect(findAll('aaaa', 'aa')).toEqual([0, 2]);
    expect(findAll('la busqueda y otra busqueda', 'busqueda')).toEqual([3, 19]);
    expect(findAll('nada', '')).toEqual([]);
  });
});
