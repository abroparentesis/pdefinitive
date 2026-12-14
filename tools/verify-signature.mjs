// Verificador de firmas adbe.pkcs7.detached de un PDF (spec 002, CA11; tasks.md, T-16). Solo desarrollo.
//   node tools/verify-signature.mjs fichero.pdf [certificado.pem]
// Por cada /ByteRange del fichero:
// - cubre el fichero desde el byte 0 hasta un %%EOF, menos el hueco de /Contents: la revisión firmada es
//   un prefijo intacto del fichero, y lo que venga detrás son revisiones posteriores (anexos);
// - el resumen SHA-256 de esos bytes es el que lleva la firma (atributo messageDigest);
// - la firma RSA de los atributos firmados verifica con la clave del certificado que va en la firma
//   (con node:crypto, no con forge, que solo lee el ASN.1), y ese certificado es el del firmante;
// - si se da un certificado, es ese.
// Sale con 0 si hay firmas y todas son válidas.
import { X509Certificate, createHash, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';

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
  if (!/%%EOF\s*$/.test(revision)) problems.push('la revisión firmada no termina en %%EOF');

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

/**
 * Verifica todas las firmas del PDF. `certificate` (PEM o DER), opcional: el firmante esperado.
 * Devuelve una entrada por firma, con `valid` y, si no lo es, sus `problems`.
 */
export function verifySignatures(pdfBytes, { certificate } = {}) {
  const bytes = Buffer.from(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
  const text = bytes.toString('latin1');
  return [...text.matchAll(BYTE_RANGE)].map((m) => {
    const entry = checkOne(bytes, m.slice(1, 5).map(Number), certificate);
    return { valid: entry.problems.length === 0, ...entry };
  });
}

/**
 * Añade al final del PDF una revisión incremental escrita a mano, con un diccionario /Info nuevo cuyo
 * /Title es `title`: lo que añadiría cualquier lector al guardar, sin tocar ningún byte anterior.
 * Solo para PDF con tabla xref clásica (los de pdf-lib con useObjectStreams: false).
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
  const object = `\n${size} 0 obj\n<< /Title <${utf16}> >>\nendobj\n`;
  const objectAt = bytes.length + 1;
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
  const results = verifySignatures(readFileSync(file), {
    certificate: cert ? readFileSync(cert) : undefined,
  });
  console.log(JSON.stringify({ file, signatures: results }, null, 2));
  process.exit(results.length > 0 && results.every((r) => r.valid) ? 0 : 1);
}
