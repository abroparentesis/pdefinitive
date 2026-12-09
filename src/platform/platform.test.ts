import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { EngineError } from '../engine/engine';
import { ReadError, WriteError, checkedSave } from './platform';

describe('ReadError', () => {
  test('keeps the code sent by the desktop (D-01: not_allowed)', () => {
    expect(ReadError.from({ code: 'not_allowed', detail: 'C:\\x.pdf' }).code).toBe('not_allowed');
    expect(ReadError.from({ code: 'not_found', detail: '' }).code).toBe('not_found');
  });

  test('anything else is "other", with its message', () => {
    expect(ReadError.from(new Error('disco')).code).toBe('other');
    expect(ReadError.from(new Error('disco')).message).toBe('disco');
    expect(ReadError.from({ code: 'invented' }).code).toBe('other');
    expect(ReadError.from(undefined).code).toBe('other');
  });
});

describe('WriteError', () => {
  test('keeps the code sent by the desktop', () => {
    const e = WriteError.from({
      code: 'read_only',
      detail: 'C:\\x.pdf: el fichero es de solo lectura',
    });
    expect(e).toBeInstanceOf(WriteError);
    expect(e.code).toBe('read_only');
    expect(e.message).toContain('solo lectura');
    expect(WriteError.from({ code: 'locked', detail: '' }).code).toBe('locked');
    expect(WriteError.from({ code: 'not_allowed', detail: '' }).code).toBe('not_allowed');
  });

  test('anything else is "other", with its message', () => {
    expect(WriteError.from(new Error('disco lleno')).code).toBe('other');
    expect(WriteError.from(new Error('disco lleno')).message).toBe('disco lleno');
    expect(WriteError.from({ code: 'invented' }).code).toBe('other');
    expect(WriteError.from('text').code).toBe('other');
    expect(WriteError.from(null).code).toBe('other');
  });
});

describe('checked save (D-04, T-34)', () => {
  test('bytes the engine opens give their SHA-256 in hex; D-04 codes come through from Rust', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.7 de prueba');
    const hash = await checkedSave(bytes, async () => {});
    expect(hash).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(WriteError.from({ code: 'integrity', detail: '' }).code).toBe('integrity');
  });

  test('bytes the engine does not open are not_a_pdf, before anything is written', async () => {
    const notPdf = async () => {
      throw new EngineError('not_a_pdf', 'no abre');
    };
    const error = await checkedSave(new Uint8Array([1, 2, 3]), notPdf).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WriteError);
    expect((error as WriteError).code).toBe('not_a_pdf');
    // Otro fallo del motor (cayó, por ejemplo) no se confunde con unos bytes ilegibles.
    const crashed = async () => {
      throw new EngineError('engine_crashed', 'cayó');
    };
    const other = await checkedSave(new Uint8Array([1]), crashed).catch((e: unknown) => e);
    expect((other as WriteError).code).toBe('other');
  });
});
