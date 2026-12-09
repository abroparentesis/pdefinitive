/**
 * Normalización del texto para buscar sin mayúsculas ni acentos (spec 001, F-04; tasks.md, «Búsqueda
 * sin acentos»). Funciones puras sobre el texto de PDFium: un carácter de la cadena es un carácter de
 * PDFium (`FPDFText_GetText` da una unidad UTF-16 por carácter).
 */

/** Guion de fin de línea: PDFium une «bús-⏎queda» con este carácter (marcado como guion) en lugar del
 *  guion y el salto de línea. */
const JOINED_HYPHENS = new Set(['\ufffe', '\u0002']);
const COMBINING_TILDE = '\u0303';
const MARKS = /\p{M}/gu;
const SPACE = /\s/;
/** Caché de lo que da cada carácter no ASCII: la normalización es lo que más cuesta. */
const folded = new Map<string, string>();

function foldChar(c: string): string {
  const code = c.charCodeAt(0);
  if (code < 0x80) return code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : c;
  let f = folded.get(c);
  if (f === undefined) {
    // La ñ y la Ñ son letras propias (spec, F-04): no se descomponen.
    f =
      c === 'ñ' || c === 'Ñ' ? 'ñ' : c.normalize('NFKD').replace(MARKS, '').toLowerCase().replace(MARKS, '');
    folded.set(c, f);
  }
  return f;
}

/**
 * Texto normalizado de una página: sin tildes ni diéresis, en minúsculas y con la ñ propia; cada
 * tramo de espacios y saltos de línea (también los que genera PDFium) es un solo espacio, y el guion
 * de fin de línea desaparece. Con `withMap`, `map[i]` es el carácter de PDFium de la posición `i`.
 */
export function foldPage(raw: string, withMap: boolean): { text: string; map: Int32Array | null } {
  let text = '';
  const map: number[] | null = withMap ? [] : null;
  const push = (piece: string, index: number) => {
    text += piece;
    if (map) for (let k = 0; k < piece.length; k++) map.push(index);
  };
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (JOINED_HYPHENS.has(c)) continue;
    if (SPACE.test(c)) {
      if (text.length > 0 && !text.endsWith(' ')) push(' ', i);
    } else if ((c === 'n' || c === 'N') && raw[i + 1] === COMBINING_TILDE) {
      push('ñ', i);
      i++;
    } else push(foldChar(c), i);
  }
  return { text, map: map && Int32Array.from(map) };
}

/** La consulta, normalizada igual que el texto y sin espacios a los lados. */
export function foldQuery(query: string): string {
  return foldPage(query, false).text.trim();
}

/** Posiciones de `query` en `text`, sin solapes. */
export function findAll(text: string, query: string): number[] {
  const found: number[] = [];
  if (query.length === 0) return found;
  for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) found.push(at);
  return found;
}
