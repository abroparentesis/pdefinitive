/**
 * El anexo incremental de lo guardado (spec 002, D-02): solo lo que cambió.
 *
 * PDFium no lleva la cuenta de lo modificado: su guardado incremental escribe todo objeto que el
 * documento haya leído (medido: abrirlo ya añade el catálogo y el árbol de páginas; cargar una página,
 * su fuente y su contenido, idénticos), y lo pega al último byte del fichero. Con un PDF firmado, Adobe
 * da entonces la firma por no válida. De lo que escribe PDFium se toman aquí solo los objetos que los
 * cambios tocaron, y el anexo se escribe de nuevo con su propia tabla de referencias:
 * - empieza en una línea nueva, sin tocar ningún byte original;
 * - la página sale de sus bytes originales, con otro `/Annots`. La de PDFium redondea los reales a
 *   float (841.89 → 841.89001);
 * - en los PDF con la tabla en un flujo, lleva `/Type /XRef`, su propia entrada y `endobj`, que a la de
 *   PDFium le faltan.
 *
 * Sin PDFium ni DOM: bytes que entran y bytes que salen.
 */
import { EngineError } from './protocol';

/** Números de los objetos que tocaron los cambios. */
export interface AnnexChange {
  /** Páginas cuyo `/Annots` cambia. */
  pages: ReadonlySet<number>;
  /** Anotaciones nuevas o editadas, y `Popup` nuevos. */
  annotations: ReadonlySet<number>;
  /** De las editadas, las que siguen con la apariencia que traían: no se reescribe. */
  sameAppearance: ReadonlySet<number>;
}

// --- Lectura de objetos ---

interface Span {
  start: number;
  end: number;
}
interface Dict extends Span {
  type: 'dict';
  /** Por nombre, con el sitio de su clave; si una se repite, vale la última (como en PDFium). */
  entries: Map<string, { key: number; value: Value }>;
}
type Value =
  | Dict
  | (Span & { type: 'array'; items: Value[] })
  | (Span & { type: 'ref'; num: number })
  | (Span & { type: 'number'; value: number })
  | (Span & { type: 'name' | 'word'; text: string })
  | (Span & { type: 'string' });

const MAX_DEPTH = 64; // contra documentos hostiles
const HEADER_BYTES = 1024;
const damaged = (what: string) => new EngineError('operation', `No se puede escribir el anexo: ${what}.`);

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const code = (c: string) => c.charCodeAt(0);
const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
const DELIMITERS = new Set(Array.from('()<>[]{}/%', code));
const isRegular = (c: number | undefined) => c !== undefined && !isSpace(c) && !DELIMITERS.has(c);
const isDigit = (c: number | undefined) => c !== undefined && c >= 48 && c <= 57;

function skipSpace(bytes: Uint8Array, at: number): number {
  while (at < bytes.length) {
    if (isSpace(bytes[at])) at++;
    else if (bytes[at] === code('%')) while (at < bytes.length && bytes[at] !== 10 && bytes[at] !== 13) at++;
    else break;
  }
  return at;
}

/** Una palabra o un número desde `at` (sin saltar espacios), y dónde acaba. */
function readWord(bytes: Uint8Array, at: number): { text: string; end: number } {
  let end = at;
  while (isRegular(bytes[end])) end++;
  return { text: String.fromCharCode(...bytes.subarray(at, Math.min(end, at + 256))), end };
}

function readString(bytes: Uint8Array, at: number): number {
  for (let depth = 0, i = at; i < bytes.length; i++) {
    if (bytes[i] === code('\\')) i++;
    else if (bytes[i] === code('(')) depth++;
    else if (bytes[i] === code(')') && --depth === 0) return i + 1;
  }
  throw damaged('una cadena sin cerrar');
}

