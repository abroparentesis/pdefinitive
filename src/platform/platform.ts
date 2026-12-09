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
  /** Vuelve a leer un fichero ya abierto (otra contraseña, P5). */
  reopen(file: OpenedFile): Promise<OpenedFile>;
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
  /** Al cerrar la app: `flush` guarda lo pendiente antes de que se cierre (escritorio). */
  onClose(flush: () => Promise<void>): void;
  /** `false` si se cancela. */
  saveAs(data: Uint8Array, suggestedName: string): Promise<boolean>;
  /** Abre un enlace externo ya confirmado y comprobado (`externalUrl`): en el escritorio, en el
   *  navegador del sistema; en la web, en una pestaña nueva sin acceso a la app. La app no hace la
   *  petición (RNF-04). */
  openExternal(url: string): Promise<void>;

  // Declarado; se implementa en su funcionalidad.
  save(file: OpenedFile, data: Uint8Array): Promise<void>; // F-11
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
// en el temporal no tiene el SHA-256 de lo que se mandó (Rust no sustituye el destino).
export type WriteErrorCode =
  'read_only' | 'locked' | 'permission_denied' | 'not_allowed' | 'not_a_pdf' | 'integrity' | 'other';
const WRITE_ERROR_CODES: readonly string[] = [
  'read_only',
  'locked',
  'permission_denied',
  'not_allowed',
  'not_a_pdf',
  'integrity',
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
  save: async () => {
    throw new NotImplemented('F-11');
  },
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
