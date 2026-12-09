import { describe, expect, test } from 'vitest';
import { joinPieces, layerTransform, sliceOf } from './selection';

describe('copying the selection (T-32, CA9)', () => {
  test('pieces join in reading order: a new line or page breaks the line, the same line gets a space', () => {
    expect(joinPieces([{ page: 0, text: 'Esta es la línea conocida.', newline: true }])).toBe(
      'Esta es la línea conocida.',
    );
    expect(
      joinPieces([
        { page: 0, text: 'la bús-', newline: true },
        { page: 0, text: 'queda sigue', newline: true },
        { page: 0, text: 'y aquí', newline: false },
        { page: 1, text: 'y termina', newline: true },
      ]),
    ).toBe('la bús-\nqueda sigue y aquí\ny termina');
    // Un trozo vacío (la selección solo lo rozó) no deja saltos ni espacios.
    expect(
      joinPieces([
        { page: 0, text: 'uno', newline: true },
        { page: 0, text: '', newline: true },
        { page: 0, text: 'dos', newline: false },
      ]),
    ).toBe('uno dos');
    expect(joinPieces([])).toBe('');
  });

  test('the selected part of a piece: from the start offset in the first, up to the end offset in the last', () => {
    expect(sliceOf('abcdef', { start: 2, end: null })).toBe('cdef');
    expect(sliceOf('abcdef', { start: null, end: 3 })).toBe('abc');
    expect(sliceOf('abcdef', { start: 1, end: 4 })).toBe('bcd');
    expect(sliceOf('abcdef', { start: null, end: null })).toBe('abcdef');
  });

  test('the text layer goes in unrotated page space, turned onto the shown page', () => {
    expect(layerTransform(0, 100, 200)).toBe('none');
    // Girada a la derecha: la página mostrada mide 200 de ancho (el alto sin girar).
    expect(layerTransform(90, 100, 200)).toBe('translate(200px, 0px) rotate(90deg)');
    expect(layerTransform(180, 100, 200)).toBe('translate(100px, 200px) rotate(180deg)');
    expect(layerTransform(270, 100, 200)).toBe('translate(0px, 100px) rotate(270deg)');
  });
});