/** El valor que empieza en `at` (saltando espacios y comentarios). */
function readValue(bytes: Uint8Array, at: number, depth = 0): Value {
  if (depth > MAX_DEPTH) throw damaged('demasiados niveles');
  const start = skipSpace(bytes, at);
  const c = bytes[start];
  if (c === code('(')) return { type: 'string', start, end: readString(bytes, start) };
  if (c === code('<') && bytes[start + 1] !== code('<')) {
    const end = bytes.indexOf(code('>'), start);
    if (end < 0) throw damaged('una cadena sin cerrar');
    return { type: 'string', start, end: end + 1 };
  }
  if (c === code('<')) {
    const entries: Dict['entries'] = new Map();
    for (let i = start + 2; ;) {
      const key = skipSpace(bytes, i);
      if (bytes[key] === code('>') && bytes[key + 1] === code('>'))
        return { type: 'dict', start, end: key + 2, entries };
      const name = readValue(bytes, key, depth + 1);
      if (name.type !== 'name') throw damaged('una clave que no es un nombre');
      const value = readValue(bytes, name.end, depth + 1);
      entries.set(name.text, { key, value });
      i = value.end;
    }
  }
  if (c === code('[')) {
    const items: Value[] = [];
    for (let i = start + 1; ;) {
      const next = skipSpace(bytes, i);
      if (bytes[next] === code(']')) return { type: 'array', start, end: next + 1, items };
      const item = readValue(bytes, next, depth + 1);
      items.push(item);
      i = item.end;
    }
  }
  if (c === code('/')) {
    const { text, end } = readWord(bytes, start + 1);
    const plain = text.replace(/#([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
    return { type: 'name', text: plain, start, end };
  }
  const { text, end } = readWord(bytes, start);
  if (text === '') throw damaged('un valor que no se entiende');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) return { type: 'word', text, start, end };
  if (/^\d+$/.test(text)) {
    const generation = readWord(bytes, skipSpace(bytes, end));
    const mark = readWord(bytes, skipSpace(bytes, generation.end));
    if (/^\d+$/.test(generation.text) && mark.text === 'R')
      return { type: 'ref', num: Number(text), start, end: mark.end };
  }
  return { type: 'number', value: Number(text), start, end };
}

const entryOf = (value: Value | undefined, name: string): Value | undefined =>
  value?.type === 'dict' ? value.entries.get(name)?.value : undefined;

function integerOf(value: Value | undefined, what: string): number {
  if (value?.type !== 'number' || !Number.isSafeInteger(value.value) || value.value < 0)
    throw damaged(`falta ${what}`);
  return value.value;
}

/** Números de los objetos a los que apunta un valor, a cualquier nivel. */
function* refsIn(value: Value): Generator<number> {
  if (value.type === 'ref') yield value.num;
  else if (value.type === 'array') for (const item of value.items) yield* refsIn(item);
  else if (value.type === 'dict') for (const { value: inner } of value.entries.values()) yield* refsIn(inner);
}

// --- Lo que escribió PDFium ---

interface PdfiumAnnex {
  /** Desplazamiento de cada objeto de su tabla. Sin `/Prev`, también los que siguen en el original. */
  offsets: Map<number, number>;
  /** Bytes de cada objeto escrito en el anexo, de `N 0 obj` a `endobj`. */
  objects: Map<number, Span>;
  trailer: Dict;
  /** Número del objeto de la tabla, si va en un flujo; si es una tabla clásica, null. */
  xrefObject: number | null;
}

