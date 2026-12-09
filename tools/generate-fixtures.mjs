// Genera los PDF de prueba de fixtures/ (deterministas: misma salida en cada ejecución).
//   node tools/generate-fixtures.mjs
// - varias-paginas.pdf: 12 páginas A4 con texto; la 7 apaisada (tamaños mezclados). Sin /ID, para el
//   camino de reserva de la identidad (ruta, tamaño y fecha).
// - corrupto.pdf: cabecera PDF seguida de bytes sin estructura; ningún lector puede abrirlo.
// - contrasena.pdf: dos páginas cifradas con el gestor estándar V4/R4 AESV2 de 128 bits (ISO 32000-1
//   §7.6). Contraseña de usuario FIXTURE_PASSWORD; la de propietario es otra.
// - indice.pdf: 12 páginas con un índice de tres niveles, un destino /XYZ en la página 7 y un
//   marcador sin destino.
// - enlaces.pdf: 4 páginas; en la 1, enlaces internos (GoTo y destino con nombre), URI de varios
//   esquemas, una acción Launch y una JavaScript.
// - texto.pdf: 3 páginas en Helvetica (WinAnsi) con un texto conocido (TEXT_LINES): una línea para
//   copiar, «Búsqueda» y «año» en varias formas, una palabra partida con guion y una frase que pasa
//   de la página 1 a la 2.
// - sin-texto.pdf: una página con solo formas vectoriales.
// Importarlo no escribe nada: solo lanzado como script.
import { createCipheriv, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  PDFString,
  StandardFonts,
  rgb,
} from 'pdf-lib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = join(ROOT, 'fixtures');
const A4 = [595.28, 841.89];
const FIXED_DATE = new Date('2026-01-01T00:00:00Z');

export const FIXTURE_PASSWORD = 'pdefinitive';
const OWNER_PASSWORD = 'pdefinitive-propietario';

const md5 = (...parts) => {
  const hash = createHash('md5');
  for (const part of parts) hash.update(part);
  return hash.digest();
};

/** /ID fijo de cada fixture nuevo: 16 bytes derivados de su nombre. */
const fixedId = (name) => md5(`pdefinitive-fixture:${name}`);
export const FIXED_IDS = Object.freeze(
  Object.fromEntries(
    ['contrasena.pdf', 'indice.pdf', 'enlaces.pdf', 'texto.pdf', 'sin-texto.pdf'].map((name) => [
      name,
      fixedId(name).toString('hex'),
    ]),
  ),
);

/**
 * Texto de texto.pdf (CA8, CA9): líneas de cada página, de arriba abajo, con su altura (puntos desde
 * abajo). La última de la página 1 y la primera de la 2 son una frase partida entre las dos; la 7 y la
 * 8 de la página 1, una palabra partida con guion a final de línea. Ningún «ano», tampoco al quitar
 * las tildes ni dentro de otra palabra: «ano» da cero.
 */
export const TEXT_LINES = Object.freeze([
  [
    [770, 'Texto de prueba de Pdefinitive'],
    [740, 'Esta es la línea conocida que se selecciona y se copia.'],
    [716, 'La Búsqueda empieza aquí; otra Búsqueda sigue detrás.'],
    [692, 'En minúsculas: búsqueda, y luego otra búsqueda más.'],
    [668, 'En mayúsculas sin tilde: BUSQUEDA.'],
    [644, 'El año pasado fue un buen año; el AÑO que viene, también.'],
    [620, 'Una palabra partida con guion a final de línea: la bús-'],
    [596, 'queda sigue en la línea siguiente.'],
    [572, 'El pingüino de la Antártida también cuenta.'],
    [60, 'Esta frase empieza al final de la página uno'],
  ],
  [
    [780, 'y termina al principio de la página dos.'],
    [740, 'Búsqueda en la página dos.'],
  ],
  [[780, 'Página tres: una última búsqueda.']],
]);
/** La línea que se selecciona y se copia (CA9). */
export const KNOWN_LINE = TEXT_LINES[0][1][1];
/** Apariciones en texto.pdf de cada consulta (CA8), contadas sin mayúsculas ni tildes, con la ñ propia. */
export const TEXT_COUNTS = Object.freeze({ busqueda: 8, año: 3, ano: 0, pinguino: 1 });

