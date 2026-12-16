// Verificador de firmas adbe.pkcs7.detached de un PDF (spec 002, CA11; tasks.md, T-16). Solo desarrollo.
//   node tools/verify-signature.mjs fichero.pdf [certificado.pem]
// Por cada /ByteRange del fichero:
// - cubre el fichero desde el byte 0 hasta el final justo de su revisión (su %%EOF y su salto de línea),
//   menos el hueco de /Contents: la revisión firmada es un prefijo intacto del fichero, y lo que venga
//   detrás son revisiones posteriores (anexos);
// - el resumen SHA-256 de esos bytes es el que lleva la firma (atributo messageDigest);
// - la firma RSA de los atributos firmados verifica con la clave del certificado que va en la firma
//   (con node:crypto, no con forge, que solo lee el ASN.1), y ese certificado es el del firmante;
// - si se da un certificado, es ese.
// Y de todo el fichero, lo que fallaba en el que Adobe dio por no válido (2026-12-16):
// - cada %%EOF ocupa su propia línea;
// - los anexos posteriores a la firma solo llevan objetos permitidos (checkAnnexes, D-02): anotaciones,
//   sus apariencias y la página o la lista cuyo /Annots cambia.
// Sale con 0 si hay firmas y todas son válidas.
import { X509Certificate, createHash, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream } from 'pdf-lib';

const { asn1 } = forge;
const OID = {
  signedData: '1.2.840.113549.1.7.2',
  data: '1.2.840.113549.1.7.1',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  sha256: '2.16.840.1.101.3.4.2.1',
};

const BYTE_RANGE = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
const derOf = (node) => Buffer.from(asn1.toDer(node).getBytes(), 'binary');
const oidOf = (node) => asn1.derToOid(node.value);

/** Atributos firmados: tipo → nodo de su valor (el primero del SET). */
function attributesOf(node) {
  const out = new Map();
  for (const attribute of node.value) {
    const [type, values] = attribute.value;
    out.set(oidOf(type), values.value[0]);
  }
  return out;
}

/** Lee la firma CMS (ContentInfo con SignedData) y devuelve lo que hace falta para comprobarla. */
function parseCms(der) {
  // El hueco de /Contents va relleno de ceros detrás del DER: se lee solo el primer objeto.
  const root = asn1.fromDer(forge.util.createBuffer(der.toString('binary')), { parseAllBytes: false });
  const [contentType, explicit] = root.value;
  if (oidOf(contentType) !== OID.signedData) throw new Error('no es SignedData');
  const signedData = explicit.value[0].value;
  const certificatesNode = signedData.find((n) => n.tagClass === asn1.Class.CONTEXT_SPECIFIC && n.type === 0);
  const signerInfos = signedData[signedData.length - 1].value;
  if (signerInfos.length !== 1) throw new Error(`${signerInfos.length} firmantes; se espera 1`);
  const signer = signerInfos[0].value;
  const [, sid, digestAlgorithm] = signer;
  const signedAttrs = signer.find((n) => n.tagClass === asn1.Class.CONTEXT_SPECIFIC && n.type === 0);
  if (!signedAttrs) throw new Error('la firma no lleva atributos firmados');
  const signature = signer.find(
    (n) => n.tagClass === asn1.Class.UNIVERSAL && n.type === asn1.Type.OCTETSTRING,
  );
  // Lo que se firma es el DER de los atributos con la etiqueta SET (RFC 5652, §5.4).
  const signedBytes = derOf(asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, signedAttrs.value));
  return {
    certificates: (certificatesNode?.value ?? []).map((c) => new X509Certificate(derOf(c))),
    issuerAndSerial: sid.value.map(derOf),
    digestOid: oidOf(digestAlgorithm.value[0]),
    attributes: attributesOf(signedAttrs),
    signedBytes,
    signature: Buffer.from(signature.value, 'binary'),
  };
}

