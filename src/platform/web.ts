/**
 * Plataforma web: el PDF se lee en el navegador y nunca sale de él (constitución §1).
 * Abrir usa <input type="file"> o soltar sobre la ventana (`DataTransfer`); «guardar como» descarga
 * una copia. Ajustes y recientes van en IndexedDB (ADR-004). La File System Access API para guardar
 * en el sitio llega con F-11 (ADR-003).
 */
import {
  DATA_VERSION,
  forgetRecent,
  parseRecents,
  parseSettings,
  registerRecent,
  updateRecent,
  type RecentFile,
  type Settings,
} from './appdata';
import {
  ReadError,
  checkedSave,
  notYetImplemented,
  type OpenedFile,
  type Platform,
  type VerifyPdf,
} from './platform';
import { externalUrl } from './external';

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

async function load(file: File): Promise<OpenedFile> {
  const facts = {
    key: `${file.name}|${file.size}|${file.lastModified}`,
    name: file.name,
    folder: null,
    size: file.size,
    modified: file.lastModified,
  };
  const data = new Uint8Array(await file.arrayBuffer());
  await changeRecents((list) => registerRecent(list, facts, Date.now()));
  return { ...facts, data, ref: file };
}

export function createWebPlatform({ verify }: { verify: VerifyPdf }): Platform {
  const platform: Platform = {
    kind: 'web',
    ...notYetImplemented,
    async open() {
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
        for (const file of Array.from(e.dataTransfer?.files ?? [])) {
          try {
            events.file(await load(file));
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
      return { ...file, data: new Uint8Array(await (file.ref as File).arrayBuffer()) };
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
      // En la web, la interfaz guarda con `visibilitychange` y `pagehide`.
    },
    async saveAs(data, suggestedName) {
      await checkedSave(data, verify); // D-04: nunca se descargan unos bytes que no abren
      const url = URL.createObjectURL(new Blob([data.slice()], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = suggestedName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return true;
    },
    async openExternal(url) {
      const safe = externalUrl(url);
      // Sin `opener` ni `referrer`: la pestaña nueva no tiene acceso a la app (spec, F-03).
      if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
    },
  };
  return platform;
}
