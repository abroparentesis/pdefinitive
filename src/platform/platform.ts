/**
 * Lo propio de cada plataforma (ADR-001, ADR-004; constitución §6). La interfaz no sabe en cuál
 * corre: habla solo con esto. Las rutas viajan como referencias opacas; nunca se componen fuera
 * del adaptador.
 */
import type { FileFacts, RecentFile, RecentPatch, Settings } from './appdata';

export type { FileFacts, Position, RecentFile, RecentPatch, Settings, Zoom } from './appdata';

/** Un fichero leído, con sus bytes. Las claves y datos de `FileFacts` vienen del adaptador. */
export interface OpenedFile extends FileFacts {
  data: Uint8Array<ArrayBuffer>;
  /** Solo la interpreta su adaptador: la ruta (escritorio) o el `File` (web). Para releer y guardar. */
  ref: unknown;
}

/** Lo que llega sin pasar por el diálogo: soltar sobre la ventana y, en el escritorio, la instancia
 *  única (spec, F-01). */
export interface OpenRequestEvents {
  /** Un fichero arrastrado entra en la ventana (`true`) o sale, o se suelta (`false`). */
  hover(active: boolean): void;
  /** Un fichero que llega, ya leído y registrado en recientes. */
  file(file: OpenedFile): void;
  /** Lo que no se pudo leer: el texto lo pone la interfaz. */
  error(error: ReadError, name: string): void;
}

/** Lo que hace falta para guardar en un fichero ya abierto: sus datos y su referencia, sin bytes.
 *  `size` y `modified` son su marca: Guardar comprueba que siguen igual (spec 002, CA12 y CA13). */
export type SaveTarget = FileFacts & { ref: unknown };

/** Produce los bytes que se guardan (D-02: el motor, desde un documento aparte). La plataforma lo
 *  llama en su momento: Guardar, tras el permiso y la marca; Guardar como, antes del diálogo. */
export type ProduceBytes = () => Promise<Uint8Array<ArrayBuffer>>;

export interface SaveResult {
  /** Lo que se escribió (para `markSaved`). */
  data: Uint8Array<ArrayBuffer>;
  /** El fichero de la pestaña tras guardar: el mismo con su marca nueva o, con Guardar como, el
   *  nuevo. Si se descargó una copia, el mismo, que no cambia; su referencia lleva la copia, para
   *  releerla si cae el motor (CA17). */
  file: SaveTarget;
  /** Nombre de la copia descargada (web sin File System Access); `null` si se escribió el fichero. */
  downloaded: string | null;
}

/**
 * Cerrar la ventana con la app (escritorio). Si hay cambios sin guardar (`pending`), `confirm` pregunta
 * por cada pestaña y da `false` si se cancela: la ventana sigue abierta (spec 002, F-11). Si no,
 * `flush` guarda lo pendiente (F-07) y se cierra.
 */
export interface CloseHandlers {
  pending: () => boolean;
  confirm: () => Promise<boolean>;
  flush: () => Promise<void>;
}

/** Gancho de pruebas de guardar en la web (D-03; spec 002, tasks.md, «Gancho de pruebas»): solo con
 *  `?harness` y solo en Chromium, que tiene File System Access y OPFS. */
export interface PlatformTesting {
  /** Pone estos bytes en un fichero del OPFS con ese nombre y lo da con su handle: la pestaña lo
   *  toma como su fichero (`useOpfs`). */
  opfsFile(name: string, data: Uint8Array): Promise<SaveTarget>;
  /** El siguiente Guardar como escribe en un fichero del OPFS con ese nombre, sin selector. */
  saveAsTarget(name: string): Promise<void>;
  /** Los bytes de un fichero del OPFS; `null` si no existe. */
  opfsBytes(name: string): Promise<Uint8Array | null>;
  /** Cambia un fichero del OPFS como lo haría otra app (CA13). */
  writeOpfs(name: string, data: Uint8Array): Promise<void>;
  /** El siguiente `createWritable` (`permission`) o `write` (`quota`) falla así (CA13). */
  failNextWrite(kind: 'permission' | 'quota'): void;
}

export interface SavedSignature {
  version: 1;
  png: Uint8Array;
}