function readPdfiumAnnex(saved: Uint8Array, originalSize: number): PdfiumAnnex {
  const tail = String.fromCharCode(...saved.subarray(-64));
  const at = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)?.[1] ?? NaN);
  if (!(at >= originalSize && at < saved.length)) throw damaged('PDFium no dejó startxref');
  const offsets = new Map<number, number>();
  let trailer: Value;
  let xrefObject: number | null = null;

  const first = readWord(saved, at);
  if (first.text === 'xref') {
    for (let i = first.end; ;) {
      const word = readWord(saved, skipSpace(saved, i));
      if (word.text === 'trailer') {
        trailer = readValue(saved, word.end);
        break;
      }
      const from = Number(word.text);
      const count = readWord(saved, skipSpace(saved, word.end));
      i = count.end;
      if (!/^\d+$/.test(word.text) || !/^\d+$/.test(count.text)) throw damaged('la tabla de PDFium');
      for (let k = 0; k < Number(count.text); k++) {
        const offset = readWord(saved, skipSpace(saved, i));
        const generation = readWord(saved, skipSpace(saved, offset.end));
        const state = readWord(saved, skipSpace(saved, generation.end));
        if (state.text !== 'n' && state.text !== 'f') throw damaged('la tabla de PDFium');
        if (state.text === 'n') offsets.set(from + k, Number(offset.text));
        i = state.end;
      }
    }
  } else {
    // `N 0 obj <<…/W[0 4 1]/Index[…]>>stream`, sin comprimir: 4 bytes de desplazamiento y uno a cero.
    xrefObject = Number(first.text);
    const generation = readWord(saved, skipSpace(saved, first.end));
    const obj = readWord(saved, skipSpace(saved, generation.end));
    if (!Number.isSafeInteger(xrefObject) || obj.text !== 'obj') throw damaged('la tabla de PDFium');
    trailer = readValue(saved, obj.end);
    const numbers = (name: string) => {
      const value = entryOf(trailer, name);
      if (value?.type !== 'array') throw damaged(`la tabla de PDFium no lleva /${name}`);
      return value.items.map((item) => integerOf(item, `/${name}`));
    };
    if (numbers('W').join() !== '0,4,1') throw damaged('la tabla de PDFium');
    const keyword = readWord(saved, skipSpace(saved, trailer.end));
    if (keyword.text !== 'stream') throw damaged('la tabla de PDFium');
    let data = keyword.end + (saved[keyword.end] === 13 ? 2 : 1);
    const view = new DataView(saved.buffer, saved.byteOffset, saved.byteLength);
    const index = numbers('Index');
    for (let k = 0; k + 1 < index.length; k += 2) {
      for (let n = 0; n < index[k + 1]; n++, data += 5) offsets.set(index[k] + n, view.getUint32(data));
    }
  }
  if (trailer.type !== 'dict') throw damaged('PDFium no dejó trailer');

  // PDFium escribe los objetos uno tras otro: cada uno acaba donde empieza el siguiente.
  const written = [...offsets].filter(([, offset]) => offset >= originalSize).sort((a, b) => a[1] - b[1]);
  const objects = new Map(
    written.map(([num, start], k) => [num, { start, end: k + 1 < written.length ? written[k + 1][1] : at }]),
  );
  return { offsets, objects, trailer, xrefObject };
}

/** El valor de un objeto escrito por PDFium, y si es un flujo. */
function readObject(saved: Uint8Array, num: number, { start }: Span): { value: Value; stream: boolean } {
  const header = ascii(`${num} 0 obj`);
  if (!header.every((c, k) => saved[start + k] === c)) throw damaged(`el objeto ${num} no está en su sitio`);
  const value = readValue(saved, start + header.length);
  return { value, stream: readWord(saved, skipSpace(saved, value.end)).text === 'stream' };
}

/** `/Size` de la tabla del original que está en `at`: los objetos nuevos se numeran desde ahí. */
function sizeOfTable(original: Uint8Array, at: number): number {
  const first = readWord(original, skipSpace(original, at));
  let dict: number; // dónde va su diccionario
  if (first.text === 'xref') {
    const trailer = original.indexOf(code('t'), first.end); // en la tabla solo hay números, «n» y «f»
    dict = trailer < 0 ? first.end : readWord(original, trailer).end;
  } else {
    const generation = readWord(original, skipSpace(original, first.end));
    dict = readWord(original, skipSpace(original, generation.end)).end;
  }
  return integerOf(entryOf(readValue(original, dict), 'Size'), '/Size en la tabla del original');
}

// --- La página, de sus bytes originales ---

/** Sitios del fichero donde empieza el valor del objeto `num`, del último al primero: en un fichero con
 *  revisiones, la última es la que vale. */
