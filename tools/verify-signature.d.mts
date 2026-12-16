// Tipos de verify-signature.mjs para los tests en TypeScript (vitest y Playwright).
export interface SignatureCheck {
  valid: boolean;
  /** [0, inicio del hueco de /Contents, fin del hueco, bytes firmados tras el hueco]. */
  byteRange: [number, number, number, number];
  /** Bytes de la revisión firmada, desde el principio del fichero. */
  signedRevisionLength: number;
  /** Bytes añadidos después de la revisión firmada (revisiones posteriores). */
  appendedBytes: number;
  signer: string | null;
  signingTime: string | null;
  /** Por qué no es válida; vacía si lo es. */
  problems: string[];
  /** Los objetos de los anexos posteriores a la firma. */
  annexObjects: AnnexObject[];
}
/** Un objeto de un anexo: qué es para D-02 (`null`, no permitido) y su /Type. */
export interface AnnexObject {
  number: number;
  kind: string | null;
  type: string | null;
}
/** Verifica cada firma adbe.pkcs7.detached del PDF; `certificate` (PEM o DER): el firmante esperado. */
export function verifySignatures(
  pdfBytes: Uint8Array,
  options?: { certificate?: Uint8Array | string },
): Promise<SignatureCheck[]>;
/** Los objetos que hay detrás de los primeros `baseLength` bytes; los no permitidos son un problema. */
export function checkAnnexes(
  pdfBytes: Uint8Array,
  baseLength: number,
): Promise<{ objects: AnnexObject[]; problems: string[] }>;
/** Añade una revisión incremental escrita a mano con un /Info nuevo (solo xref clásica). */
export function appendRevision(pdfBytes: Uint8Array, title: string): Buffer;
