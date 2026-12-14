/**
 * Plataforma web: el PDF se lee en el navegador y nunca sale de él (constitución §1).
 * - Abrir: con File System Access (Chromium), su selector, que da el handle del fichero para guardar en
 *   él; si no, <input type="file">. Soltar sobre la ventana (`DataTransfer`) da también el handle
 *   donde se puede. El handle va en la pestaña, solo en memoria (P3).
 * - Guardar (spec 002, F-11; ADR-003): con handle, en el sitio (`fsa.ts`); sin él (Firefox, Safari),
 *   se descarga una copia con el nombre del documento. Guardar como: `showSaveFilePicker` o descarga.
 * Ajustes y recientes van en IndexedDB (ADR-004).
 */
import {
  DATA_VERSION,
  forgetRecent,
  parseRecents,
  parseSettings,
  registerRecent,
  replaceRecent,
  updateRecent,
  type FileFacts,
  type RecentFile,
  type Settings,
} from './appdata';
import {
  ReadError,
  checkedSave,
  notYetImplemented,
  type OpenedFile,
  type Platform,
  type PlatformTesting,
  type SaveResult,
  type SaveTarget,
  type VerifyPdf,
} from './platform';
import { externalUrl } from './external';
import { checkMark, ensureWritable, fsaTesting, writeHandle, type SaveHandle } from './fsa';

/** Lo que la pestaña guarda de un fichero de la web: el `File` leído y, con File System Access, su
 *  handle, para releerlo y guardar en él. Solo en memoria (P3). */
interface WebRef {
  file: File;
  handle: FileSystemFileHandle | null;
}

const PICKER_TYPES = [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }];

/** Selectores de File System Access, que no todos los navegadores tienen. */
interface Pickers {
  showOpenFilePicker?(options: object): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?(options: object): Promise<FileSystemFileHandle>;
}
const pickers = () => window as unknown as Pickers;

/** Handle del OPFS en el que escribe el siguiente Guardar como (gancho de pruebas, D-03). */
let saveAsTarget: FileSystemFileHandle | null = null;

const isAbort = (error: unknown) => (error as { name?: unknown } | null)?.name === 'AbortError';

/** Clave y datos de un fichero de la web: su nombre, su tamaño y su fecha. */
function webFacts(file: File): FileFacts {
  return {
    key: `${file.name}|${file.size}|${file.lastModified}`,
    name: file.name,
    folder: null,
    size: file.size,
    modified: file.lastModified,
  };
}

/**
 * Descarga una copia con el nombre del documento: el original no cambia (spec 002, F-11). La pestaña
 * sigue en el mismo fichero, pero lo que se relee si cae el motor es la copia (CA17), que lleva lo
 * guardado.
 */
function downloadAsSaved(target: SaveTarget, data: Uint8Array<ArrayBuffer>): SaveResult {
  const ref: WebRef = { file: download(data, target.name), handle: null };
  return { data, file: { ...target, ref }, downloaded: target.name };
}

/** Descarga los bytes con ese nombre y da la copia como `File`. */
function download(data: Uint8Array<ArrayBuffer>, name: string): File {
  const copy = new File([data.slice()], name, { type: 'application/pdf' });
  const url = URL.createObjectURL(copy);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return copy;
}

/** El fichero de un handle tal como quedó tras escribir en él: su clave y su marca nuevas. */
function writtenFile(file: File, handle: FileSystemFileHandle): SaveTarget {
  const ref: WebRef = { file, handle };
  return { ...webFacts(file), ref };
}

/** Gancho de pruebas (D-03): ficheros del OPFS en lugar de los selectores, y fallos simulados. */
function opfsTesting(): PlatformTesting {
  const root = () => navigator.storage.getDirectory();
  const write = async (handle: FileSystemFileHandle, data: Uint8Array) => {
    const writable = await handle.createWritable();
    await writable.write(data.slice());
    await writable.close();
  };
  return {
    async opfsFile(name, data) {
      const handle = await (await root()).getFileHandle(name, { create: true });
      await write(handle, data);
      return writtenFile(await handle.getFile(), handle);
    },
    async saveAsTarget(name) {
      saveAsTarget = await (await root()).getFileHandle(name, { create: true });
    },
    async opfsBytes(name) {
      try {
        const handle = await (await root()).getFileHandle(name);
        return new Uint8Array(await (await handle.getFile()).arrayBuffer());
      } catch {
        return null;
      }
    },
    async writeOpfs(name, data) {
      await write(await (await root()).getFileHandle(name, { create: true }), data);
    },
    failNextWrite(kind) {
      fsaTesting.failNextWrite = kind;
    },
  };
}