function* definitionsOf(original: Uint8Array, num: number): Generator<number> {
  const header = ascii(`${num} 0 obj`);
  for (let at = original.length; at > 0;) {
    at = original.lastIndexOf(header[0], at - 1);
    if (at < 0) return;
    if (!isDigit(original[at - 1]) && header.every((c, k) => original[at + k] === c))
      yield at + header.length;
  }
}

const withoutNulls = (dict: Dict) =>
  [...dict.entries].filter(([, { value }]) => !(value.type === 'word' && value.text === 'null'));

/** Si un valor del fichero y el que escribió PDFium son el mismo: los reales, con la precisión de un
 *  float. Las cadenas no se comparan (en un PDF cifrado, cada una se cifra distinto cada vez). */
function same(a: Value, b: Value, except?: string): boolean {
  if (a.type === 'dict' && b.type === 'dict') {
    const left = withoutNulls(a).filter(([name]) => name !== except);
    const right = new Map(withoutNulls(b).filter(([name]) => name !== except));
    return (
      left.length === right.size &&
      left.every(([name, { value }]) => {
        const other = right.get(name)?.value;
        return other !== undefined && same(value, other);
      })
    );
  }
  if (a.type === 'array' && b.type === 'array')
    return a.items.length === b.items.length && a.items.every((item, k) => same(item, b.items[k]));
  if (a.type === 'number' && b.type === 'number')
    return Math.abs(a.value - b.value) <= 1e-6 * Math.max(1, Math.abs(a.value));
  if (a.type === 'ref' && b.type === 'ref') return a.num === b.num;
  if ((a.type === 'name' && b.type === 'name') || (a.type === 'word' && b.type === 'word'))
    return a.text === b.text;
  return a.type === 'string' && b.type === 'string';
}

/** El diccionario de la página tal como está en el fichero, si se encuentra: no, si va comprimido en un
 *  flujo de objetos. Se reconoce por ser el mismo que leyó PDFium, salvo `/Annots`. */
function originalPage(original: Uint8Array, num: number, page: Dict): Dict | null {
  for (const at of definitionsOf(original, num)) {
    try {
      const value = readValue(original, at);
      if (value.type === 'dict' && same(value, page, 'Annots')) return value;
    } catch (error) {
      if (!(error instanceof EngineError)) throw error; // no era un objeto, o está a medias: el anterior
    }
  }
  return null;
}

// --- Escritura ---

type Chunks = Uint8Array[];
const sizeOf = (chunks: Chunks) => chunks.reduce((sum, chunk) => sum + chunk.length, 0);

/** El decimal más corto que da el mismo float que el que escribió PDFium: 841.89001 → 841.89. */
function shortestReal(text: string): string {
  const value = Number(text);
  for (let digits = 1; digits < 9; digits++) {
    const short = String(Number(value.toPrecision(digits)));
    if (Math.fround(Number(short)) === Math.fround(value)) return short.includes('e') ? text : short;
  }
  return text;
}

/** Los bytes de un valor de PDFium, con sus reales sin el redondeo a float. */
function withShortReals(bytes: Uint8Array, value: Value): Chunks {
  const out: Chunks = [];
  let done = value.start;
  const visit = (v: Value) => {
    if (v.type === 'array') v.items.forEach(visit);
    else if (v.type === 'dict')
      [...v.entries.values()].sort((a, b) => a.key - b.key).forEach((entry) => visit(entry.value));
    else if (v.type === 'number') {
      const text = String.fromCharCode(...bytes.subarray(v.start, v.end));
      if (!text.includes('.')) return;
      out.push(bytes.subarray(done, v.start), ascii(shortestReal(text)));
      done = v.end;
    }
  };
  visit(value);
  out.push(bytes.subarray(done, value.end));
  return out;
}

const wrapped = (num: number, body: Chunks): Chunks => [
  ascii(`${num} 0 obj\n`),
  ...body,
  ascii('\nendobj\n'),
];

/** Los objetos que cambiaron, por número, con los bytes que se escriben. Si apuntan a uno nuevo que no
 *  está entre ellos, da error: lo que no se conoce no se deja fuera sin avisar. */
