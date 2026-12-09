/**
 * Selección y copia de texto (spec 001, F-05; T-32), sin DOM. La selección es la nativa del navegador
 * sobre la capa de texto; el texto que se copia se arma aquí, igual en los tres navegadores: cada
 * navegador serializa a su manera los trozos posicionados.
 */
import type { Rotation } from '../../engine/engine';

/** Un trozo de la capa de texto, con lo que la selección toma de él. */
export interface Piece {
  page: number;
  text: string;
  /** Empieza línea (`TextRun.newline`). */
  newline: boolean;
}

/** Texto copiado: en orden de lectura, con un salto de línea entre líneas y entre páginas, y un
 *  espacio entre dos trozos de la misma línea. */
export function joinPieces(pieces: readonly Piece[]): string {
  let text = '';
  let previous: Piece | null = null;
  for (const piece of pieces) {
    if (piece.text === '') continue;
    if (previous) text += piece.newline || piece.page !== previous.page ? '\n' : ' ';
    text += piece.text;
    previous = piece;
  }
  return text;
}

/** La parte seleccionada de un trozo: `start` en el primero y `end` en el último; `null`, entero. */
export function sliceOf(text: string, { start, end }: { start: number | null; end: number | null }): string {
  return text.slice(start ?? 0, end ?? text.length);
}

/**
 * `transform` de la capa de texto: va en el espacio de la página sin girar (`width` × `height`, px
 * CSS) y se gira a la derecha sobre la página mostrada, como `rotatePoint`.
 */
export function layerTransform(rotation: Rotation, width: number, height: number): string {
  if (rotation === 90) return `translate(${height}px, 0px) rotate(90deg)`;
  if (rotation === 180) return `translate(${width}px, ${height}px) rotate(180deg)`;
  if (rotation === 270) return `translate(0px, ${width}px) rotate(270deg)`;
  return 'none';
}
