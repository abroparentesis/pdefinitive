/**
 * Datos propios de la app (ADR-004): ajustes y recientes con su posición, en JSON versionado
 * (`"version": 1`). Funciones puras: la web las usa sobre IndexedDB; el escritorio guarda lo mismo
 * desde Rust (`src-tauri/src/state.rs`), que aplica las mismas reglas de registrar, actualizar y
 * olvidar, y la interfaz valida igual lo que le llega.
 */

export const DATA_VERSION = 1;
export const MAX_RECENTS = 10;

export type ThemeSetting = 'system' | 'light' | 'dark';

/** Colores de las marcas (spec 002, P2), en el orden de las teclas 1 a 5. Sus valores, en tokens.ts. */
export const MARK_COLOR_NAMES = ['yellow', 'green', 'blue', 'pink', 'red'] as const;
export type MarkColor = (typeof MARK_COLOR_NAMES)[number];

export interface Settings {
  version: 1;
  theme: ThemeSetting;
  invertPages: boolean;
  /** Color de la siguiente marca (spec 002, F-09). Campo nuevo de la v1, con valor por defecto. */
  markColor: MarkColor;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  version: 1,
  theme: 'system',
  invertPages: false,
  markColor: 'yellow',
});

/** Zum guardado con la posición (F-02). `capped`: el ajuste al ancho con que se abre, que no pasa del
 *  150 %; elegido en la lista, el ajuste al ancho llena el ancho hasta el 400 %. */
export type Zoom = { mode: 'width'; capped?: true } | { mode: 'page' } | { mode: 'percent'; percent: number };

export interface Position {
  /** Página (desde 0) que ocupa el borde superior de la vista. */
  page: number;
  /** Parte de esa página que queda por encima del borde superior de la vista, en fracción de su alto. */
  offset: number;
  zoom: Zoom;
}

/** Lo que se sabe de un fichero sin abrirlo. */
export interface FileFacts {
  /** El mismo fichero (F-01) y la entrada de recientes: la ruta en el escritorio; nombre, tamaño y
   *  fecha en la web. */
  key: string;
  name: string;
  /** Carpeta que se muestra en recientes; `null` en la web. */
  folder: string | null;
  size: number;
  /** Fecha de modificación, en ms. */
  modified: number;
}

export interface RecentFile extends FileFacts {
  openedAt: number;
  /** Identidad del documento (`documentIdentity`); `null` hasta que la interfaz lo abre. */
  identity: string | null;
  pageCount: number | null;
  position: Position | null;
}

export type RecentPatch = Pick<RecentFile, 'identity' | 'pageCount' | 'position'>;

/** Identidad del documento (ADR-004): el primer elemento de su /ID, que no cambia al guardar. Sin
 *  /ID, la ruta (en la web, el nombre), el tamaño y la fecha. */
export function documentIdentity(fileId: string | null, file: FileFacts): string {
  if (fileId) return `id:${fileId}`;
  const where = file.folder !== null ? file.key : file.name;
  return `file:${where}|${file.size}|${file.modified}`;
}

/** El fichero pasa a ser el primero de recientes, sin duplicados y con los 10 últimos. Conserva la
 *  identidad y la posición si ya estaba. */
export function registerRecent(list: readonly RecentFile[], file: FileFacts, now: number): RecentFile[] {
  const previous = list.find((e) => e.key === file.key);
  const entry: RecentFile = {
    identity: null,
    pageCount: null,
    position: null,
    ...previous,
    key: file.key,
    name: file.name,
    folder: file.folder,
    size: file.size,
    modified: file.modified,
    openedAt: now,
  };
  return [entry, ...list.filter((e) => e.key !== file.key)].slice(0, MAX_RECENTS);
}

/** Un fichero guardado cuya clave cambia (en la web, la clave lleva el tamaño y la fecha): su entrada
 *  pasa a la clave nueva, la primera, con su identidad, sus páginas y su posición. */
export function replaceRecent(
  list: readonly RecentFile[],
  oldKey: string,
  file: FileFacts,
  now: number,
): RecentFile[] {
  const previous = list.find((e) => e.key === oldKey);
  const rest = list.filter((e) => e.key !== oldKey && e.key !== file.key);
  return registerRecent(previous ? [{ ...previous, key: file.key }, ...rest] : rest, file, now);
}

