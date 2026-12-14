import { beforeEach, describe, expect, test, vi } from 'vitest';
import { EngineError } from '../engine/engine';
import { WriteError } from './platform';

// El IPC de Tauri, falso: guarda cada orden con sus argumentos y cabeceras. `write_atomic` responde
// con el fichero escrito, o falla con `writeFailure` si lo hay.
const calls: { command: string; args: unknown; options: unknown }[] = [];
let writeFailure: { code: string; detail: string } | null = null;
let dialogAnswer: string | null = 'C:\\docs\\copia.pdf';
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args?: unknown, options?: unknown) => {
    calls.push({ command, args, options });
    if (command === 'save_dialog') return dialogAnswer;
    if (command === 'read_file') return new TextEncoder().encode('%PDF-1.7').buffer;
    if (command === 'file_mark')
      return {
        path: 'C:\\docs\\documento.pdf',
        name: 'documento.pdf',
        folder: 'C:\\docs',
        size: 4321,
        modified: 7000,
      };
    if (command === 'write_atomic') {
      if (writeFailure) throw writeFailure;
      const path = decodeURIComponent((options as { headers: Record<string, string> }).headers['x-path']);
      return { path, name: path.split('\\').at(-1), folder: 'C:\\docs', size: 8, modified: 2000 };
    }
    return null;
  }),
}));
// Los eventos de Rust: el test los emite a mano.
const listeners: Record<string, () => Promise<void> | void> = {};
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: () => Promise<void> | void) => {
    listeners[event] = handler;
    return () => {};
  }),
}));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: vi.fn() }));

const { createTauriPlatform } = await import('./tauri');

const pdf = () => new TextEncoder().encode('%PDF-1.7');
const headersOf = (k: number) => (calls[k].options as { headers: Record<string, string> }).headers;
const OPENED = {
  key: 'C:\\docs\\documento.pdf',
  name: 'documento.pdf',
  folder: 'C:\\docs',
  size: 1234,
  modified: 1000,
  ref: 'C:\\docs\\documento.pdf',
};

describe('desktop saveAs (D-04, T-34)', () => {
  beforeEach(() => {
    calls.length = 0;
    writeFailure = null;
    dialogAnswer = 'C:\\docs\\copia.pdf';
  });

  test('bytes the engine does not open never reach Rust: not even the save dialog', async () => {
    const platform = createTauriPlatform({
      verify: async () => {
        throw new EngineError('not_a_pdf', 'no abre');
      },
    });
    const error = await platform
      .saveAs(OPENED, async () => new Uint8Array([1, 2, 3]))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WriteError);
    expect((error as WriteError).code).toBe('not_a_pdf');
    expect(calls).toEqual([]);
  });

  test('valid bytes go to write_atomic with the path and their SHA-256 in headers, without a mark', async () => {
    const platform = createTauriPlatform({ verify: async () => {} });
    const result = await platform.saveAs(OPENED, async () => pdf());
    expect(calls.map((c) => c.command)).toEqual(['save_dialog', 'write_atomic']);
    expect(calls[0].args).toEqual({ suggestedName: 'documento.pdf' });
    const headers = headersOf(1);
    expect(headers['x-path']).toBe(encodeURIComponent('C:\\docs\\copia.pdf'));
    expect(headers['x-sha256']).toMatch(/^[0-9a-f]{64}$/);
    expect(headers['x-mark']).toBeUndefined();
    // La pestaña pasa al fichero nuevo (spec 002, CA9).
    expect(result?.file).toEqual({
      key: 'C:\\docs\\copia.pdf',
      name: 'copia.pdf',
      folder: 'C:\\docs',
      size: 8,
      modified: 2000,
      ref: 'C:\\docs\\copia.pdf',
    });
    expect(result?.downloaded).toBeNull();
    expect(new TextDecoder().decode(result!.data)).toBe('%PDF-1.7');
  });

  test('a cancelled dialog writes nothing and gives null', async () => {
    dialogAnswer = null;
    const platform = createTauriPlatform({ verify: async () => {} });
    expect(await platform.saveAs(OPENED, async () => pdf())).toBeNull();
    expect(calls.map((c) => c.command)).toEqual(['save_dialog']);
  });
});