/** Comprueba una firma: lista de problemas (vacía si es válida) y lo que se averiguó por el camino. */
function checkOne(bytes, range, certificate) {
  const problems = [];
  const [first, start, end, tail] = range;
  const signedEnd = end + tail;
  const result = {
    byteRange: range,
    signedRevisionLength: signedEnd,
    appendedBytes: bytes.length - signedEnd,
    signer: null,
    signingTime: null,
    problems,
  };
  if (first !== 0) problems.push('el /ByteRange no empieza en el byte 0');
  if (!(start < end && signedEnd <= bytes.length)) {
    problems.push('el /ByteRange se sale del fichero');
    return result;
  }
  const hole = bytes.subarray(start, end).toString('latin1');
  if (!/^<[0-9A-Fa-f]*>$/.test(hole)) problems.push('el hueco del /ByteRange no es la cadena de /Contents');
  const revision = bytes.subarray(0, signedEnd).toString('latin1');
  if (!/[\r\n]%%EOF(\r\n|\n|\r)?$/.test(revision))
    problems.push('el /ByteRange no termina en el %%EOF de su revisión');
  else if (/\r$/.test(revision) && bytes[signedEnd] === 0x0a)
    problems.push('el /ByteRange corta el salto de línea del %%EOF de su revisión');

  let cms;
  try {
    cms = parseCms(Buffer.from(hole.slice(1, -1), 'hex'));
  } catch (error) {
    problems.push(`la firma CMS no se lee: ${error.message}`);
    return result;
  }
  if (cms.digestOid !== OID.sha256) problems.push(`resumen ${cms.digestOid}; se espera SHA-256`);
  const covered = Buffer.concat([bytes.subarray(0, start), bytes.subarray(end, signedEnd)]);
  const digest = createHash('sha256').update(covered).digest();
  const messageDigest = cms.attributes.get(OID.messageDigest);
  if (!messageDigest || !Buffer.from(messageDigest.value, 'binary').equals(digest))
    problems.push('el resumen de los bytes firmados no es el de la firma');
  const contentType = cms.attributes.get(OID.contentType);
  if (!contentType || oidOf(contentType) !== OID.data) problems.push('el atributo contentType no es «data»');
  const time = cms.attributes.get(OID.signingTime);
  if (time) result.signingTime = asn1.utcTimeToDate(time.value).toISOString();

  // El firmante: el certificado de la firma cuyo emisor y número de serie son los del SignerInfo.
  const signerCert = cms.certificates.find((c) => {
    const parsed = forge.pki.certificateFromAsn1(asn1.fromDer(c.raw.toString('binary')));
    const issuer = derOf(forge.pki.distinguishedNameToAsn1(parsed.issuer));
    const serial = Buffer.from(parsed.serialNumber, 'hex');
    return issuer.equals(cms.issuerAndSerial[0]) && cms.issuerAndSerial[1].subarray(2).equals(serial);
  });
  if (!signerCert) {
    problems.push('la firma no lleva el certificado del firmante');
    return result;
  }
  result.signer = signerCert.subject.replace(/\n/g, ', ');
  if (!verify('sha256', cms.signedBytes, signerCert.publicKey, cms.signature))
    problems.push('la firma RSA de los atributos no verifica con el certificado');
  if (certificate && !signerCert.raw.equals(new X509Certificate(certificate).raw))
    problems.push('el firmante no es el certificado esperado');
  return result;
}

/** Los %%EOF que no ocupan su propia línea, como cuando el anexo va pegado detrás («%%EOF1 0 obj»). */
function checkLines(text) {
  const problems = [];
  for (const { index } of text.matchAll(/%%EOF/g)) {
    const before = index === 0 || /[\r\n]/.test(text[index - 1]);
    const after = index + 5 === text.length || /[\r\n]/.test(text[index + 5]);
    if (!before || !after) problems.push(`el %%EOF del byte ${index} no ocupa su propia línea`);
  }
  return problems;
}

// --- Los anexos (D-02) ---

const ANNOTATIONS = ['Highlight', 'Underline', 'StrikeOut', 'Text', 'Popup'];
const name = (value) => (value instanceof PDFName ? value.decodeText() : undefined);
const dictOf = (object) => (object instanceof PDFStream ? object.dict : object);

