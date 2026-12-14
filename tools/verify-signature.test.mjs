import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { SIGNED } from './generate-fixtures.mjs';
import { appendRevision, verifySignatures } from './verify-signature.mjs';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const PDFJS_FONTS = join(import.meta.dirname, '..', 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';
const signedPdf = () => readFileSync(join(FIXTURES, 'firmado.pdf'));
const certificate = () => readFileSync(join(FIXTURES, 'firma-prueba.crt.pem'));

describe('signature verifier (spec 002, CA11)', () => {
  test('firmado.pdf: one valid signature by the test certificate, covering the whole file', () => {
    const results = verifySignatures(signedPdf(), { certificate: certificate() });
    expect(results).toHaveLength(1);
    const [signature] = results;
    expect(signature.problems).toEqual([]);
    expect(signature.valid).toBe(true);
    expect(signature.appendedBytes).toBe(0);
    expect(signature.signer).toContain(SIGNED.subject);
    expect(signature.signingTime).toBe(SIGNED.date.toISOString());
  });

  test('the test certificate has fixed dates and serial number', () => {
    const cert = new X509Certificate(certificate());
    expect(cert.serialNumber).toBe('01');
    expect(new Date(cert.validFrom).toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(new Date(cert.validTo).toISOString()).toBe('2036-01-01T00:00:00.000Z');
    expect(cert.subject).toContain(SIGNED.subject);
  });

  test('one byte changed inside the /ByteRange makes it invalid', () => {
    const bytes = signedPdf();
    const at = bytes.indexOf('Fixture de prueba de Pdefinitive', 0, 'latin1');
    expect(at).toBeGreaterThan(0);
    const [{ byteRange }] = verifySignatures(bytes);
    // El byte cambiado está dentro de lo firmado, no en el hueco de /Contents.
    expect(at < byteRange[1] || at >= byteRange[2]).toBe(true);
    const changed = Buffer.from(bytes);
    changed[at] = 'p'.charCodeAt(0);
    const [result] = verifySignatures(changed, { certificate: certificate() });
    expect(result.valid).toBe(false);
    expect(result.problems).toContain('el resumen de los bytes firmados no es el de la firma');
  });

  test('one byte changed inside the signature itself makes it invalid', () => {
    const bytes = Buffer.from(signedPdf());
    const [{ byteRange }] = verifySignatures(bytes);
    // Un dígito del final de la firma RSA (lo último del DER, antes del relleno de ceros).
    const hex = bytes.subarray(byteRange[1] + 1, byteRange[2] - 1).toString('latin1');
    const last = hex.replace(/0+$/, '').length - 1;
    const at = byteRange[1] + 1 + last;
    bytes[at] = bytes[at] === 0x41 ? 0x42 : 0x41;
    expect(verifySignatures(bytes)[0].valid).toBe(false);
  });

  test('stays valid after an incremental revision is appended, which pdf.js reads', async () => {
    const appended = appendRevision(signedPdf(), 'Revisión posterior');
    const [result] = verifySignatures(appended, { certificate: certificate() });
    expect(result.problems).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.appendedBytes).toBeGreaterThan(0);
    const task = getDocument({ data: new Uint8Array(appended), standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    const { info } = await pdf.getMetadata();
    await task.destroy();
    expect(info.Title).toBe('Revisión posterior');
  });

  test('a file without signatures gives an empty list', () => {
    expect(verifySignatures(readFileSync(join(FIXTURES, 'texto.pdf')))).toEqual([]);
  });
});
