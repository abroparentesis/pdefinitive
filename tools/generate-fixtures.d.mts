// Tipos de generate-fixtures.mjs para los tests en TypeScript (vitest y Playwright).
/** Contraseña de usuario de fixtures/contrasena.pdf. */
export const FIXTURE_PASSWORD: string;
/** Primer elemento del /ID de cada fixture que lo lleva, en hexadecimal (minúsculas). */
export const FIXED_IDS: Readonly<Record<string, string>>;
/** Altura (puntos desde abajo) del destino /XYZ del marcador «2.1» de indice.pdf, en la página 7. */
export const INDEX_XYZ_TOP: number;
/** Rectángulo [izquierda, abajo, derecha, arriba] del enlace `k` de la página 1 de enlaces.pdf. */
export function linkRect(k: number): [number, number, number, number];
/** Líneas de cada página de texto.pdf: [altura en puntos desde abajo, texto]. */
export const TEXT_LINES: readonly (readonly (readonly [number, string])[])[];
/** La línea de texto.pdf que se selecciona y se copia (CA9). */
export const KNOWN_LINE: string;
/** Apariciones de cada consulta en texto.pdf (CA8). */
export const TEXT_COUNTS: Readonly<{ busqueda: number; año: number; ano: number; pinguino: number }>;
/** Texto y anotaciones «de otro lector» de anotado.pdf (spec 002, CA6). */
export const ANNOTATED: Readonly<{
  author: string;
  lines: readonly (readonly (readonly [number, string])[])[];
  names: Readonly<{ highlight: string; underline: string }>;
  colors: Readonly<Record<'highlight' | 'underline' | 'strikeOut' | 'note', [number, number, number]>>;
  note: string;
  freeText: string;
  noteRect: readonly [number, number, number, number];
  popupRect: readonly [number, number, number, number];
  freeTextRect: readonly [number, number, number, number];
}>;
/** Texto, firmante y fecha de firmado.pdf (spec 002, CA11). */
export const SIGNED: Readonly<{
  lines: readonly (readonly [number, string])[];
  subject: string;
  date: Date;
}>;
/** Bytes de cada fixture, por nombre, sin escribir nada en disco. */
export function buildFixtures(): Promise<Record<string, Uint8Array>>;
