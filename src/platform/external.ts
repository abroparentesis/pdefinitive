/**
 * Política de enlaces externos (spec, F-03), la misma en la web y en el escritorio: solo `http`,
 * `https` y `mailto`. Cualquier otro esquema (`file:`, `ms-msdt:`, `javascript:`, esquemas
 * propios…) no se abre nunca. En el escritorio, la orden `open_external` de Rust lo vuelve a
 * comprobar con las mismas reglas (src-tauri/src/lib.rs).
 */

const ALLOWED = new Set(['http:', 'https:', 'mailto:']);

/** Espacios, controles, separadores de línea y el carácter de sustitución. El analizador de URL quita
 *  tabuladores y saltos de línea de dentro («java⇥script:»), así que se rechazan antes de analizar. */
function hasUnsafeCharacter(text: string): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c <= 0x20 || (c >= 0x7f && c <= 0xa0) || c === 0x2028 || c === 0x2029 || c === 0xfffd) return true;
  }
  return false;
}

/** La dirección que se muestra y se abre, normalizada, o `null` si no se puede abrir. */
export function externalUrl(uri: string): string | null {
  const text = uri.trim();
  if (!text || hasUnsafeCharacter(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!ALLOWED.has(url.protocol)) return null;
  if (url.protocol === 'mailto:') return url.pathname ? url.href : null;
  return url.hostname ? url.href : null;
}