/** Altura (puntos desde abajo) del destino /XYZ del marcador «2.1» de indice.pdf, en la página 7. */
export const INDEX_XYZ_TOP = 400;
/** Rectángulo del enlace interno (a la página 12) de la página 1 de indice.pdf. */
const INDEX_LINK_RECT = [68, 640, 220, 668];

/** Enlaces de la página 1 de enlaces.pdf, en orden: texto y acción (o destino). */
const LINKS = [
  ['Ir a la página 3', { kind: 'goto', page: 2 }],
  ['Destino con nombre: página 4', { kind: 'named', name: 'capitulo-4' }],
  ['https://example.org/ruta?x=1', { kind: 'uri' }],
  ['mailto:alguien@example.org', { kind: 'uri' }],
  ['file:///C:/Windows/win.ini', { kind: 'uri' }],
  ['pdefinitive-prueba:abc', { kind: 'uri' }],
  ['Lanzar un programa', { kind: 'launch' }],
  ['JavaScript', { kind: 'javascript' }],
];

/** Rectángulo [izquierda, abajo, derecha, arriba] del enlace `k` de enlaces.pdf, en puntos. */
export const linkRect = (k) => [72, 760 - 48 * k - 28, 432, 760 - 48 * k];

function setId(pdf, name) {
  const id = PDFHexString.of(fixedId(name).toString('hex'));
  pdf.context.trailerInfo.ID = pdf.context.obj([id, id]);
}

async function multiPage() {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle('Pdefinitive: fixture de varias páginas');
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 12; i++) {
    const [width, height] = i === 7 ? [A4[1], A4[0]] : A4;
    const page = pdf.addPage([width, height]);
    page.drawText(`Página ${i}`, {
      x: 72,
      y: height - 120,
      size: 48,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });
    for (let line = 0; line < 20; line++) {
      page.drawText(`Línea ${line + 1} de la página ${i}: texto de prueba para pintar y buscar.`, {
        x: 72,
        y: height - 180 - line * 20,
        size: 12,
        font,
      });
    }
    page.drawRectangle({
      x: 36,
      y: 36,
      width: width - 72,
      height: height - 72,
      borderColor: rgb(0.2, 0.4, 0.8),
      borderWidth: 2,
    });
  }
  return pdf.save({ useObjectStreams: false });
}

function corrupt() {
  // Generador congruencial fijo: bytes «aleatorios» pero idénticos en cada ejecución.
  let seed = 20261202;
  const garbage = new Uint8Array(4096);
  for (let i = 0; i < garbage.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    garbage[i] = seed >>> 24;
  }
  const header = new TextEncoder().encode('%PDF-1.7\n');
  const trailer = new TextEncoder().encode('\n%%EOF\n');
  const out = new Uint8Array(header.length + garbage.length + trailer.length);
  out.set(header, 0);
  out.set(garbage, header.length);
  out.set(trailer, header.length + garbage.length);
  return out;
}

// --- Cifrado estándar (ISO 32000-1 §7.6.3), revisión 4 con AESV2 ---

const PASSWORD_PADDING = Buffer.from(
  '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
  'hex',
);
const padPassword = (password) =>
  Buffer.concat([Buffer.from(password, 'latin1'), PASSWORD_PADDING]).subarray(0, 32);

/** RC4, que OpenSSL 3 ya no trae por defecto. Solo para /O y /U. */
function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

/** RC4 y 19 pasadas más con la clave XOR i (algoritmos 3 y 5, R ≥ 3). */
function rc4Twenty(key, data) {
  let out = rc4(key, data);
  for (let i = 1; i <= 19; i++) out = rc4(Buffer.from(key.map((b) => b ^ i)), out);
  return out;
}

/** Algoritmo 3: entrada /O. */
function ownerEntry(owner, user) {
  let hash = md5(padPassword(owner));
  for (let i = 0; i < 50; i++) hash = md5(hash);
  return rc4Twenty(hash.subarray(0, 16), padPassword(user));
}