/** Actualiza identidad, páginas y posición de una entrada que ya existe. Nunca añade una. */
export function updateRecent(list: readonly RecentFile[], key: string, patch: RecentPatch): RecentFile[] {
  return list.map((e) => (e.key === key ? { ...e, ...patch } : e));
}

export function forgetRecent(list: readonly RecentFile[], key: string): RecentFile[] {
  return list.filter((e) => e.key !== key);
}

/** Las entradas de otras claves con la misma identidad: hay que mirar si su fichero sigue existiendo. */
export function sameDocumentElsewhere(
  list: readonly RecentFile[],
  key: string,
  identity: string,
): RecentFile[] {
  return list.filter((e) => e.key !== key && e.identity === identity);
}

/** Dónde se reabre un documento recién abierto con la clave `key` y la identidad `identity` (F-07).
 *  `stillThere` son las claves de otras entradas con esa identidad cuyo fichero sigue existiendo.
 *  - En la posición de su propia entrada, si es el mismo documento.
 *  - Si no, en la de otra entrada de esa identidad cuyo fichero ya no existe: se movió o se renombró.
 *    Esa entrada sobra (el documento sigue en recientes con su clave nueva).
 *  - Las entradas cuyo fichero sigue existiendo son copias: se quedan, cada una con su posición. */
export function restoreFor(
  list: readonly RecentFile[],
  key: string,
  identity: string,
  stillThere: ReadonlySet<string>,
): { position: Position | null; forget: string[] } {
  const own = list.find((e) => e.key === key && e.identity === identity);
  const moved = sameDocumentElsewhere(list, key, identity).filter((e) => !stillThere.has(e.key));
  const position = own?.position ?? moved.find((e) => e.position)?.position ?? null;
  return { position, forget: moved.map((e) => e.key) };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseZoom(v: unknown): Zoom | null {
  if (!isObject(v)) return null;
  if (v.mode === 'width') return v.capped === true ? { mode: 'width', capped: true } : { mode: 'width' };
  if (v.mode === 'page') return { mode: 'page' };
  if (v.mode === 'percent' && isFiniteNumber(v.percent) && v.percent > 0) {
    return { mode: 'percent', percent: v.percent };
  }
  return null;
}

function parsePosition(v: unknown): Position | null {
  if (!isObject(v) || !isCount(v.page) || !isFiniteNumber(v.offset)) return null;
  const zoom = parseZoom(v.zoom);
  return zoom ? { page: v.page, offset: v.offset, zoom } : null;
}

function parseEntry(v: unknown): RecentFile | null {
  if (!isObject(v)) return null;
  const { key, name, folder, size, modified, openedAt, identity, pageCount } = v;
  if (typeof key !== 'string' || !key || typeof name !== 'string') return null;
  if (!(folder === null || typeof folder === 'string')) return null;
  if (!isCount(size) || !isFiniteNumber(modified) || !isFiniteNumber(openedAt)) return null;
  return {
    key,
    name,
    folder,
    size,
    modified,
    openedAt,
    identity: typeof identity === 'string' ? identity : null,
    pageCount: isCount(pageCount) && pageCount > 0 ? pageCount : null,
    position: parsePosition(v.position),
  };
}

/** Recientes desde lo guardado. Ilegible o de otra versión: lista vacía (spec, F-07). */
export function parseRecents(data: unknown): RecentFile[] {
  if (!isObject(data) || data.version !== DATA_VERSION || !Array.isArray(data.entries)) return [];
  return data.entries
    .map(parseEntry)
    .filter((e): e is RecentFile => e !== null)
    .slice(0, MAX_RECENTS);
}

/** Ajustes desde lo guardado. Ilegibles o de otra versión: los de por defecto; un campo mal, el suyo. */
export function parseSettings(data: unknown): Settings {
  if (!isObject(data) || data.version !== DATA_VERSION) return { ...DEFAULT_SETTINGS };
  return {
    version: 1,
    theme: data.theme === 'light' || data.theme === 'dark' || data.theme === 'system' ? data.theme : 'system',
    invertPages: typeof data.invertPages === 'boolean' ? data.invertPages : false,
    markColor: MARK_COLOR_NAMES.find((c) => c === data.markColor) ?? 'yellow',
  };
}
