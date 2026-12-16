import { describe, expect, test } from 'vitest';
import { SpareBuffers } from './spare';

const PAGE = 31_000_000; // una Carta a 150 % con escala 2, en bytes (aprox.)
const LOW = 4_000_000; // una página a baja resolución (≤ 1 MP)

/** Un búfer ya transferido: queda separado, con 0 bytes. */
function detached(): ArrayBuffer {
  const buffer = new ArrayBuffer(16);
  structuredClone(buffer, { transfer: [buffer] });
  return buffer;
}

describe('spare pixel buffers (ADR-007), limited by bytes', () => {
  test('a returned buffer is reused for the next page of the same size', () => {
    const spare = new SpareBuffers();
    const first = spare.take(PAGE, true);
    spare.give(first);
    expect(spare.take(PAGE, true)).toBe(first);
    expect(spare.bytes).toBe(0);
  });

  test('keeps at most two pages at the current scale; the oldest is freed at once', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    const [a, b, c] = [new ArrayBuffer(PAGE), new ArrayBuffer(PAGE), new ArrayBuffer(PAGE)];
    spare.give(a);
    spare.give(b);
    spare.give(c);
    expect(spare.bytes).toBe(2 * PAGE);
    // Separado, no al recolector: si la vista se para aquí, en reposo no pasa ninguno (RNF-03).
    expect([a, b, c].map((buffer) => buffer.byteLength)).toEqual([0, PAGE, PAGE]);
    const reused = [spare.take(PAGE, true), spare.take(PAGE, true)];
    expect(reused).toContain(b);
    expect(reused).toContain(c);
    expect(reused).not.toContain(a);
  });

  test('low-resolution buffers count towards the same limit', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    spare.give(new ArrayBuffer(PAGE));
    spare.give(new ArrayBuffer(PAGE));
    spare.give(new ArrayBuffer(LOW));
    expect(spare.bytes).toBe(PAGE + LOW);
  });

  test('a low-resolution render does not change the limit', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    spare.take(LOW, false);
    spare.give(new ArrayBuffer(PAGE));
    spare.give(new ArrayBuffer(PAGE));
    expect(spare.bytes).toBe(2 * PAGE);
  });

  test('a smaller scale lowers the limit and drops what no longer fits', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    const kept = [new ArrayBuffer(PAGE), new ArrayBuffer(PAGE)];
    kept.forEach((b) => spare.give(b));
    const small = PAGE / 4;
    spare.take(small, true);
    expect(spare.bytes).toBe(0);
    const late = new ArrayBuffer(PAGE); // llega a la escala anterior: no cabe
    spare.give(late);
    expect(spare.bytes).toBe(0);
    expect([...kept, late].map((b) => b.byteLength)).toEqual([0, 0, 0]);
  });

  test('detached buffers are not kept', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    spare.give(detached());
    expect(spare.bytes).toBe(0);
  });

  test('at rest it lets go of every buffer, at once, and of those given back while still at rest', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    const kept = [new ArrayBuffer(PAGE), new ArrayBuffer(PAGE)];
    kept.forEach((b) => spare.give(b));
    expect(spare.bytes).toBe(2 * PAGE);
    spare.rest(true);
    expect(spare.bytes).toBe(0);
    // Separados: su memoria vuelve ya, sin esperar al recolector.
    expect(kept.map((b) => b.byteLength)).toEqual([0, 0]);
    const late = new ArrayBuffer(PAGE); // un pintado que acaba en reposo
    spare.give(late);
    expect(spare.bytes).toBe(0);
    expect(late.byteLength).toBe(0);
    // En reposo, cada pintado tiene su búfer nuevo.
    expect(spare.take(PAGE, true).byteLength).toBe(PAGE);
  });

  test('scrolling again keeps up to two pages once more', () => {
    const spare = new SpareBuffers();
    spare.take(PAGE, true);
    spare.rest(true);
    spare.rest(false);
    const returned = new ArrayBuffer(PAGE);
    spare.give(returned);
    expect(spare.bytes).toBe(PAGE);
    expect(spare.take(PAGE, true)).toBe(returned);
  });
});