/**
 * Números de los objetos que escribe la sección de referencias en `at`, con su sitio, y su /Prev. Tabla
 * clásica o flujo; el flujo, sin comprimir (los de la app). Cada entrada tiene que apuntar a su objeto.
 */
function readSection(text, at) {
  const offsets = new Map();
  let dict;
  let own = null;
  if (text.startsWith('xref', at)) {
    const end = text.indexOf('trailer', at);
    const tokens = text
      .slice(at + 4, end)
      .split(/\s+/)
      .filter(Boolean);
    for (let i = 0; i < tokens.length;) {
      const [first, count] = [Number(tokens[i]), Number(tokens[i + 1])];
      i += 2;
      for (let k = 0; k < count; k++, i += 3)
        if (tokens[i + 2] === 'n') offsets.set(first + k, Number(tokens[i]));
    }
    dict = text.slice(end, text.indexOf('startxref', end));
  } else {
    const m = /^(\d+) 0 obj\s*(<<[\s\S]*?>>)\s*stream\r?\n/.exec(text.slice(at, at + 4096));
    if (!m || !/\/Type\s*\/XRef\b/.test(m[2])) throw new Error(`en el byte ${at} no hay una tabla xref`);
    if (/\/Filter/.test(m[2])) throw new Error('el flujo xref va comprimido');
    own = Number(m[1]);
    dict = m[2];
    const ints = (key) =>
      new RegExp(`/${key}\\s*\\[([^\\]]*)\\]`).exec(dict)[1].trim().split(/\s+/).map(Number);
    const [w0, w1, w2] = ints('W');
    const index = ints('Index');
    let p = at + m[0].length;
    const number = (width) => {
      let value = 0;
      for (let k = 0; k < width; k++) value = value * 256 + text.charCodeAt(p++);
      return value;
    };
    for (let i = 0; i < index.length; i += 2)
      for (let k = 0; k < index[i + 1]; k++) {
        const [type, offset] = [number(w0), number(w1)];
        number(w2);
        if (type === 1) offsets.set(index[i] + k, offset);
      }
  }
  for (const [num, offset] of offsets)
    if (!text.startsWith(`${num} 0 obj`, offset) || /\d/.test(text[offset - 1] ?? ''))
      throw new Error(`la entrada del objeto ${num} no apunta a su objeto`);
  const prev = /\/Prev\s+(\d+)/.exec(dict);
  return { offsets, own, prev: prev ? Number(prev[1]) : null };
}

/** El valor de un objeto, en texto, para comparar dos versiones: los diccionarios, por clave. */
function canonical(value, except) {
  if (value instanceof PDFDict)
    return `<<${[...value.entries()]
      .filter(([key]) => name(key) !== except)
      .map(([key, inner]) => `${key} ${canonical(inner)}`)
      .sort()
      .join(' ')}>>`;
  if (value instanceof PDFArray)
    return `[${value
      .asArray()
      .map((v) => canonical(v))
      .join(' ')}]`;
  return String(value);
}

/**
 * Los objetos que añaden los anexos de `pdfBytes` detrás de sus primeros `baseLength` bytes, y los
 * problemas: cada uno tiene que ser una anotación de las que hace la app, algo de su apariencia, o la
 * página o la lista cuyo /Annots cambia (la página, sin ningún otro cambio). Ni el catálogo, ni el
 * /AcroForm, ni un campo, ni una fuente, ni el contenido de una página (D-02). Cada anexo se comprueba
 * con lo que había antes de él.
 */