/** Algoritmo 2: clave de cifrado del fichero (128 bits; /EncryptMetadata true). */
function fileKey(user, ownerValue, permissions, firstId) {
  const p = Buffer.alloc(4);
  p.writeInt32LE(permissions);
  let hash = md5(padPassword(user), ownerValue, p, firstId);
  for (let i = 0; i < 50; i++) hash = md5(hash.subarray(0, 16));
  return hash.subarray(0, 16);
}

/** Algoritmo 5: entrada /U (16 bytes y 16 de relleno, aquí ceros). */
const userEntry = (key, firstId) =>
  Buffer.concat([rc4Twenty(key, md5(PASSWORD_PADDING, firstId)), Buffer.alloc(16)]);

/** Algoritmo 1 con AESV2: clave del objeto y AES-128-CBC con relleno PKCS#7, IV delante. El IV sale
 *  del número de objeto para que el resultado sea determinista. */
function encryptObjectData(key, ref, data) {
  const suffix = Buffer.alloc(5);
  suffix.writeUIntLE(ref.objectNumber, 0, 3);
  suffix.writeUInt16LE(ref.generationNumber, 3);
  const objectKey = md5(key, suffix, Buffer.from('sAlT', 'latin1'));
  const iv = md5(`pdefinitive-iv:${ref.objectNumber}:${ref.generationNumber}`);
  const cipher = createCipheriv('aes-128-cbc', objectKey, iv);
  return Buffer.concat([iv, cipher.update(data), cipher.final()]);
}

/** Cifra en sitio las cadenas de un objeto directo (diccionarios y matrices, recursivo). */
function encryptStrings(object, encrypt) {
  const encryptValue = (value) => {
    if (value instanceof PDFString || value instanceof PDFHexString) {
      return PDFHexString.of(encrypt(Buffer.from(value.asBytes())).toString('hex'));
    }
    encryptStrings(value, encrypt);
    return value;
  };
  if (object instanceof PDFDict) {
    for (const [key, value] of object.entries()) object.set(key, encryptValue(value));
  } else if (object instanceof PDFArray) {
    for (let i = 0; i < object.size(); i++) object.set(i, encryptValue(object.get(i)));
  }
}

/** Cifra todo el documento con el gestor estándar V4/R4 AESV2. Necesita el /ID ya puesto. */
async function encryptDocument(pdf, { user, owner, permissions = -4 }) {
  await pdf.flush(); // las fuentes se incrustan al guardar: antes de cifrar, que existan
  const context = pdf.context;
  const firstId = Buffer.from(context.trailerInfo.ID.get(0).asBytes());
  const ownerValue = ownerEntry(owner, user);
  const key = fileKey(user, ownerValue, permissions, firstId);

  for (const [ref, object] of context.enumerateIndirectObjects()) {
    const encrypt = (data) => encryptObjectData(key, ref, data);
    if (object instanceof PDFStream) {
      const dict = object.dict.clone(context);
      encryptStrings(dict, encrypt);
      context.assign(ref, PDFRawStream.of(dict, encrypt(Buffer.from(object.getContents()))));
    } else if (object instanceof PDFString || object instanceof PDFHexString) {
      context.assign(ref, PDFHexString.of(encrypt(Buffer.from(object.asBytes())).toString('hex')));
    } else {
      encryptStrings(object, encrypt);
    }
  }

  // El diccionario /Encrypt y el /ID no se cifran: se añaden después.
  const standardFilter = context.obj({
    Type: 'CryptFilter',
    CFM: 'AESV2',
    AuthEvent: 'DocOpen',
    Length: 16,
  });
  context.trailerInfo.Encrypt = context.register(
    context.obj({
      Filter: 'Standard',
      V: 4,
      R: 4,
      Length: 128,
      CF: context.obj({ StdCF: standardFilter }),
      StmF: PDFName.of('StdCF'),
      StrF: PDFName.of('StdCF'),
      O: PDFHexString.of(ownerValue.toString('hex')),
      U: PDFHexString.of(userEntry(key, firstId).toString('hex')),
      P: PDFNumber.of(permissions),
    }),
  );
}

