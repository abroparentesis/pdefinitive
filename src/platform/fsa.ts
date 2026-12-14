/**
 * Guardar en el sitio con File System Access (Chromium; spec 002, F-11; tasks.md, «Guardar»): el
 * permiso de escritura, la marca del fichero y la escritura con `createWritable`, que escribe aparte y
 * sustituye el fichero al cerrar; si algo falla, `abort()` y el fichero queda como estaba. Sin DOM:
 * los tests le pasan handles falsos.
 */
import { WriteError, type WriteErrorCode } from './platform';

/** Lo que se usa de un `FileSystemFileHandle`. Los métodos de permiso no existen en todos los
 *  navegadores (en el OPFS de Firefox, por ejemplo). */
export interface SaveHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<SaveWritable>;
  queryPermission?(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
}

export interface SaveWritable {
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/** Tamaño y fecha de modificación (ms) con que se abrió o se guardó el fichero por última vez. */
export interface Mark {
  size: number;
  modified: number;
}

/** Gancho de pruebas (D-03; tasks.md, «Gancho de pruebas»): el siguiente `createWritable`
 *  (`permission`) o `write` (`quota`) falla así, una vez. */
export const fsaTesting: { failNextWrite: 'permission' | 'quota' | null } = { failNextWrite: null };

const ERROR_CODES: Record<string, WriteErrorCode> = {
  NotAllowedError: 'permission_denied',
  SecurityError: 'permission_denied',
  QuotaExceededError: 'disk_full',
  NoModificationAllowedError: 'locked',
  NotFoundError: 'changed',
};

function writeErrorOf(error: unknown): WriteError {
  if (error instanceof WriteError) return error;
  const name = (error as { name?: unknown } | null)?.name;
  const code = (typeof name === 'string' && ERROR_CODES[name]) || 'other';
  return new WriteError(code, error instanceof Error ? error.message : String(error));
}

/** Permiso de escritura: se pide si el navegador tiene que preguntar (Ctrl+S y el menú son una
 *  acción del usuario). */
export async function ensureWritable(handle: SaveHandle): Promise<void> {
  if (!handle.queryPermission) return;
  let state = await handle.queryPermission({ mode: 'readwrite' });
  if (state === 'prompt' && handle.requestPermission)
    state = await handle.requestPermission({ mode: 'readwrite' });
  if (state !== 'granted')
    throw new WriteError('permission_denied', 'Sin permiso para escribir en el fichero.');
}

/** ¿Sigue el fichero como se abrió o se guardó? Si no, `changed` (CA13). */
export async function checkMark(handle: SaveHandle, mark: Mark): Promise<void> {
  const current = await handle.getFile().catch(() => null);
  if (!current || current.size !== mark.size || current.lastModified !== mark.modified)
    throw new WriteError('changed', 'El fichero cambió fuera de la app desde que se abrió o se guardó.');
}

/**
 * Escribe los bytes en el fichero del handle y devuelve el fichero tal como queda (su marca nueva).
 * Con `mark` (Guardar), antes comprueba el permiso y que el fichero no cambió fuera. Si la escritura
 * falla, `abort()`: el navegador descarta lo escrito aparte y el fichero queda como estaba.
 */
export async function writeHandle(handle: SaveHandle, data: Uint8Array, mark: Mark | null): Promise<File> {
  await ensureWritable(handle);
  if (mark) await checkMark(handle, mark);
  let writable: SaveWritable | null = null;
  try {
    const fail = fsaTesting.failNextWrite;
    fsaTesting.failNextWrite = null;
    if (fail === 'permission') throw new DOMException('Permiso denegado (simulado).', 'NotAllowedError');
    writable = await handle.createWritable();
    if (fail === 'quota') {
      await writable.write(data.slice(0, data.length >> 1));
      throw new DOMException('Cuota agotada (simulada).', 'QuotaExceededError');
    }
    await writable.write(data.slice());
    await writable.close();
    writable = null;
  } catch (error) {
    await writable?.abort().catch(() => {});
    throw writeErrorOf(error);
  }
  return handle.getFile();
}