export async function checkAnnexes(pdfBytes, baseLength) {
  const bytes = Buffer.from(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
  const text = bytes.toString('latin1');
  const sections = [];
  try {
    let at = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)?.[1] ?? NaN);
    if (!(at < bytes.length)) throw new Error('no hay startxref al final');
    while (at !== null && at >= baseLength) {
      const section = readSection(text, at);
      const eof = /%%EOF(\r\n|\n|\r)?/g;
      eof.lastIndex = text.indexOf('startxref', at);
      if (!eof.exec(text)) throw new Error('un anexo sin %%EOF');
      sections.unshift({ ...section, end: eof.lastIndex });
      at = section.prev;
    }
    if (at === null) throw new Error('el anexo no enlaza con la tabla anterior (/Prev)');
  } catch (error) {
    return { objects: [], problems: [`los anexos no se leen: ${error.message}`] };
  }
  const objects = [];
  const problems = [];
  let start = baseLength;
  for (const section of sections) {
    const annex = await checkAnnex(bytes.subarray(0, section.end), start, section);
    objects.push(...annex.objects);
    problems.push(...annex.problems);
    start = section.end;
  }
  if (/[^\s]/.test(text.slice(start))) problems.push('hay algo detrás de la última revisión');
  return { objects, problems };
}

/** Un anexo: lo que va de `baseLength` al final de `bytes`, con su tabla ya leída. */
async function checkAnnex(bytes, baseLength, { offsets: written, own }) {
  const text = bytes.toString('latin1');
  const problems = [];
  for (const [num, offset] of written)
    if (offset < baseLength) problems.push(`el anexo vuelve a apuntar al objeto ${num}, que es de antes`);
  // Lo que hay escrito y no está en su tabla también cuenta: nadie lo usa, pero está en el fichero.
  for (const m of text.slice(baseLength).matchAll(/(?:^|[\r\n])(\d+) 0 obj\b/g))
    if (!written.has(Number(m[1])) && Number(m[1]) !== own)
      problems.push(`el anexo lleva el objeto ${m[1]} fuera de su tabla`);

  const options = { updateMetadata: false, ignoreEncryption: true };
  const [before, after] = [
    await PDFDocument.load(bytes.subarray(0, baseLength), options),
    await PDFDocument.load(bytes, options),
  ].map((pdf) => (num) => pdf.context.lookup(PDFRef.of(num)));
  const numbers = [...written.keys()].sort((a, b) => a - b);

  const kinds = new Map();
  const isAnnotation = (dict) =>
    dict instanceof PDFDict &&
    !dict.has(PDFName.of('FT')) &&
    ANNOTATIONS.includes(name(dict.get(PDFName.of('Subtype'))));
  // Las apariencias: a lo que se llega desde la /AP de una anotación del anexo.
  const visit = (value) => {
    if (value instanceof PDFRef) {
      const num = value.objectNumber;
      if (!written.has(num) || kinds.has(num)) return;
      const object = after(num);
      const type = name(dictOf(object)?.get?.(PDFName.of('Type')));
      if (type === 'Font') return; // una fuente no se reescribe nunca
      kinds.set(num, 'apariencia');
      visit(dictOf(object));
    } else if (value instanceof PDFDict) for (const [, inner] of value.entries()) visit(inner);
    else if (value instanceof PDFArray) value.asArray().forEach(visit);
  };
  for (const num of numbers)
    if (isAnnotation(after(num))) kinds.set(num, name(after(num).get(PDFName.of('Subtype'))));
  for (const num of numbers) if (isAnnotation(after(num))) visit(after(num).get(PDFName.of('AP')));
  const annots = PDFName.of('Annots');
  for (const num of numbers) {
    const object = after(num);
    if (object instanceof PDFDict && name(object.get(PDFName.of('Type'))) === 'Page') {
      const old = before(num);
      if (!(old instanceof PDFDict)) continue;
      if (canonical(object, 'Annots') !== canonical(old, 'Annots'))
        problems.push(`la página (objeto ${num}) cambia en algo más que su /Annots`);
      if (canonical(object.get(annots)) === canonical(old.get(annots)))
        problems.push(`la página (objeto ${num}) está en el anexo sin que cambie su /Annots`);
      kinds.set(num, 'página');
      const list = object.get(annots);
      if (list instanceof PDFRef && written.has(list.objectNumber))
        kinds.set(list.objectNumber, 'lista /Annots');
    }
  }
  // Una lista /Annots con objeto propio, de una página que no cambia.
  for (const num of numbers) {
    if (kinds.has(num) || !(after(num) instanceof PDFArray)) continue;
    const owner = new RegExp(`/Annots\\s+${num}\\s+0\\s+R\\b`).test(text.slice(0, baseLength));
    if (owner) kinds.set(num, 'lista /Annots');
  }
  if (own !== null) kinds.set(own, 'tabla xref');

  const objects = numbers.map((num) => {
    const dict = dictOf(after(num));
    const type = dict instanceof PDFDict ? name(dict.get(PDFName.of('Type'))) : undefined;
    const kind = kinds.get(num);
    if (!kind)
      problems.push(`el anexo lleva el objeto ${num} (${type ?? 'sin /Type'}), que no está permitido`);
    return { number: num, kind: kind ?? null, type: type ?? null };
  });
  return { objects, problems };
}