/** Un <input type="file"> nuevo en cada elección, en el documento mientras dura. Firefox no abre otro
 *  diálogo desde un elemento cuyo diálogo anterior no avisó de que se cerró, y a veces no avisa
 *  nunca (con Playwright, en Linux): con un solo elemento, la app ya no podría abrir nada más en esa
 *  sesión. No se escucha `cancel`: Firefox lo emite también cuando el diálogo se intercepta
 *  (Playwright) y el `change` llega después. Una elección cancelada se queda pendiente hasta la
 *  siguiente, que la resuelve con `null`. */
let fileInput: HTMLInputElement | null = null;
let pendingPick: ((file: File | null) => void) | null = null;

function pickFile(): Promise<File | null> {
  pendingPick?.(null);
  fileInput?.remove();
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.pdf,application/pdf';
  input.hidden = true;
  document.body.append(input);
  fileInput = input;
  return new Promise((resolve) => {
    // Solo resuelve la elección de este elemento: un `change` tardío de uno anterior no cuenta.
    const settle = (file: File | null) => {
      if (pendingPick === settle) pendingPick = null;
      resolve(file);
    };
    pendingPick = settle;
    input.addEventListener('change', () => settle(input.files?.[0] ?? null), { once: true });
    input.click();
  });
}

// --- IndexedDB: una base `pdefinitive` con un almacén clave → JSON v1 ---

const DB_NAME = 'pdefinitive';
const STORE = 'data';
let database: Promise<IDBDatabase | null> | null = null;

/** La base, o `null` si el navegador no la da (modo privado de algunos): la app sigue sin recordar. */
function openDatabase(): Promise<IDBDatabase | null> {
  database ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return database;
}