function changedObjects(
  saved: Uint8Array,
  original: Uint8Array,
  annex: PdfiumAnnex,
  prev: number,
  change: AnnexChange,
): Map<number, Chunks> {
  const out = new Map<number, Chunks>();
  const pointed = new Set<number>();
  const note = (value: Value) => {
    for (const num of refsIn(value)) pointed.add(num);
  };
  const read = (num: number) => {
    const span = annex.objects.get(num);
    if (!span) throw damaged(`PDFium no escribió el objeto ${num}`);
    return { ...readObject(saved, num, span), span };
  };
  /** Un objeto de una apariencia y los que necesita. Los que no están en el anexo siguen en el fichero. */
  const addAppearance = (num: number) => {
    if (out.has(num) || !annex.objects.has(num)) return;
    const { value, stream, span } = read(num);
    out.set(
      num,
      stream ? [saved.subarray(span.start, span.end)] : wrapped(num, withShortReals(saved, value)),
    );
    for (const inner of refsIn(value)) addAppearance(inner);
  };

  for (const num of change.annotations) {
    const { value } = read(num);
    out.set(num, wrapped(num, withShortReals(saved, value)));
    note(value);
    const appearance = entryOf(value, 'AP');
    if (appearance && !change.sameAppearance.has(num))
      for (const inner of refsIn(appearance)) addAppearance(inner);
  }
  for (const num of change.pages) {
    const { value: page } = read(num);
    if (page.type !== 'dict') throw damaged(`el objeto ${num} no es una página`);
    note(page);
    const annots = entryOf(page, 'Annots');
    if (annots?.type === 'ref') {
      // La lista tiene su propio objeto, y ya lo tenía (PDFium solo las crea dentro de la página): cambia
      // ella y no la página.
      const list = read(annots.num);
      out.set(annots.num, wrapped(annots.num, withShortReals(saved, list.value)));
      note(list.value);
      continue;
    }
    const source = originalPage(original, num, page);
    const before = entryOf(source ?? undefined, 'Annots');
    if (!source) {
      out.set(num, wrapped(num, withShortReals(saved, page)));
      continue;
    }
    const from = before?.start ?? source.end - 2;
    const to = before?.end ?? source.end - 2;
    out.set(
      num,
      wrapped(num, [
        original.subarray(source.start, from),
        ascii(before ? ' ' : ' /Annots '),
        ...(annots ? withShortReals(saved, annots) : [ascii('[ ]')]),
        original.subarray(to, source.end),
      ]),
    );
  }
  const firstNew = sizeOfTable(original, prev);
  for (const num of pointed)
    if (num >= firstNew && annex.objects.has(num) && !out.has(num))
      throw damaged(`el objeto nuevo ${num} no es de los que tocaron los cambios`);
  // El diccionario del cifrado, si en el original iba dentro del trailer y PDFium le da un objeto.
  const encrypt = entryOf(annex.trailer, 'Encrypt');
  if (encrypt?.type === 'ref' && annex.objects.has(encrypt.num)) {
    const { span } = read(encrypt.num);
    if (definitionsOf(original, encrypt.num).next().done)
      out.set(encrypt.num, [saved.subarray(span.start, span.end)]);
  }
  return out;
}

/** Lo que el trailer nuevo no copia del de PDFium: lo escribe `buildAnnex` o es de la tabla vieja. */
const OWN_KEYS = new Set([
  'Type',
  'Size',
  'Prev',
  'W',
  'Index',
  'Length',
  'Filter',
  'DecodeParms',
  'XRefStm',
]);

/** Tramos de números seguidos: [primero, cuántos]. */
function runsOf(numbers: readonly number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const num of numbers) {
    const last = runs.at(-1);
    if (last && last[0] + last[1] === num) last[1]++;
    else runs.push([num, 1]);
  }
  return runs;
}

