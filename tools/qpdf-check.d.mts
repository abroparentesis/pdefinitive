// Tipos de qpdf-check.mjs para los tests en TypeScript (vitest y Playwright).
/** La orden de qpdf: la variable QPDF o `qpdf`. */
export const QPDF: string;
/** Si qpdf está instalado. */
export function hasQpdf(): boolean;
export function containsPlain(bytes: Uint8Array, text: string): boolean;
/** El diccionario de cifrado que vale en unos bytes (último trailer); `null` si no está cifrado. */
export function encryptionOf(
  bytes: Uint8Array,
): { object: string; dict: string; P: number; V: number; R: number } | null;
/** `qpdf --check`: 0 sin errores ni avisos, 2 con errores, 3 con avisos. */
export function qpdfCheck(file: string, password?: string): { status: number | null; output: string };
/** El cifrado según qpdf (`--show-encryption`), sin la contraseña. */
export function qpdfEncryption(file: string, password?: string): string;
/** Las notas de las anotaciones, descifradas por qpdf: [subtipo, texto]. */
export function qpdfNotes(file: string, password?: string): [string, string][];
/** Los ficheros que cada navegador tiene que haber guardado para la comprobación de la CI. */
export function required(browser: string): string[];
/** Comprueba un fichero guardado con su `.json` al lado; devuelve los problemas. */
export function checkSaved(file: string): string[];
