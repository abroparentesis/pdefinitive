/**
 * Plataforma de escritorio (Tauri 2). Todo pasa por órdenes de Rust (`src-tauri/src/lib.rs`):
 * - los diálogos de abrir y guardar, que registran la ruta elegida (D-01);
 * - leer y escribir, solo en rutas elegidas o de recientes, con los bytes en binario por el IPC y la
 *   escritura atómica (constitución §3);
 * - recientes y ajustes en JSON v1 en la carpeta de datos de la app (ADR-004).
 * Lo soltado y la instancia única llegan con el evento `open-request`, que emite Rust tras registrar
 * las rutas.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { parseRecents, parseSettings, type RecentFile } from './appdata';
import {
  ReadError,
  WriteError,
  checkedSave,
  notYetImplemented,
  type OpenedFile,
  type Platform,
  type SaveTarget,
  type VerifyPdf,
} from './platform';
import { externalUrl } from './external';

/** `FileInfo` de Rust: un fichero elegido, sin sus bytes. */
interface FileInfo {
  path: string;
  name: string;
  folder: string;
  size: number;
  modified: number;
}

interface OpenRequest {
  files: FileInfo[];
  failed: string[];
}

/** Plazo para guardar al cerrar; Rust cierra la ventana igualmente a los 1,5 s. */
const CLOSE_FLUSH_MS = 1200;

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw ReadError.from(error); // not_allowed, not_found… (src-tauri/src/state.rs)
  }
}

async function load(info: FileInfo): Promise<OpenedFile> {
  const bytes = await call<ArrayBuffer>('read_file', { path: info.path });
  return {
    key: info.path,
    name: info.name,
    folder: info.folder,
    size: info.size,
    modified: info.modified,
    data: new Uint8Array(bytes),
    ref: info.path,
  };
}

/** Escritura atómica en Rust (constitución §3). Con `mark` (`<tamaño>:<fecha>`, Guardar), si el
 *  fichero cambió fuera no escribe (`changed`). Devuelve el fichero escrito, ya en recientes. */
async function writeAtomic(
  path: string,
  data: Uint8Array,
  sha256: string,
  mark: string | null,
): Promise<FileInfo> {
  const headers: Record<string, string> = { 'x-path': encodeURIComponent(path), 'x-sha256': sha256 };
  if (mark) headers['x-mark'] = mark;
  try {
    return await invoke<FileInfo>('write_atomic', data, { headers });
  } catch (error) {
    throw WriteError.from(error); // solo lectura, bloqueado, cambiado, disco lleno… (src-tauri/src/lib.rs)
  }
}

/** El fichero tal como quedó, para la pestaña: la ruta es su clave y su referencia. */
const savedFile = (info: FileInfo): SaveTarget => ({
  key: info.path,
  name: info.name,
  folder: info.folder,
  size: info.size,
  modified: info.modified,
  ref: info.path,
});

export function createTauriPlatform({ verify }: { verify: VerifyPdf }): Platform {
  return {
    kind: 'desktop',
    ...notYetImplemented,
    async open() {
      const info = await call<FileInfo | null>('open_dialog');
      return info ? load(info) : null;
    },
    async startupFile() {
      const info = await call<FileInfo | null>('startup_file');
      return info ? load(info) : null;
    },
    onOpenRequest(events) {
      const stops: Promise<() => void>[] = [
        listen<OpenRequest>('open-request', ({ payload }) => {
          for (const name of payload.failed) events.error(new ReadError('other', name), name);
          for (const info of payload.files) {
            load(info).then(events.file, (error: unknown) => events.error(ReadError.from(error), info.name));
          }
        }),
        // Solo para la indicación de soltar: las rutas llegan registradas por `open-request`.
        getCurrentWebview().onDragDropEvent(({ payload }) =>
          events.hover(payload.type === 'enter' || payload.type === 'over'),
        ),
      ];
      return () => stops.forEach((stop) => stop.then((f) => f()));
    },
    async reopen(file) {
      // Con su tamaño y su fecha de ahora: tras una caída, la interfaz los compara con la marca (CA17).
      const [bytes, now] = await Promise.all([
        call<ArrayBuffer>('read_file', { path: file.ref }),
        call<FileInfo>('file_mark', { path: file.ref }),
      ]);
      return { ...file, size: now.size, modified: now.modified, data: new Uint8Array(bytes) };
    },
    async openRecent(entry) {
      return load(await call<FileInfo>('open_recent', { path: entry.key }));
    },
    async recentFiles(): Promise<RecentFile[]> {
      const entries = await call<unknown[]>('recent_files');
      return parseRecents({ version: 1, entries }); // se valida igual que en la web
    },
    async updateRecent(key, patch) {
      await call('update_recent', { path: key, ...patch });
    },
    recentExists(entry) {
      return call<boolean>('recent_exists', { path: entry.key });
    },
    async forgetRecent(key) {
      await call('forget_recent', { path: key });
    },
    async readSettings() {
      return parseSettings(await call('read_settings'));
    },
    async saveSettings(settings) {
      await call('save_settings', { settings: parseSettings(settings) });
    },
    onClose({ pending, confirm, flush }) {
      // Mientras se pregunta por los cambios sin guardar, otro cierre solo se retiene: una pregunta
      // cada vez.
      let asking = false;
      void listen('app-closing', async () => {
        if (asking || pending()) {
          // Rust cierra igualmente al acabar su plazo si nadie retiene el cierre (src-tauri, CLOSES).
          await invoke('hold_close');
          if (asking) return;
          asking = true;
          try {
            if (!(await confirm())) return; // Cancelar: la ventana sigue abierta
          } finally {
            asking = false;
          }
        }
        const timeout = new Promise((resolve) => setTimeout(resolve, CLOSE_FLUSH_MS));
        try {
          await Promise.race([flush(), timeout]);
        } finally {
          await invoke('close_window');
        }
      });
    },
    async save(file, produce) {
      // Rust compara la marca (tamaño y fecha) antes de escribir y antes de renombrar: `changed`.
      const data = await produce();
      const sha256 = await checkedSave(data, verify);
      const info = await writeAtomic(String(file.ref), data, sha256, `${file.size}:${file.modified}`);
      return { data, file: savedFile(info), downloaded: null };
    },
    async saveAs(file, produce) {
      // D-04: antes del diálogo, para que unos bytes ilegibles no lleguen a Rust.
      const data = await produce();
      const sha256 = await checkedSave(data, verify);
      const path = await call<string | null>('save_dialog', { suggestedName: file.name });
      if (!path) return null;
      const info = await writeAtomic(path, data, sha256, null);
      return { data, file: savedFile(info), downloaded: null };
    },
    async openExternal(url) {
      const safe = externalUrl(url);
      // Rust vuelve a comprobar el esquema antes de pasarlo al navegador del sistema.
      if (safe) await invoke('open_external', { url: safe });
    },
  };
}