/**
 * El anexo que se añade detrás de `original`, a partir de `saved`: el original con el anexo que escribió
 * PDFium. Con `change` a null, o si PDFium tuvo que reconstruir la tabla de un fichero dañado (no hay
 * `/Prev`: su tabla es la de todo el fichero), se conservan todos los objetos que escribió. Si además
 * el fichero tiene objetos comprimidos, PDFium les pone el sitio 0 y lo guardado solo lo abriría él
 * (medido con pdf.js): da `not_a_pdf` y no se guarda.
 */
export function buildAnnex(
  saved: Uint8Array,
  original: Uint8Array,
  change: AnnexChange | null,
): Uint8Array<ArrayBuffer> {
  // PDFium quita lo que haya delante de «%PDF-»: entonces el original no es un prefijo.
  for (let i = 0; i < Math.min(HEADER_BYTES, original.length); i++)
    if (saved[i] !== original[i])
      throw new EngineError('operation', 'Lo guardado no empieza por el fichero tal como estaba.');
  const annex = readPdfiumAnnex(saved, original.length);
  const prevEntry = entryOf(annex.trailer, 'Prev');
  const prev = prevEntry ? integerOf(prevEntry, '/Prev') : null;
  const whole = change === null || prev === null;
  if (whole && [...annex.offsets.values()].includes(0))
    throw new EngineError('not_a_pdf', 'El fichero está dañado: lo guardado no lo abrirían otros lectores.');
  const objects = whole
    ? new Map([...annex.objects].map(([num, s]): [number, Chunks] => [num, [saved.subarray(s.start, s.end)]]))
    : changedObjects(saved, original, annex, prev, change);

  const last = original.at(-1);
  const out: Chunks = last === 10 || last === 13 ? [] : [ascii('\n')];
  let at = original.length + sizeOf(out);
  const offsets = new Map(whole ? [...annex.offsets].filter(([num]) => !annex.objects.has(num)) : []);
  for (const [num, chunks] of [...objects].sort((a, b) => a[0] - b[0])) {
    offsets.set(num, at);
    out.push(...chunks);
    at += sizeOf(chunks);
  }

  const copied = [...annex.trailer.entries]
    .filter(([name]) => !OWN_KEYS.has(name))
    .flatMap(([, { key, value }]) => [saved.subarray(key, value.end), ascii(' ')]);
  const size = integerOf(entryOf(annex.trailer, 'Size'), '/Size');
  const common = `/Size ${size}${prev === null ? '' : ` /Prev ${prev}`}`;
  if (annex.xrefObject === null) {
    const numbers = [0, ...[...offsets.keys()].filter((num) => num > 0).sort((a, b) => a - b)];
    const line = (num: number) =>
      num === 0 ? '0000000000 65535 f\r\n' : `${String(offsets.get(num)).padStart(10, '0')} 00000 n\r\n`;
    const sections = runsOf(numbers).map(
      ([first, count]) =>
        `${first} ${count}\n` + Array.from({ length: count }, (_, k) => line(first + k)).join(''),
    );
    out.push(ascii(`xref\n${sections.join('')}trailer\n<<`), ...copied, ascii(`${common}>>\n`));
  } else {
    offsets.set(annex.xrefObject, at);
    const numbers = [...offsets.keys()].sort((a, b) => a - b);
    const data = new Uint8Array(numbers.length * 7); // /W [1 4 2]: tipo 1, desplazamiento y generación 0
    const view = new DataView(data.buffer);
    numbers.forEach((num, k) => {
      view.setUint8(k * 7, 1);
      view.setUint32(k * 7 + 1, offsets.get(num)!);
    });
    const index = runsOf(numbers).flat().join(' ');
    out.push(
      ascii(`${annex.xrefObject} 0 obj\n<</Type /XRef `),
      ...copied,
      ascii(`${common} /W [1 4 2] /Index [${index}] /Length ${data.length}>>\nstream\n`),
      data,
      ascii('\nendstream\nendobj\n'),
    );
  }
  out.push(ascii(`startxref\n${at}\n%%EOF\n`));

  const bytes = new Uint8Array(sizeOf(out));
  let done = 0;
  for (const chunk of out) {
    bytes.set(chunk, done);
    done += chunk.length;
  }
  return bytes;
}