async function passwordProtected() {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 2; i++) {
    const page = pdf.addPage(A4);
    page.drawText(`Página ${i} de 2`, { x: 72, y: A4[1] - 120, size: 36, font });
    page.drawText('Documento protegido con contraseña para las pruebas de Pdefinitive.', {
      x: 72,
      y: A4[1] - 170,
      size: 12,
      font,
    });
  }
  setId(pdf, 'contrasena.pdf');
  await encryptDocument(pdf, { user: FIXTURE_PASSWORD, owner: OWNER_PASSWORD });
  return pdf.save({ useObjectStreams: false });
}

/** Documento con páginas A4 numeradas, sin metadatos que cambien entre ejecuciones. */
async function numberedPages(count, title) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(title);
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= count; i++) {
    const page = pdf.addPage(A4);
    page.drawText(`Página ${i}`, { x: 72, y: A4[1] - 120, size: 48, font });
  }
  return { pdf, font, pages: pdf.getPages() };
}

/** Marcadores (/Outlines) a partir de un árbol `{ title, dest?, children? }`, todos desplegados. */
function addOutline(pdf, tree) {
  const context = pdf.context;
  const root = context.nextRef();
  const build = (items, parent) => {
    const refs = items.map(() => context.nextRef());
    let count = 0;
    items.forEach((item, i) => {
      const dict = { Title: PDFHexString.fromText(item.title), Parent: parent };
      if (i > 0) dict.Prev = refs[i - 1];
      if (i < items.length - 1) dict.Next = refs[i + 1];
      if (item.dest) dict.Dest = context.obj(item.dest);
      if (item.children?.length) {
        const sub = build(item.children, refs[i]);
        Object.assign(dict, { First: sub.refs[0], Last: sub.refs.at(-1), Count: sub.count });
        count += sub.count;
      }
      context.assign(refs[i], context.obj(dict));
      count += 1;
    });
    return { refs, count };
  };
  const top = build(tree, root);
  context.assign(
    root,
    context.obj({ Type: 'Outlines', First: top.refs[0], Last: top.refs.at(-1), Count: top.count }),
  );
  pdf.catalog.set(PDFName.of('Outlines'), root);
}

async function withOutline() {
  const { pdf, font, pages } = await numberedPages(12, 'Pdefinitive: fixture con índice');
  const ref = (n) => pages[n - 1].ref;
  // En la página 7, una raya y un texto a la altura del destino /XYZ.
  pages[6].drawLine({
    start: { x: 36, y: INDEX_XYZ_TOP },
    end: { x: A4[0] - 36, y: INDEX_XYZ_TOP },
    thickness: 2,
    color: rgb(0.8, 0.1, 0.1),
  });
  pages[6].drawText('Destino del marcador 2.1', { x: 72, y: INDEX_XYZ_TOP - 30, size: 18, font });
  // En la página 1, un enlace interno a la página 12 (el recorrido de CA16 lo usa con el índice y las
  // miniaturas, en el mismo documento).
  const link = INDEX_LINK_RECT;
  pages[0].drawText('Ir a la página 12', {
    x: link[0] + 4,
    y: link[1] + 9,
    size: 14,
    font,
    color: rgb(0.1, 0.25, 0.75),
  });
  pages[0].node.set(
    PDFName.of('Annots'),
    pdf.context.obj([
      pdf.context.register(
        pdf.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: link,
          Border: [0, 0, 0],
          A: { S: 'GoTo', D: [ref(12), 'Fit'] },
        }),
      ),
    ]),
  );
  addOutline(pdf, [
    {
      title: 'Capítulo 1',
      dest: [ref(1), 'Fit'],
      children: [
        { title: '1.1', dest: [ref(2), 'Fit'], children: [{ title: '1.1.1', dest: [ref(3), 'Fit'] }] },
        { title: '1.2', dest: [ref(4), 'Fit'] },
      ],
    },
    {
      title: 'Capítulo 2',
      dest: [ref(5), 'Fit'],
      children: [{ title: '2.1', dest: [ref(7), 'XYZ', 0, INDEX_XYZ_TOP, null] }],
    },
    { title: 'Marcador sin destino' },
    { title: 'Capítulo 3', dest: [ref(10), 'Fit'] },
  ]);
  setId(pdf, 'indice.pdf');
  return pdf.save({ useObjectStreams: false });
}