export interface Platform {
  readonly kind: 'web' | 'desktop';
  /** Diálogo de abrir. `null` si se cancela. Lo elegido pasa a recientes. */
  open(): Promise<OpenedFile | null>;
  /** El PDF con que se lanzó la app («Abrir con»), si lo hay. */
  startupFile(): Promise<OpenedFile | null>;
  /** Escucha lo soltado y la instancia única. Devuelve la función que deja de escuchar. */
  onOpenRequest(events: OpenRequestEvents): () => void;
  /** Vuelve a leer un fichero ya abierto (otra contraseña, P5; caída del motor, F-06), con su tamaño y
   *  su fecha de ahora (spec 002, CA17). */
  reopen(file: SaveTarget): Promise<OpenedFile>;
  /** Abre un reciente: en el escritorio, sin diálogo; en la web, por el diálogo (el navegador no deja
   *  reabrir un fichero sin que el usuario lo elija). `null` si se cancela. */
  openRecent(entry: RecentFile): Promise<OpenedFile | null>;
  recentFiles(): Promise<RecentFile[]>;
  /** Identidad, páginas y posición de un reciente que ya existe. Nunca añade uno. */
  updateRecent(key: string, patch: RecentPatch): Promise<void>;
  /** ¿Sigue existiendo el fichero de un reciente? Distingue un fichero movido de una copia (F-07).
   *  En la web, que no puede comprobarlo, siempre `false`: se trata como movido. */
  recentExists(entry: RecentFile): Promise<boolean>;
  forgetRecent(key: string): Promise<void>;
  readSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
  /** Al cerrar la ventana (escritorio; en la web, la interfaz usa `beforeunload`). */
  onClose(handlers: CloseHandlers): void;
  /**
   * Guardar (spec 002, F-11): escribe en el fichero abierto, si sigue como se abrió o se guardó (si no,
   * `changed` sin escribir). En la web sin File System Access, descarga una copia.
   */
  save(file: SaveTarget, produce: ProduceBytes): Promise<SaveResult>;
  /** Guardar como: escribe en el destino que se elija, con el nombre de `file` como propuesta. `null`
   *  si se cancela. En la web sin File System Access, descarga una copia, como Guardar. */
  saveAs(file: SaveTarget, produce: ProduceBytes): Promise<SaveResult | null>;
  /** Solo en la web: descarga una copia con los cambios, sin que cuente como guardado. Es lo que se
   *  ofrece cuando escribir en el fichero falla (CA13). */
  downloadCopy?(file: SaveTarget, produce: ProduceBytes): Promise<void>;
  /** Solo con `?harness` en la web de Chromium (D-03). */
  testing?: PlatformTesting;
  /** Abre un enlace externo ya confirmado y comprobado (`externalUrl`): en el escritorio, en el
   *  navegador del sistema; en la web, en una pestaña nueva sin acceso a la app. La app no hace la
   *  petición (RNF-04). */
  openExternal(url: string): Promise<void>;

  // Declarado; se implementa en su funcionalidad.
  signatures(): Promise<SavedSignature[]>; // F-13
  saveSignature(signature: SavedSignature): Promise<void>;
}

/** Por qué no se pudo leer un fichero. El texto lo pone la interfaz (i18n) a partir del código. */
export type ReadErrorCode = 'not_allowed' | 'not_found' | 'other';
const READ_ERROR_CODES: readonly string[] = ['not_allowed', 'not_found', 'other'];

export class ReadError extends Error {
  constructor(
    readonly code: ReadErrorCode,
    detail: string,
  ) {
    super(detail);
    this.name = 'ReadError';
  }

  /** Desde lo que rechace el adaptador: `{ code, detail }` del escritorio, o cualquier otra cosa. */
  static from(error: unknown): ReadError {
    if (error instanceof ReadError) return error;
    const { code, detail } = (error ?? {}) as { code?: unknown; detail?: unknown };
    if (typeof code === 'string' && READ_ERROR_CODES.includes(code)) {
      return new ReadError(code as ReadErrorCode, String(detail ?? ''));
    }
    return new ReadError('other', error instanceof Error ? error.message : String(error));
  }
}

/** Por qué no se pudo guardar. El texto lo pone la interfaz (i18n) a partir del código. */
// D-04: `not_a_pdf`, los bytes no abren en el motor (no llegan a escribirse); `integrity`, lo que quedó
// en el temporal no tiene el SHA-256 de lo que se mandó (Rust no sustituye el destino). Spec 002:
// `disk_full`, sin sitio o sin cuota; `changed`, el fichero cambió fuera de la app (no se escribe).
export type WriteErrorCode =
  | 'read_only'
  | 'locked'
  | 'permission_denied'
  | 'not_allowed'
  | 'not_a_pdf'
  | 'integrity'
  | 'disk_full'
  | 'changed'
  | 'other';
const WRITE_ERROR_CODES: readonly string[] = [
  'read_only',
  'locked',
  'permission_denied',
  'not_allowed',
  'not_a_pdf',
  'integrity',
  'disk_full',
  'changed',
  'other',
];

export class WriteError extends Error {
  constructor(
    readonly code: WriteErrorCode,
    detail: string,
  ) {
    super(detail);
    this.name = 'WriteError';
  }

  /** Desde lo que rechace el adaptador: `{ code, detail }` del escritorio, o cualquier otra cosa. */
  static from(error: unknown): WriteError {
    if (error instanceof WriteError) return error;
    const { code, detail } = (error ?? {}) as { code?: unknown; detail?: unknown };
    if (typeof code === 'string' && WRITE_ERROR_CODES.includes(code)) {
      return new WriteError(code as WriteErrorCode, String(detail ?? ''));
    }
    return new WriteError('other', error instanceof Error ? error.message : String(error));
  }
}

export class NotImplemented extends Error {
  constructor(feature: string) {
    super(`No implementado todavía (${feature}).`);
    this.name = 'NotImplemented';
  }
}

/** Lo que aún no existe en ninguna plataforma: igual en las dos. */
export const notYetImplemented = {
  signatures: async () => [],
  saveSignature: async () => {
    throw new NotImplemented('F-13');
  },
} satisfies Partial<Platform>;

/** Comprueba con el motor que unos bytes abren como PDF (operación `verify`). */
export type VerifyPdf = (data: Uint8Array) => Promise<void>;

/**
 * Antes de guardar (D-04): el motor comprueba que los bytes abren y se calcula su SHA-256, que Rust
 * compara con lo que queda en disco antes de sustituir el destino. Unos bytes que no abren dan
 * `not_a_pdf` sin escribir nada.
 */
export async function checkedSave(data: Uint8Array, verify: VerifyPdf): Promise<string> {
  try {
    await verify(data);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    const detail = error instanceof Error ? error.message : String(error);
    throw new WriteError(code === 'not_a_pdf' ? 'not_a_pdf' : 'other', detail);
  }
  const digest = await crypto.subtle.digest('SHA-256', data.slice());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
