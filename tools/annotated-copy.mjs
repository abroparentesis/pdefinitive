// Copia anotada de un PDF (spec 002, CA7 y CA16): un resaltado con nota en cada página, con pdf-lib
// (solo desarrollo). No es un fixture: sale de corpus/ y va a un temporal.
//   node tools/annotated-copy.mjs [ENTRADA] [SALIDA]
// Por defecto, el PDF de 1.005 páginas del corpus, y la salida en el temporal del sistema. Nunca
// modifica la entrada.
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { addMarkup, markupAppearance } from './generate-fixtures.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Amarillo de la app (#FFD400, spec 002, P2). */
const YELLOW = [1, 212 / 255, 0];

/** Texto de la nota del resaltado de la página `index` (desde 0). */
export const noteOf = (index) => `Nota de la página ${index + 1}.`;

/** Bytes de la copia: en cada página, un resaltado amarillo arriba a la izquierda con su nota y su
 *  Popup. Las apariencias se comparten entre páginas del mismo tamaño. */
export async function annotatedCopy(bytes) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const appearances = new Map();
  pdf.getPages().forEach((page, index) => {
    const { x, y, width, height } = page.getMediaBox();
    const [left, right] = [x + 72, x + Math.min(width - 72, 320)];
    const [bottom, top] = [y + height - 130, y + height - 100];
    const rect = [left, bottom, right, top];
    const key = rect.join(' ');
    if (!appearances.has(key)) appearances.set(key, markupAppearance(pdf, 'Highlight', YELLOW, rect));
    addMarkup(pdf, page, {
      subtype: 'Highlight',
      quad: [left, top, right, top, left, bottom, right, bottom],
      rect,
      color: YELLOW,
      name: `copia-anotada-${index + 1}`,
      contents: noteOf(index),
      popupRect: [right, top - 80, Math.min(x + width, right + 180), top],
      ap: appearances.get(key),
    });
  });
  return pdf.save({ useObjectStreams: false });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = resolve(process.argv[2] ?? join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf'));
  const output = resolve(
    process.argv[3] ?? join(tmpdir(), `${basename(input, extname(input))}-anotado${extname(input)}`),
  );
  if (output === input) throw new Error('La salida no puede ser la entrada');
  const bytes = await annotatedCopy(readFileSync(input));
  writeFileSync(output, bytes);
  console.log(`${output}: ${Math.round(bytes.length / 1024)} KB`);
}
