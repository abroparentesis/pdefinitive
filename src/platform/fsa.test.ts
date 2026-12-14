import { beforeEach, describe, expect, test } from 'vitest';
import { fsaTesting, writeHandle, type SaveHandle, type SaveWritable } from './fsa';
import { WriteError } from './platform';

/** Un handle falso: guarda el contenido, la fecha y lo que se le pidió, en orden. */
function fakeHandle(options: {
  content?: string;
  modified?: number;
  permission?: PermissionState;
  grant?: PermissionState;
  failWrite?: DOMException;
  withoutPermissions?: boolean;
}) {
  const calls: string[] = [];
  let content = options.content ?? 'original';
  let modified = options.modified ?? 1000;
  let permission = options.permission ?? 'granted';
  const handle: SaveHandle = {
    name: 'documento.pdf',
    async getFile() {
      calls.push('getFile');
      return new File([content], 'documento.pdf', { lastModified: modified });
    },
    async createWritable() {
      calls.push('createWritable');
      let swap = '';
      const writable: SaveWritable = {
        async write(data) {
          calls.push('write');
          if (options.failWrite) throw options.failWrite;
          swap += new TextDecoder().decode(data as Uint8Array);
        },
        async close() {
          calls.push('close');
          content = swap;
          modified += 1000;
        },
        async abort() {
          calls.push('abort');
        },
      };
      return writable;
    },
  };
  if (!options.withoutPermissions) {
    handle.queryPermission = async () => {
      calls.push('queryPermission');
      return permission;
    };
    handle.requestPermission = async () => {
      calls.push('requestPermission');
      permission = options.grant ?? permission;
      return permission;
    };
  }
  return { handle, calls, content: () => content };
}

const MARK = { size: 'original'.length, modified: 1000 };
const bytes = (text: string) => new TextEncoder().encode(text);

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(WriteError);
  return (error as WriteError).code;
}

describe('saving in place with File System Access (spec 002, T-19)', () => {
  beforeEach(() => {
    fsaTesting.failNextWrite = null;
  });

  test('with permission and the same mark it writes, closes and gives the file as it is now', async () => {
    const fake = fakeHandle({});
    const file = await writeHandle(fake.handle, bytes('nuevo contenido'), MARK);
    expect(fake.content()).toBe('nuevo contenido');
    expect(file.size).toBe('nuevo contenido'.length);
    expect(file.lastModified).toBe(2000);
    expect(fake.calls).toEqual(['queryPermission', 'getFile', 'createWritable', 'write', 'close', 'getFile']);
  });

  test('asks for permission once when the browser has to ask; refused, nothing is written', async () => {
    const granted = fakeHandle({ permission: 'prompt', grant: 'granted' });
    await writeHandle(granted.handle, bytes('nuevo'), MARK);
    expect(granted.calls.slice(0, 2)).toEqual(['queryPermission', 'requestPermission']);
    expect(granted.content()).toBe('nuevo');

    const refused = fakeHandle({ permission: 'prompt', grant: 'denied' });
    expect(await codeOf(writeHandle(refused.handle, bytes('nuevo'), MARK))).toBe('permission_denied');
    expect(refused.calls).not.toContain('createWritable');
    expect(refused.content()).toBe('original');
  });

  test('a file changed since it was opened (size or date) is not written: `changed`', async () => {
    for (const fake of [fakeHandle({ content: 'otro contenido' }), fakeHandle({ modified: 5000 })]) {
      expect(await codeOf(writeHandle(fake.handle, bytes('nuevo'), MARK))).toBe('changed');
      expect(fake.calls).not.toContain('createWritable');
    }
  });

  test('a failed write is aborted: the file stays as it was; quota is `disk_full`', async () => {
    const quota = fakeHandle({ failWrite: new DOMException('lleno', 'QuotaExceededError') });
    expect(await codeOf(writeHandle(quota.handle, bytes('nuevo'), MARK))).toBe('disk_full');
    expect(quota.calls.slice(-2)).toEqual(['write', 'abort']);
    expect(quota.calls).not.toContain('close');
    expect(quota.content()).toBe('original');

    const denied = fakeHandle({ failWrite: new DOMException('no', 'NotAllowedError') });
    expect(await codeOf(writeHandle(denied.handle, bytes('nuevo'), MARK))).toBe('permission_denied');
    expect(denied.calls.at(-1)).toBe('abort');
    expect(denied.content()).toBe('original');
  });

  test('the test hook fails the next createWritable (permission) or write (quota), once', async () => {
    fsaTesting.failNextWrite = 'permission';
    const first = fakeHandle({});
    expect(await codeOf(writeHandle(first.handle, bytes('nuevo'), MARK))).toBe('permission_denied');
    expect(first.calls).not.toContain('createWritable');
    expect(first.content()).toBe('original');

    fsaTesting.failNextWrite = 'quota';
    const second = fakeHandle({});
    expect(await codeOf(writeHandle(second.handle, bytes('nuevo'), MARK))).toBe('disk_full');
    expect(second.calls.slice(-1)).toEqual(['abort']);
    expect(second.content()).toBe('original');

    const third = fakeHandle({});
    await writeHandle(third.handle, bytes('nuevo'), MARK);
    expect(third.content()).toBe('nuevo');
  });

  test('a handle without permission methods (OPFS in other browsers) and without a mark (Save As)', async () => {
    const fake = fakeHandle({ withoutPermissions: true, content: '' });
    await writeHandle(fake.handle, bytes('copia'), null);
    expect(fake.content()).toBe('copia');
    expect(fake.calls).toEqual(['createWritable', 'write', 'close', 'getFile']);
  });
});
