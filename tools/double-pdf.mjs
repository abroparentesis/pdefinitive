// RNF-03 («no crece con el tamaño del documento»): concatena un PDF consigo mismo, con pdf-lib
// (solo desarrollo), para medir el escritorio con el doble de páginas.
//   node tools/double-pdf.mjs [ENTRADA]
// Por defecto, el PDF de 1.005 páginas del corpus. Escribe <nombre>-x2.pdf junto a la entrada; dentro
// de corpus/ queda fuera de git. Nunca modifica la entrada.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const input = resolve(process.argv[2] ?? join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf'));
const output = join(dirname(input), `${basename(input, extname(input))}-x2${extname(input)}`);

const bytes = readFileSync(input);
const source = await PDFDocument.load(bytes, { updateMetadata: false });
const doubled = await PDFDocument.create({ updateMetadata: false });
const indices = source.getPageIndices();
// Dos copias seguidas de todas las páginas: cada copia trae sus propios recursos, como un documento
// del doble de tamaño.
for (let copy = 0; copy < 2; copy++) {
  for (const page of await doubled.copyPages(source, indices)) doubled.addPage(page);
}
// Tabla xref clásica, sin flujos de objetos, como el PDF del corpus: que solo cambie el número de
// páginas.
writeFileSync(output, await doubled.save({ useObjectStreams: false }));
console.log(
  `${output}: ${doubled.getPageCount()} páginas (${source.getPageCount()} × 2), ` +
    `${Math.round(readFileSync(output).length / 1024)} KB (original ${Math.round(bytes.length / 1024)} KB)`,
);