/**
 * Verifica todas las firmas del PDF. `certificate` (PEM o DER), opcional: el firmante esperado.
 * Devuelve una entrada por firma, con `valid`, los objetos de sus anexos y, si no es válida, sus
 * `problems`.
 */
export async function verifySignatures(pdfBytes, { certificate } = {}) {
  const bytes = Buffer.from(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
  const text = bytes.toString('latin1');
  const results = [];
  for (const m of text.matchAll(BYTE_RANGE)) {
    const entry = checkOne(bytes, m.slice(1, 5).map(Number), certificate);
    entry.problems.push(...checkLines(text));
    const annexes = await checkAnnexes(bytes, entry.signedRevisionLength);
    entry.problems.push(...annexes.problems);
    results.push({ valid: entry.problems.length === 0, ...entry, annexObjects: annexes.objects });
  }
  return results;
}

/**
 * Añade al final del PDF una revisión incremental escrita a mano, con un diccionario /Info nuevo cuyo
 * /Title es `title`, sin tocar ningún byte anterior: un anexo bien formado con un objeto que la app no
 * escribe nunca. Solo para PDF con tabla xref clásica (los de pdf-lib con useObjectStreams: false).
 */
export function appendRevision(pdfBytes, title) {
  const bytes = Buffer.from(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
  const text = bytes.toString('latin1');
  const prev = text.match(/startxref\s+(\d+)\s*%%EOF\s*$/)?.[1];
  const trailer = [...text.matchAll(/trailer\s*<<([\s\S]*?)>>\s*startxref/g)].at(-1)?.[1];
  if (!prev || !trailer) throw new Error('appendRevision: sin tabla xref clásica');
  const size = Number(trailer.match(/\/Size\s+(\d+)/)[1]);
  const root = trailer.match(/\/Root\s+(\d+\s+\d+\s+R)/)[1];
  const id = trailer.match(/\/ID\s*\[[^\]]*\]/)?.[0] ?? '';
  const utf16 = Buffer.from(`\uFEFF${title}`, 'utf16le').swap16().toString('hex').toUpperCase();
  const gap = /[\r\n]$/.test(text) ? '' : '\n';
  const object = `${gap}${size} 0 obj\n<< /Title <${utf16}> >>\nendobj\n`;
  const objectAt = bytes.length + gap.length;
  const xrefAt = bytes.length + object.length;
  const tail =
    `xref\n${size} 1\n${String(objectAt).padStart(10, '0')} 00000 n\r\n` +
    `trailer\n<< /Size ${size + 1} /Root ${root} /Info ${size} 0 R ${id} /Prev ${prev} >>\n` +
    `startxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.concat([bytes, Buffer.from(object + tail, 'latin1')]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, cert] = process.argv.slice(2);
  if (!file) {
    console.error('uso: node tools/verify-signature.mjs fichero.pdf [certificado.pem]');
    process.exit(2);
  }
  const results = await verifySignatures(readFileSync(file), {
    certificate: cert ? readFileSync(cert) : undefined,
  });
  console.log(JSON.stringify({ file, signatures: results }, null, 2));
  process.exit(results.length > 0 && results.every((r) => r.valid) ? 0 : 1);
}