async function withLinks() {
  const { pdf, font, pages } = await numberedPages(4, 'Pdefinitive: fixture con enlaces');
  const context = pdf.context;
  const ref = (n) => pages[n - 1].ref;
  const annots = LINKS.map(([label, target], k) => {
    const [left, bottom, right] = linkRect(k);
    pages[0].drawText(label, { x: left + 4, y: bottom + 9, size: 14, font, color: rgb(0.1, 0.25, 0.75) });
    pages[0].drawLine({
      start: { x: left + 4, y: bottom + 6 },
      end: { x: right - 4, y: bottom + 6 },
      thickness: 0.75,
      color: rgb(0.1, 0.25, 0.75),
    });
    const dict = { Type: 'Annot', Subtype: 'Link', Rect: linkRect(k), Border: [0, 0, 0] };
    switch (target.kind) {
      case 'goto':
        dict.A = { S: 'GoTo', D: [ref(target.page + 1), 'Fit'] };
        break;
      case 'named':
        dict.Dest = PDFString.of(target.name);
        break;
      case 'uri':
        dict.A = { S: 'URI', URI: PDFString.of(label) };
        break;
      case 'launch':
        dict.A = { S: 'Launch', F: PDFString.of('calc.exe') };
        break;
      case 'javascript':
        dict.A = { S: 'JavaScript', JS: PDFString.of("app.alert('hola');") };
        break;
    }
    return context.register(context.obj(dict));
  });
  pages[0].node.set(PDFName.of('Annots'), context.obj(annots));
  pdf.catalog.set(
    PDFName.of('Names'),
    context.obj({ Dests: { Names: [PDFString.of('capitulo-4'), [ref(4), 'Fit']] } }),
  );
  setId(pdf, 'enlaces.pdf');
  return pdf.save({ useObjectStreams: false });
}

/** Documento sin metadatos que cambien entre ejecuciones. */
async function fixedDocument(title) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(title);
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
  return pdf;
}

async function withText() {
  const pdf = await fixedDocument('Pdefinitive: fixture con texto conocido');
  const font = await pdf.embedFont(StandardFonts.Helvetica); // WinAnsi: tildes, ñ, Ñ y ü
  for (const lines of TEXT_LINES) {
    const page = pdf.addPage(A4);
    lines.forEach(([y, text], k) =>
      page.drawText(text, { x: 72, y, size: k === 0 && y === 770 ? 20 : 14, font }),
    );
  }
  setId(pdf, 'texto.pdf');
  return pdf.save({ useObjectStreams: false });
}

async function withoutText() {
  const pdf = await fixedDocument('Pdefinitive: fixture sin texto');
  const page = pdf.addPage(A4);
  page.drawRectangle({ x: 72, y: 500, width: 300, height: 200, color: rgb(0.85, 0.9, 1), borderWidth: 2 });
  page.drawCircle({ x: 300, y: 300, size: 80, color: rgb(1, 0.85, 0.6) });
  page.drawLine({ start: { x: 72, y: 150 }, end: { x: 520, y: 180 }, thickness: 3 });
  setId(pdf, 'sin-texto.pdf');
  return pdf.save({ useObjectStreams: false });
}

/** Bytes de cada fixture, por nombre. No escribe nada. */
export async function buildFixtures() {
  return {
    'varias-paginas.pdf': await multiPage(),
    'corrupto.pdf': corrupt(),
    'contrasena.pdf': await passwordProtected(),
    'indice.pdf': await withOutline(),
    'enlaces.pdf': await withLinks(),
    'texto.pdf': await withText(),
    'sin-texto.pdf': await withoutText(),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(TARGET, { recursive: true });
  const fixtures = await buildFixtures();
  for (const [name, bytes] of Object.entries(fixtures)) writeFileSync(join(TARGET, name), bytes);
  console.log(`fixtures/ generados: ${Object.keys(fixtures).join(', ')}`);
}