async function readValue(key: string): Promise<unknown> {
  const db = await openDatabase();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function writeValue(key: string, value: unknown): Promise<void> {
  const db = await openDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Recientes en memoria, cargados una vez; cada cambio se escribe detrás del anterior. */
let recents: Promise<RecentFile[]> | null = null;
let pendingWrite: Promise<void> = Promise.resolve();

const loadRecents = () => (recents ??= readValue('recent').then(parseRecents));

function changeRecents(change: (list: RecentFile[]) => RecentFile[]): Promise<void> {
  recents = loadRecents().then(change);
  pendingWrite = pendingWrite.then(async () =>
    writeValue('recent', { version: DATA_VERSION, entries: await recents! }),
  );
  return pendingWrite;
}

async function load(file: File, handle: FileSystemFileHandle | null = null): Promise<OpenedFile> {
  const facts = webFacts(file);
  const data = new Uint8Array(await file.arrayBuffer());
  await changeRecents((list) => registerRecent(list, facts, Date.now()));
  const ref: WebRef = { file, handle };
  return { ...facts, data, ref };
}

/** Abrir con el selector de File System Access, que da el handle; `null` si se cancela. */
async function pickWithHandle(show: NonNullable<Pickers['showOpenFilePicker']>): Promise<OpenedFile | null> {
  try {
    const [handle] = await show.call(window, { types: PICKER_TYPES, multiple: false });
    return handle ? load(await handle.getFile(), handle) : null;
  } catch (error) {
    if (isAbort(error)) return null;
    throw error;
  }
}

/** `harness` (`?harness`, D-03): con File System Access (Chromium), el gancho de guardar por el OPFS. */
export function createWebPlatform({
  verify,
  harness = false,
}: {
  verify: VerifyPdf;
  harness?: boolean;
}): Platform {
  const platform: Platform = {
    kind: 'web',
    ...notYetImplemented,
    async open() {
      const show = pickers().showOpenFilePicker;
      if (show) return pickWithHandle(show);
      const file = await pickFile();
      return file ? load(file) : null;
    },
    async startupFile() {
      return null;
    },
    onOpenRequest(events) {
      // Contador de entradas y salidas: `dragleave` llega también al pasar de un elemento a otro.
      let depth = 0;
      const withFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
      const enter = (e: DragEvent) => {
        if (!withFiles(e)) return;
        e.preventDefault();
        if (depth++ === 0) events.hover(true);
      };
      const over = (e: DragEvent) => {
        if (!withFiles(e)) return;
        e.preventDefault(); // sin esto, el navegador abre el fichero en lugar de la app
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      };
      const leave = (e: DragEvent) => {
        if (!withFiles(e) || --depth > 0) return;
        depth = 0;
        events.hover(false);
      };
      const drop = async (e: DragEvent) => {
        if (!withFiles(e)) return;
        e.preventDefault();
        depth = 0;
        events.hover(false);
        // Los handles se piden durante el evento: después, el DataTransfer ya no los da.
        const items = Array.from(e.dataTransfer?.items ?? []).filter((i) => i.kind === 'file');
        const handles = items.map((item) => {
          const get = (item as { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> })
            .getAsFileSystemHandle;
          return get ? get.call(item).catch(() => null) : Promise.resolve(null);
        });
        const files = Array.from(e.dataTransfer?.files ?? []);
        for (const [k, file] of files.entries()) {
          try {
            const handle = await handles[k];
            events.file(await load(file, handle?.kind === 'file' ? (handle as FileSystemFileHandle) : null));
          } catch (error) {
            events.error(ReadError.from(error), file.name);
          }
        }
      };
      const listeners = [
        ['dragenter', enter],
        ['dragover', over],
        ['dragleave', leave],
        ['drop', drop],
      ] as const;
      for (const [type, listener] of listeners) window.addEventListener(type, listener);
      return () => {
        for (const [type, listener] of listeners) window.removeEventListener(type, listener);
      };
    },
    async reopen(file) {
      const { file: read, handle } = file.ref as WebRef;
      // Sin handle, lo leído es una instantánea (o la copia descargada): no cambia. Con handle, el
      // fichero de ahora, con su tamaño y su fecha, para compararlos con la marca (CA17).
      if (!handle) return { ...file, data: new Uint8Array(await read.arrayBuffer()) };
      const current = await handle.getFile();
      return {
        ...file,
        size: current.size,
        modified: current.lastModified,
        data: new Uint8Array(await current.arrayBuffer()),
      };
    },
    openRecent() {
      return platform.open();
    },
    recentFiles: () => loadRecents(),
    updateRecent: (key, patch) => changeRecents((list) => updateRecent(list, key, patch)),
    // El navegador no deja comprobar si un fichero sigue ahí: el mismo /ID con otra clave se trata
    // como movido (guardar una versión nueva cambia el tamaño y la fecha, y con ellos la clave).
    recentExists: async () => false,
    forgetRecent: (key) => changeRecents((list) => forgetRecent(list, key)),
    async readSettings() {
      return parseSettings(await readValue('settings'));
    },
    async saveSettings(settings: Settings) {
      await writeValue('settings', parseSettings(settings));
    },
    onClose() {
      // En la web, la interfaz guarda con `visibilitychange` y `pagehide`, y avisa de los cambios sin
      // guardar con `beforeunload`.
    },
    async save(target, produce): Promise<SaveResult> {
      const { handle } = target.ref as WebRef;
      if (!handle) {
        // Sin File System Access: una copia descargada, que cuenta como guardado (F-11).
        const data = await produce();
        await checkedSave(data, verify); // D-04: nunca se descargan unos bytes que no abren
        return downloadAsSaved(target, data);
      }
      // El permiso y la marca, antes de producir los bytes: el permiso se pide con la activación del
      // Ctrl+S, y un fichero cambiado fuera no se escribe (`changed`, CA13). `writeHandle` los
      // comprueba otra vez justo antes de escribir.
      const fsa = handle as unknown as SaveHandle;
      const mark = { size: target.size, modified: target.modified };
      await ensureWritable(fsa);
      await checkMark(fsa, mark);
      const data = await produce();
      await checkedSave(data, verify);
      const file = writtenFile(await writeHandle(fsa, data, mark), handle);
      await changeRecents((list) => replaceRecent(list, target.key, file, Date.now()));
      return { data, file, downloaded: null };
    },
    async saveAs(target, produce): Promise<SaveResult | null> {
      // Los bytes, antes del selector: si no se pueden producir (CA14) o no abren (D-04), no se crea
      // ningún fichero. `showSaveFilePicker` crea el destino al elegirlo.
      const data = await produce();
      await checkedSave(data, verify);
      const show = pickers().showSaveFilePicker;
      let handle = saveAsTarget;
      saveAsTarget = null;
      if (!handle && !show) return downloadAsSaved(target, data);
      if (!handle) {
        try {
          handle = await show!.call(window, { suggestedName: target.name, types: PICKER_TYPES });
        } catch (error) {
          if (isAbort(error)) return null;
          throw error;
        }
      }
      const file = writtenFile(await writeHandle(handle as unknown as SaveHandle, data, null), handle);
      await changeRecents((list) => registerRecent(list, file, Date.now()));
      return { data, file, downloaded: null };
    },
    async downloadCopy(target, produce) {
      const data = await produce();
      await checkedSave(data, verify); // D-04
      download(data, target.name);
    },
    ...(harness && 'showSaveFilePicker' in window ? { testing: opfsTesting() } : {}),
    async openExternal(url) {
      const safe = externalUrl(url);
      // Sin `opener` ni `referrer`: la pestaña nueva no tiene acceso a la app (spec, F-03).
      if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
    },
  };
  return platform;
}
