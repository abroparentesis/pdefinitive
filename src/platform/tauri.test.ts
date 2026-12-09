import { beforeEach, describe, expect, test, vi } from 'vitest';
import { EngineError } from '../engine/engine';
import { WriteError } from './platform';

// El IPC de Tauri, falso: guarda cada orden con sus argumentos y cabeceras.
const calls: { command: string; args: unknown; options: unknown }[] = [];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args?: unknown, options?: unknown) => {
    calls.push({ command, args, options });
    return command === 'save_dialog' ? 'C:\\docs\\copia.pdf' : null;
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: vi.fn() }));

const { createTauriPlatform } = await import('./tauri');

describe('desktop saveAs (D-04, T-34)', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  test('bytes the engine does not open never reach Rust: not even the save dialog', async () => {
    const platform = createTauriPlatform({
      verify: async () => {
        throw new EngineError('not_a_pdf', 'no abre');
      },
    });
    const error = await platform.saveAs(new Uint8Array([1, 2, 3]), 'x.pdf').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WriteError);
    expect((error as WriteError).code).toBe('not_a_pdf');
    expect(calls).toEqual([]);
  });

  test('valid bytes go to write_atomic with the path and their SHA-256 in headers', async () => {
    const platform = createTauriPlatform({ verify: async () => {} });
    const bytes = new TextEncoder().encode('%PDF-1.7');
    expect(await platform.saveAs(bytes, 'x.pdf')).toBe(true);
    expect(calls.map((c) => c.command)).toEqual(['save_dialog', 'write_atomic']);
    const headers = (calls[1].options as { headers: Record<string, string> }).headers;
    expect(headers['x-path']).toBe(encodeURIComponent('C:\\docs\\copia.pdf'));
    expect(headers['x-sha256']).toMatch(/^[0-9a-f]{64}$/);
  });
});