describe('desktop save (spec 002, T-19)', () => {
  beforeEach(() => {
    calls.length = 0;
    writeFailure = null;
  });

  test('writes to the opened path with its mark; no dialog; gives the file with its new mark', async () => {
    const platform = createTauriPlatform({ verify: async () => {} });
    const result = await platform.save(OPENED, async () => pdf());
    expect(calls.map((c) => c.command)).toEqual(['write_atomic']);
    const headers = headersOf(0);
    expect(headers['x-path']).toBe(encodeURIComponent(OPENED.ref));
    expect(headers['x-mark']).toBe('1234:1000');
    expect(headers['x-sha256']).toMatch(/^[0-9a-f]{64}$/);
    expect(result.file).toMatchObject({ key: OPENED.key, size: 8, modified: 2000, ref: OPENED.ref });
    expect(result.downloaded).toBeNull();
  });

  test('a failure in Rust (changed, locked, read only, disk full) comes back with its code', async () => {
    const platform = createTauriPlatform({ verify: async () => {} });
    for (const code of ['changed', 'locked', 'read_only', 'disk_full']) {
      writeFailure = { code, detail: 'detalle' };
      const error = await platform.save(OPENED, async () => pdf()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(WriteError);
      expect((error as WriteError).code).toBe(code);
    }
  });

  test('bytes the engine does not produce or open never reach Rust', async () => {
    const platform = createTauriPlatform({
      verify: async () => {
        throw new EngineError('not_a_pdf', 'no abre');
      },
    });
    expect(((await platform.save(OPENED, async () => pdf()).catch((e) => e)) as WriteError).code).toBe(
      'not_a_pdf',
    );
    // Lo que falla al producir los bytes (el cifrado, CA14) sale tal cual, sin llegar a Rust.
    const encryption = new EngineError('encryption', 'sin cifrado');
    const ok = createTauriPlatform({ verify: async () => {} });
    expect(
      await ok
        .save(OPENED, async () => {
          throw encryption;
        })
        .catch((e) => e),
    ).toBe(encryption);
    expect(calls).toEqual([]);
  });
});

describe('closing the window (spec 002, T-21)', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  test('without unsaved changes: the position is flushed and the window closes, with no question', async () => {
    const platform = createTauriPlatform({ verify: async () => {} });
    const order: string[] = [];
    platform.onClose({
      pending: () => false,
      confirm: async () => (order.push('confirm'), true),
      flush: async () => void order.push('flush'),
    });
    await vi.waitFor(() => expect(listeners['app-closing']).toBeDefined());
    await listeners['app-closing']();
    expect(order).toEqual(['flush']);
    expect(calls.map((c) => c.command)).toEqual(['close_window']);
  });

  test('with unsaved changes the close is held while asking; Cancel leaves the window open; otherwise it closes', async () => {
    const platform = createTauriPlatform({ verify: async () => {} });
    let answer = false;
    const order: string[] = [];
    platform.onClose({
      pending: () => true,
      confirm: async () => (order.push('confirm'), answer),
      flush: async () => void order.push('flush'),
    });
    await vi.waitFor(() => expect(listeners['app-closing']).toBeDefined());
    await listeners['app-closing']();
    expect(calls.map((c) => c.command)).toEqual(['hold_close']);
    expect(order).toEqual(['confirm']);

    calls.length = 0;
    order.length = 0;
    answer = true;
    await listeners['app-closing']();
    expect(calls.map((c) => c.command)).toEqual(['hold_close', 'close_window']);
    expect(order).toEqual(['confirm', 'flush']);
  });

  test('a second close while asking only holds it again: one question at a time', async () => {
    const platform = createTauriPlatform({ verify: async () => {} });
    let answer!: (value: boolean) => void;
    let asked = 0;
    platform.onClose({
      pending: () => true,
      confirm: () => {
        asked++;
        return new Promise<boolean>((resolve) => (answer = resolve));
      },
      flush: async () => {},
    });
    await vi.waitFor(() => expect(listeners['app-closing']).toBeDefined());
    const first = listeners['app-closing']();
    await vi.waitFor(() => expect(asked).toBe(1));
    await listeners['app-closing']();
    expect(asked).toBe(1);
    expect(calls.map((c) => c.command)).toEqual(['hold_close', 'hold_close']);
    answer(false);
    await first;
    expect(calls.map((c) => c.command)).toEqual(['hold_close', 'hold_close']);
  });
});

describe('rereading after a Worker crash (spec 002, CA17, T-23)', () => {
  test('reopen gives the bytes and the file as it is now, to compare with its mark', async () => {
    calls.length = 0;
    const platform = createTauriPlatform({ verify: async () => {} });
    const fresh = await platform.reopen(OPENED);
    expect(calls.map((c) => c.command).sort()).toEqual(['file_mark', 'read_file']);
    expect(new TextDecoder().decode(fresh.data)).toBe('%PDF-1.7');
    expect(fresh).toMatchObject({ key: OPENED.key, size: 4321, modified: 7000, ref: OPENED.ref });
  });
});
