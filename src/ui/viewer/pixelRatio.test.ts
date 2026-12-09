import { afterEach, expect, test, vi } from 'vitest';
import { currentPixelRatio, watchPixelRatio } from './pixelRatio';

interface FakeQuery {
  media: string;
  listener?: () => void;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

afterEach(() => vi.unstubAllGlobals());

test('a missing or broken devicePixelRatio counts as 1', () => {
  vi.stubGlobal('devicePixelRatio', 0);
  expect(currentPixelRatio()).toBe(1);
  vi.stubGlobal('devicePixelRatio', 1.25);
  expect(currentPixelRatio()).toBe(1.25);
});

test('follows every devicePixelRatio change (another screen, another Windows scale) until stopped', () => {
  const queries: FakeQuery[] = [];
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('matchMedia', (media: string) => {
    const q: FakeQuery = {
      media,
      addEventListener: (_type, listener) => (q.listener = listener),
      removeEventListener: (_type, listener) => {
        if (q.listener === listener) q.listener = undefined;
      },
    };
    queries.push(q);
    return q;
  });
  const seen: number[] = [];
  const stop = watchPixelRatio((ratio) => seen.push(ratio));
  expect(queries.at(-1)?.media).toBe('(resolution: 1dppx)');

  vi.stubGlobal('devicePixelRatio', 1.25);
  queries.at(-1)?.listener?.();
  expect(seen).toEqual([1.25]);
  expect(queries.at(-1)?.media).toBe('(resolution: 1.25dppx)'); // vigila ya la nueva

  vi.stubGlobal('devicePixelRatio', 2);
  queries.at(-1)?.listener?.();
  expect(seen).toEqual([1.25, 2]);

  stop();
  expect(queries.at(-1)?.listener).toBeUndefined();
});
