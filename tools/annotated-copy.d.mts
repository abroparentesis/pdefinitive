// Tipos de annotated-copy.mjs para los tests en TypeScript (vitest y Playwright).
/** Texto de la nota del resaltado de la página `index` (desde 0). */
export function noteOf(index: number): string;
/** Bytes de la copia con un resaltado con nota en cada página. No escribe nada. */
export function annotatedCopy(bytes: Uint8Array): Promise<Uint8Array>;
