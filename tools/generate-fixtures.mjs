// Genera los PDF de prueba de fixtures/ (deterministas: misma salida en cada ejecución).
//   node tools/generate-fixtures.mjs
// - varias-paginas.pdf: 12 páginas A4 con texto; la 7 apaisada (tamaños mezclados). Sin /ID, para el
//   camino de reserva de la identidad (ruta, tamaño y fecha).
// - corrupto.pdf: cabecera PDF seguida de bytes sin estructura; ningún lector puede abrirlo.
// - contrasena.pdf: dos páginas cifradas con el gestor estándar V4/R4 AESV2 de 128 bits (ISO 32000-1
//   §7.6). Contraseña de usuario FIXTURE_PASSWORD; la de propietario es otra.
// - cifrado-*.pdf: las mismas dos páginas con los demás cifrados habituales (CA14, `ENCRYPTED`):
//   RC4 de 40 bits (R2), RC4 de 128 (R3), AES-128 (R4) y AES-256 (R6), con contraseña de usuario o
//   solo con la de propietario.
// - indice.pdf: 12 páginas con un índice de tres niveles, un destino /XYZ en la página 7 y un
//   marcador sin destino.
// - enlaces.pdf: 4 páginas; en la 1, enlaces internos (GoTo y destino con nombre), URI de varios
//   esquemas, una acción Launch y una JavaScript.
// - texto.pdf: 3 páginas en Helvetica (WinAnsi) con un texto conocido (TEXT_LINES): una línea para
//   copiar, «Búsqueda» y «año» en varias formas, una palabra partida con guion y una frase que pasa
//   de la página 1 a la 2.
// - sin-texto.pdf: una página con solo formas vectoriales.
// - anotado.pdf: dos páginas de texto con anotaciones «de otro lector» (spec 002, CA6): un Highlight,
//   un Underline y un StrikeOut (este sin /NM) sobre líneas conocidas, una nota Text con su Popup, un
//   FreeText y un enlace. Todas con su /AP, /T y /M fijos.
// - firmado.pdf: una página de texto con una firma adbe.pkcs7.detached (spec 002, CA11), sin DocMDP,
//   hecha con el certificado de prueba autofirmado firma-prueba.crt.pem (RSA 2.048, SHA-256). La clave
//   privada se genera en memoria con una semilla fija y no se escribe nunca: en fixtures/ van solo el
//   certificado y el PDF firmado.
// Importarlo no escribe nada: solo lanzado como script.
import { createCipheriv, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';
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

/** Esquemas del gestor estándar de cifrado (ISO 32000-1 §7.6.3 e ISO 32000-2 §7.6.4): V, R, bytes de
 *  la clave y método. */
const SCHEMES = Object.freeze({
  'rc4-40': { V: 1, R: 2, bytes: 5, method: 'RC4' },
  'rc4-128': { V: 2, R: 3, bytes: 16, method: 'RC4' },
  'aes-128': { V: 4, R: 4, bytes: 16, method: 'AESV2' },
  'aes-256': { V: 5, R: 6, bytes: 32, method: 'AESV3' },
});

/** Los PDF cifrados de fixtures/ (CA14): cada esquema con contraseña de usuario (FIXTURE_PASSWORD) y
 *  solo con la de propietario (`user` vacía: se abren sin pedirla, pero van cifrados). */
export const ENCRYPTED = Object.freeze(
  [
    ['contrasena.pdf', 'aes-128', FIXTURE_PASSWORD],
    ['cifrado-aes-128-propietario.pdf', 'aes-128', ''],
    ['cifrado-rc4-40.pdf', 'rc4-40', FIXTURE_PASSWORD],
    ['cifrado-rc4-40-propietario.pdf', 'rc4-40', ''],
    ['cifrado-rc4-128.pdf', 'rc4-128', FIXTURE_PASSWORD],
    ['cifrado-rc4-128-propietario.pdf', 'rc4-128', ''],
    ['cifrado-aes-256.pdf', 'aes-256', FIXTURE_PASSWORD],
    ['cifrado-aes-256-propietario.pdf', 'aes-256', ''],
  ].map(([name, scheme, user]) => Object.freeze({ name, scheme, user, ...SCHEMES[scheme] })),
);
/** La línea de las dos páginas de los PDF cifrados. */
export const PROTECTED_LINE = 'Documento protegido con contraseña para las pruebas de Pdefinitive.';

const md5 = (...parts) => {
  const hash = createHash('md5');
  for (const part of parts) hash.update(part);
  return hash.digest();
};

/** /ID fijo de cada fixture nuevo: 16 bytes derivados de su nombre. */
const fixedId = (name) => md5(`pdefinitive-fixture:${name}`);
export const FIXED_IDS = Object.freeze(
  Object.fromEntries(
    [
      ...ENCRYPTED.map((e) => e.name),
      'indice.pdf',
      'enlaces.pdf',
      'texto.pdf',
      'sin-texto.pdf',
      'anotado.pdf',
      'firmado.pdf',
    ].map((name) => [name, fixedId(name).toString('hex')]),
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

/** Algoritmo 3: entrada /O. Con R2, una pasada de MD5 y otra de RC4; desde R3, 51 y 20. */
function ownerEntry(owner, user, { R, bytes }) {
  let hash = md5(padPassword(owner));
  if (R >= 3) for (let i = 0; i < 50; i++) hash = md5(hash);
  const key = hash.subarray(0, bytes);
  return R >= 3 ? rc4Twenty(key, padPassword(user)) : rc4(key, padPassword(user));
}

/** Algoritmo 2: clave de cifrado del fichero (/EncryptMetadata true). Desde R3, 50 pasadas más. */
function fileKey(user, ownerValue, permissions, firstId, { R, bytes }) {
  const p = Buffer.alloc(4);
  p.writeInt32LE(permissions);
  let hash = md5(padPassword(user), ownerValue, p, firstId);
  if (R >= 3) for (let i = 0; i < 50; i++) hash = md5(hash.subarray(0, bytes));
  return hash.subarray(0, bytes);
}

/** Entrada /U. R2, algoritmo 4: el relleno cifrado con RC4. Desde R3, algoritmo 5: 16 bytes y 16 de
 *  relleno, aquí ceros. */
const userEntry = (key, firstId, { R }) =>
  R >= 3
    ? Buffer.concat([rc4Twenty(key, md5(PASSWORD_PADDING, firstId)), Buffer.alloc(16)])
    : rc4(key, PASSWORD_PADDING);

/** Algoritmo 1: con RC4 y AESV2, una clave por objeto (con AESV2, también «sAlT»); con AESV3, la del
 *  fichero. AES va en CBC con relleno PKCS#7 y el IV delante; el IV sale del número de objeto para
 *  que el resultado sea determinista. */
function encryptObjectData(key, ref, data, { method, bytes }) {
  const iv = md5(`pdefinitive-iv:${ref.objectNumber}:${ref.generationNumber}`);
  if (method === 'AESV3') {
    const cipher = createCipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([iv, cipher.update(data), cipher.final()]);
  }
  const suffix = Buffer.alloc(5);
  suffix.writeUIntLE(ref.objectNumber, 0, 3);
  suffix.writeUInt16LE(ref.generationNumber, 3);
  if (method === 'RC4') return rc4(md5(key, suffix).subarray(0, Math.min(bytes + 5, 16)), data);
  const objectKey = md5(key, suffix, Buffer.from('sAlT', 'latin1'));
  const cipher = createCipheriv('aes-128-cbc', objectKey, iv);
  return Buffer.concat([iv, cipher.update(data), cipher.final()]);
}

const sha = (bits, ...parts) => {
  const hash = createHash(`sha${bits}`);
  for (const part of parts) hash.update(part);
  return hash.digest();
};

/** AES-256 sin relleno, en CBC con IV a cero (/UE, /OE) o en ECB (/Perms). */
function aes256(key, data, mode) {
  const cipher = createCipheriv(`aes-256-${mode}`, key, mode === 'cbc' ? Buffer.alloc(16) : null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

/** Algoritmo 2.B (ISO 32000-2 §7.6.4.3.4): el hash de R6, de 64 rondas o más. */
function hashR6(password, salt, userEntry = Buffer.alloc(0)) {
  let k = sha(256, password, salt, userEntry);
  let e = Buffer.alloc(1);
  for (let round = 0; round < 64 || e.at(-1) > round - 32; round++) {
    const block = Buffer.concat([password, k, userEntry]);
    const cipher = createCipheriv('aes-128-cbc', k.subarray(0, 16), k.subarray(16, 32));
    cipher.setAutoPadding(false);
    e = Buffer.concat([cipher.update(Buffer.concat(Array(64).fill(block))), cipher.final()]);
    const sum = e.subarray(0, 16).reduce((total, byte) => total + byte, 0);
    k = sha([256, 384, 512][sum % 3], e);
  }
  return k.subarray(0, 32);
}

/** R6 (AESV3): la clave del fichero, de 32 bytes, y /U, /UE, /O, /OE y /Perms (algoritmos 8, 9 y
 *  10). Las sales y los bytes al azar de /Perms salen del nombre del fixture. */
function entriesR6(name, user, owner, permissions) {
  const seeded = (what, size) => sha(256, `pdefinitive-fixture:${name}:${what}`).subarray(0, size);
  const key = seeded('clave', 32);
  const [userValidation, userKey, ownerValidation, ownerKey] = ['uvs', 'uks', 'ovs', 'oks'].map((s) =>
    seeded(s, 8),
  );
  const userBytes = Buffer.from(user, 'utf8').subarray(0, 127);
  const ownerBytes = Buffer.from(owner, 'utf8').subarray(0, 127);
  const U = Buffer.concat([hashR6(userBytes, userValidation), userValidation, userKey]);
  const O = Buffer.concat([hashR6(ownerBytes, ownerValidation, U), ownerValidation, ownerKey]);
  const perms = Buffer.alloc(16);
  perms.writeInt32LE(permissions, 0);
  perms.writeUInt32LE(0xffffffff, 4);
  perms.write('Tadb', 8, 'latin1'); // T: /EncryptMetadata true
  seeded('perms', 4).copy(perms, 12);
  return {
    key,
    O,
    U,
    OE: aes256(hashR6(ownerBytes, ownerKey, U), key, 'cbc'),
    UE: aes256(hashR6(userBytes, userKey), key, 'cbc'),
    Perms: aes256(key, perms, 'ecb'),
  };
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

/** Cifra todo el documento con el gestor estándar y el esquema dado (`SCHEMES`). Necesita el /ID ya
 *  puesto. */
async function encryptDocument(pdf, { name, user, owner, permissions = -4, scheme = 'aes-128' }) {
  const params = SCHEMES[scheme];
  await pdf.flush(); // las fuentes se incrustan al guardar: antes de cifrar, que existan
  const context = pdf.context;
  const firstId = Buffer.from(context.trailerInfo.ID.get(0).asBytes());
  let key;
  let entries;
  if (params.R === 6) {
    ({ key, ...entries } = entriesR6(name, user, owner, permissions));
    // Como Acrobat: AES-256 en un PDF 1.7, con la extensión de nivel 8 de Adobe.
    pdf.catalog.set(
      PDFName.of('Extensions'),
      context.obj({ ADBE: { BaseVersion: PDFName.of('1.7'), ExtensionLevel: 8 } }),
    );
  } else {
    const O = ownerEntry(owner, user, params);
    key = fileKey(user, O, permissions, firstId, params);
    entries = { O, U: userEntry(key, firstId, params) };
  }

  for (const [ref, object] of context.enumerateIndirectObjects()) {
    const encrypt = (data) => encryptObjectData(key, ref, data, params);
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
  const hex = (bytes) => PDFHexString.of(bytes.toString('hex'));
  const filters =
    params.V >= 4
      ? {
          CF: context.obj({
            StdCF: context.obj({
              Type: 'CryptFilter',
              CFM: params.method,
              AuthEvent: 'DocOpen',
              Length: params.R === 6 ? 32 : 16,
            }),
          }),
          StmF: PDFName.of('StdCF'),
          StrF: PDFName.of('StdCF'),
        }
      : {};
  context.trailerInfo.Encrypt = context.register(
    context.obj({
      Filter: 'Standard',
      V: params.V,
      R: params.R,
      Length: params.bytes * 8,
      ...filters,
      O: hex(entries.O),
      U: hex(entries.U),
      ...(params.R === 6 ? { OE: hex(entries.OE), UE: hex(entries.UE) } : {}),
      P: PDFNumber.of(permissions),
      ...(params.R === 6 ? { Perms: hex(entries.Perms) } : {}),
    }),
  );
}

/** Dos páginas con una línea conocida (`PROTECTED_LINE`), cifradas como dice `ENCRYPTED`. */
async function passwordProtected({ name, scheme, user }) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 2; i++) {
    const page = pdf.addPage(A4);
    page.drawText(`Página ${i} de 2`, { x: 72, y: A4[1] - 120, size: 36, font });
    page.drawText(PROTECTED_LINE, { x: 72, y: A4[1] - 170, size: 12, font });
  }
  setId(pdf, name);
  await encryptDocument(pdf, { name, user, owner: OWNER_PASSWORD, scheme });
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

/** Fecha de modificación (/M) fija de las anotaciones de los fixtures. */
const ANNOT_DATE = 'D:20260101000000Z';

/**
 * Texto de anotado.pdf: líneas de cada página ([altura en puntos desde abajo, texto]) y lo que llevan
 * sus anotaciones «de otro lector» (spec 002, CA6). Helvetica 14, salvo el título (20).
 */
export const ANNOTATED = Object.freeze({
  author: 'Otro lector',
  lines: Object.freeze([
    Object.freeze([
      [770, 'Fixture con anotaciones de otro lector'],
      [740, 'Esta línea la resaltó otro lector en amarillo.'],
      [716, 'Esta línea la subrayó otro lector en azul.'],
      [692, 'Esta línea la tachó otro lector en rojo.'],
      [644, 'Un cuadro de texto libre, que no se edita:'],
      [572, 'Ir a la página dos'],
    ]),
    Object.freeze([
      [780, 'Página dos del fixture con anotaciones'],
      [740, 'Junto a esta línea hay una nota de otro lector.'],
    ]),
  ]),
  /** /NM de las que lo llevan; el tachado no lleva (identidad por número de objeto). */
  names: Object.freeze({ highlight: 'otro-lector-resaltado', underline: 'otro-lector-subrayado' }),
  /** /C de cada una, en 0–1. */
  colors: Object.freeze({
    highlight: [1, 1, 0],
    underline: [0, 0.4, 1],
    strikeOut: [0.9, 0.1, 0.1],
    note: [1, 0.85, 0.2],
  }),
  note: 'Nota de otro lector: revisar esta frase.',
  freeText: 'Texto libre de otro lector',
  /** Rectángulos [izquierda, abajo, derecha, arriba] del icono de la nota y de su Popup (página 2). */
  noteRect: Object.freeze([500, 735, 520, 755]),
  popupRect: Object.freeze([400, 620, 580, 720]),
  freeTextRect: Object.freeze([72, 604, 330, 632]),
});

const fmt = (n) => String(Math.round(n * 1000) / 1000);

/** Cuadrilátero [x1, y1, x2, y2, x3, y3, x4, y4] y rectángulo de una línea de Helvetica 14 de `width`
 *  puntos con su base en `y`: de la parte baja de los descendentes a la alta de las mayúsculas. */
function lineBox(x, y, width) {
  const [left, right, bottom, top] = [x, x + width, y - 3, y + 11];
  return { quad: [left, top, right, top, left, bottom, right, bottom], rect: [left, bottom, right, top] };
}

/** Apariencia (/AP /N) de una anotación: un XObject de formulario con su contenido. */
function appearance(context, rect, content, resources = {}) {
  return context.register(
    context.stream(content, {
      Type: 'XObject',
      Subtype: 'Form',
      FormType: 1,
      BBox: rect,
      Matrix: [1, 0, 0, 1, 0, 0],
      Resources: resources,
    }),
  );
}

/** Contenido de la apariencia de una marca: el resaltado multiplica (spec 002, F-09); el subrayado y
 *  el tachado son una línea. */
function markupContent(subtype, [r, g, b], [left, bottom, right, top]) {
  const color = `${fmt(r)} ${fmt(g)} ${fmt(b)}`;
  if (subtype === 'Highlight')
    return `/GS0 gs ${color} rg ${fmt(left)} ${fmt(bottom)} ${fmt(right - left)} ${fmt(top - bottom)} re f`;
  const y = subtype === 'Underline' ? bottom + 1 : (bottom + top) / 2;
  return `${color} RG 1 w ${fmt(left)} ${fmt(y)} m ${fmt(right)} ${fmt(y)} l S`;
}

const MULTIPLY = { ExtGState: { GS0: { Type: 'ExtGState', BM: 'Multiply', CA: 1, ca: 1 } } };

/**
 * Añade a `page` una marca (Highlight, Underline o StrikeOut) con su /AP; con `contents`, también su
 * nota y un Popup enlazado en los dos sentidos. Devuelve la referencia de la anotación. Lo usan
 * anotado.pdf y tools/annotated-copy.mjs.
 */
export function addMarkup(pdf, page, { subtype, quad, rect, color, name, author, contents, popupRect, ap }) {
  const context = pdf.context;
  const dict = context.obj({
    Type: 'Annot',
    Subtype: subtype,
    Rect: rect,
    QuadPoints: quad,
    C: color,
    CA: 1,
    F: 4,
    M: PDFString.of(ANNOT_DATE),
    AP: {
      N:
        ap ??
        appearance(
          context,
          rect,
          markupContent(subtype, color, rect),
          subtype === 'Highlight' ? MULTIPLY : {},
        ),
    },
  });
  if (name) dict.set(PDFName.of('NM'), PDFString.of(name));
  if (author) dict.set(PDFName.of('T'), PDFString.of(author));
  if (contents !== undefined) dict.set(PDFName.of('Contents'), PDFHexString.fromText(contents));
  const ref = context.register(dict);
  page.node.addAnnot(ref);
  if (contents !== undefined && popupRect) addPopup(pdf, page, ref, popupRect);
  return ref;
}

/** Popup cerrado de la anotación `parent`, en `rect`, enlazado en los dos sentidos. */
function addPopup(pdf, page, parent, rect) {
  const context = pdf.context;
  const popup = context.register(
    context.obj({ Type: 'Annot', Subtype: 'Popup', Rect: rect, Parent: parent, Open: false }),
  );
  context.lookup(parent, PDFDict).set(PDFName.of('Popup'), popup);
  page.node.addAnnot(popup);
  return popup;
}

/** Apariencia de una marca para reutilizarla en varias anotaciones con el mismo rectángulo. */
export function markupAppearance(pdf, subtype, color, rect) {
  return appearance(
    pdf.context,
    rect,
    markupContent(subtype, color, rect),
    subtype === 'Highlight' ? MULTIPLY : {},
  );
}

async function annotated() {
  const pdf = await fixedDocument('Pdefinitive: fixture con anotaciones de otro lector');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const context = pdf.context;
  const pages = ANNOTATED.lines.map((lines) => {
    const page = pdf.addPage(A4);
    lines.forEach(([y, text], k) => page.drawText(text, { x: 72, y, size: k === 0 ? 20 : 14, font }));
    return page;
  });
  const [first, second] = pages;
  const box = (page, k) => {
    const [y, text] = ANNOTATED.lines[page][k];
    return lineBox(72, y, font.widthOfTextAtSize(text, 14));
  };
  const author = ANNOTATED.author;
  const { names, colors } = ANNOTATED;
  addMarkup(pdf, first, {
    subtype: 'Highlight',
    ...box(0, 1),
    color: colors.highlight,
    name: names.highlight,
    author,
  });
  addMarkup(pdf, first, {
    subtype: 'Underline',
    ...box(0, 2),
    color: colors.underline,
    name: names.underline,
    author,
  });
  // Sin /NM: su identidad es su número de objeto.
  addMarkup(pdf, first, { subtype: 'StrikeOut', ...box(0, 3), color: colors.strikeOut, author });

  // Un FreeText (se ve; no se edita ni se lista).
  const [fl, fb, fr, ft] = ANNOTATED.freeTextRect;
  const freeTextAp = appearance(
    context,
    ANNOTATED.freeTextRect,
    `0 0 0 RG 1 w ${fl + 0.5} ${fb + 0.5} ${fr - fl - 1} ${ft - fb - 1} re S ` +
      `BT /Helv 12 Tf 0 0 0 rg ${fl + 6} ${fb + 9} Td (${ANNOTATED.freeText}) Tj ET`,
    { Font: { Helv: font.ref } },
  );
  first.node.addAnnot(
    context.register(
      context.obj({
        Type: 'Annot',
        Subtype: 'FreeText',
        Rect: ANNOTATED.freeTextRect,
        Contents: PDFString.of(ANNOTATED.freeText),
        DA: PDFString.of('/Helv 12 Tf 0 0 0 rg'),
        F: 4,
        T: PDFString.of(author),
        M: PDFString.of(ANNOT_DATE),
        AP: { N: freeTextAp },
      }),
    ),
  );
  // Un enlace a la página 2 (sigue funcionando; no se selecciona).
  first.node.addAnnot(
    context.register(
      context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: box(0, 5).rect,
        Border: [0, 0, 0],
        A: { S: 'GoTo', D: [second.ref, 'Fit'] },
      }),
    ),
  );

  // Nota Text (bocadillo) con su /Contents y su Popup, en la página 2.
  const [nl, nb, nr, nt] = ANNOTATED.noteRect;
  const [r, g, b] = colors.note;
  const noteAp = appearance(
    context,
    ANNOTATED.noteRect,
    `${fmt(r)} ${fmt(g)} ${fmt(b)} rg 0 0 0 RG 1 w ` +
      `${nl + 0.5} ${nb + 4.5} m ${nl + 0.5} ${nt - 0.5} l ${nr - 0.5} ${nt - 0.5} l ${nr - 0.5} ${nb + 4.5} l ` +
      `${nl + 8.5} ${nb + 4.5} l ${nl + 6.5} ${nb + 0.5} l ${nl + 4.5} ${nb + 4.5} l h B`,
  );
  const note = context.register(
    context.obj({
      Type: 'Annot',
      Subtype: 'Text',
      Rect: ANNOTATED.noteRect,
      Name: 'Comment',
      C: colors.note,
      CA: 1,
      F: 4,
      Contents: PDFHexString.fromText(ANNOTATED.note),
      NM: PDFString.of('otro-lector-nota'),
      T: PDFString.of(author),
      M: PDFString.of(ANNOT_DATE),
      AP: { N: noteAp },
    }),
  );
  second.node.addAnnot(note);
  addPopup(pdf, second, note, ANNOTATED.popupRect);
  setId(pdf, 'anotado.pdf');
  return pdf.save({ useObjectStreams: false });
}

// --- firmado.pdf (spec 002, CA11; tasks.md, T-16) ---

/** Texto de firmado.pdf: [altura en puntos desde abajo, texto]. La segunda línea se anota en CA11. */
export const SIGNED = Object.freeze({
  lines: Object.freeze([
    [770, 'Documento firmado de prueba'],
    [740, 'Esta línea se resalta después de firmar.'],
    [716, 'La firma cubre esta revisión entera.'],
  ]),
  subject: 'Pdefinitive (solo pruebas)',
  /** Fecha de la firma (y de su /M), fija: el PDF sale igual en cada generación. */
  date: new Date('2026-01-01T12:00:00Z'),
});

/** Hueco de /Contents para la firma CMS, en bytes (el doble en hexadecimal). */
const SIGNATURE_SPACE = 8192;
/** Valor de relleno de /ByteRange antes de saber los desplazamientos: 10 cifras, como el más largo. */
const BYTE_RANGE_PLACEHOLDER = 9_999_999_999;

/** Generador de aleatorios con semilla fija: la clave sale igual en cada generación (comprobado:
 *  la misma huella en dos procesos), en 1 s, sin escribirla nunca. Con `prng`, forge no usa la
 *  generación nativa de Node, que no es reproducible. */
function seededRandom() {
  const prng = forge.random.createInstance();
  let counter = 0;
  prng.seedFileSync = (needed) => {
    let out = '';
    while (out.length < needed) {
      out += createHash('sha256').update(`pdefinitive-firma-prueba:${counter++}`).digest('binary');
    }
    return out.slice(0, needed);
  };
  return prng;
}

/** La clave y el certificado de prueba, una vez por proceso y solo en memoria. */
let signingIdentity = null;
function testIdentity() {
  if (signingIdentity) return signingIdentity;
  const keys = forge.pki.rsa.generateKeyPair({
    bits: 2048,
    e: 0x10001,
    prng: seededRandom(),
    algorithm: 'PRIMEINC',
  });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2036-01-01T00:00:00Z');
  const name = [
    { name: 'commonName', value: SIGNED.subject },
    { name: 'organizationName', value: 'Pdefinitive' },
  ];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create()); // PKCS#1 v1.5: determinista
  signingIdentity = { key: keys.privateKey, cert };
  return signingIdentity;
}

/** El certificado de prueba en PEM (fixtures/firma-prueba.crt.pem), con LF: git lo guarda así
 *  (.gitattributes) y el test compara lo generado con lo de fixtures/ en cada sistema. */
const testCertificatePem = () =>
  Buffer.from(forge.pki.certificateToPem(testIdentity().cert).replace(/\r\n/g, '\n'), 'latin1');

/** Firma CMS separada (adbe.pkcs7.detached) de `content`, con SHA-256 y la fecha fija. */
function detachedSignature(content) {
  const { key, cert } = testIdentity();
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(content.toString('binary'));
  p7.addCertificate(cert);
  p7.addSigner({
    key,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: SIGNED.date },
    ],
  });
  p7.sign({ detached: true });
  return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary');
}

/**
 * Una página de texto con un campo de firma y su firma, sin DocMDP (se permiten cambios posteriores).
 * pdf-lib escribe el documento con huecos en /ByteRange y /Contents; después se ponen los
 * desplazamientos (con el mismo número de bytes) y la firma de todo menos /Contents.
 */
async function signed() {
  const pdf = await fixedDocument('Pdefinitive: fixture firmado');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage(A4);
  SIGNED.lines.forEach(([y, text], k) => page.drawText(text, { x: 72, y, size: k === 0 ? 20 : 14, font }));
  const { context } = pdf;
  const signature = context.register(
    context.obj({
      Type: 'Sig',
      Filter: 'Adobe.PPKLite',
      SubFilter: 'adbe.pkcs7.detached',
      ByteRange: [0, BYTE_RANGE_PLACEHOLDER, BYTE_RANGE_PLACEHOLDER, BYTE_RANGE_PLACEHOLDER],
      Contents: PDFHexString.of('0'.repeat(SIGNATURE_SPACE * 2)),
      Name: PDFString.of(SIGNED.subject),
      Reason: PDFString.of('Fixture de prueba de Pdefinitive'),
      M: PDFString.fromDate(SIGNED.date),
    }),
  );
  const field = context.register(
    context.obj({
      Type: 'Annot',
      Subtype: 'Widget',
      FT: 'Sig',
      T: PDFString.of('Firma1'),
      Rect: [0, 0, 0, 0],
      F: 132, // Print y Locked
      V: signature,
      P: page.ref,
    }),
  );
  page.node.addAnnot(field);
  pdf.catalog.set(PDFName.of('AcroForm'), context.obj({ Fields: [field], SigFlags: 3 }));
  setId(pdf, 'firmado.pdf');
  // Termina en «%%EOF» con su salto de línea, dentro de lo firmado, como los firmadores habituales:
  // pdf-lib no lo pone.
  const bytes = Buffer.concat([await pdf.save({ useObjectStreams: false }), Buffer.from('\n')]);

  const text = bytes.toString('latin1');
  const hole = `<${'0'.repeat(SIGNATURE_SPACE * 2)}>`;
  const start = text.indexOf(hole);
  const range = `[ 0 ${BYTE_RANGE_PLACEHOLDER} ${BYTE_RANGE_PLACEHOLDER} ${BYTE_RANGE_PLACEHOLDER} ]`;
  const at = text.indexOf(range);
  if (start < 0 || text.indexOf(hole, start + 1) >= 0 || at < 0 || text.indexOf(range, at + 1) >= 0)
    throw new Error('firmado.pdf: no se encuentran los huecos de la firma');
  const end = start + hole.length;
  // Mismo número de bytes que el hueco: los espacios que sobran, antes del corchete.
  const actual = `[ 0 ${start} ${end} ${bytes.length - end}`.padEnd(range.length - 1, ' ') + ']';
  bytes.write(actual, at, 'latin1');
  const signatureDer = detachedSignature(Buffer.concat([bytes.subarray(0, start), bytes.subarray(end)]));
  if (signatureDer.length > SIGNATURE_SPACE) throw new Error('firmado.pdf: la firma no cabe en /Contents');
  bytes.write(signatureDer.toString('hex').toUpperCase(), start + 1, 'latin1');
  return new Uint8Array(bytes);
}

/** Bytes de cada fixture, por nombre. No escribe nada. */
export async function buildFixtures() {
  return {
    'varias-paginas.pdf': await multiPage(),
    'corrupto.pdf': corrupt(),
    ...Object.fromEntries(
      await Promise.all(ENCRYPTED.map(async (e) => [e.name, await passwordProtected(e)])),
    ),
    'indice.pdf': await withOutline(),
    'enlaces.pdf': await withLinks(),
    'texto.pdf': await withText(),
    'sin-texto.pdf': await withoutText(),
    'anotado.pdf': await annotated(),
    'firmado.pdf': await signed(),
    'firma-prueba.crt.pem': new Uint8Array(testCertificatePem()),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(TARGET, { recursive: true });
  const fixtures = await buildFixtures();
  for (const [name, bytes] of Object.entries(fixtures)) writeFileSync(join(TARGET, name), bytes);
  console.log(`fixtures/ generados: ${Object.keys(fixtures).join(', ')}`);
}
