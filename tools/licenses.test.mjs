import { describe, expect, test } from 'vitest';
import { allowed, parse } from './licenses.mjs';

describe('licenses (ADR-005, ADR-006)', () => {
  test('single identifiers', () => {
    for (const l of [
      'MIT',
      'Apache-2.0',
      'BSD-2-Clause',
      'BSD-3-Clause',
      'ISC',
      '0BSD',
      'Zlib',
      'CC0-1.0',
      'Unlicense',
    ]) {
      expect(allowed(l), l).toBe(true);
    }
    for (const l of ['GPL-3.0', 'LGPL-2.1', 'AGPL-3.0', 'SSPL-1.0', 'CC-BY-NC-4.0', 'BSL-1.0']) {
      expect(allowed(l), l).toBe(false);
    }
  });

  test('ADR-006: Unicode-3.0 alone passes, and so does the unicode-ident expression', () => {
    expect(allowed('Unicode-3.0')).toBe(true);
    expect(allowed('(MIT OR Apache-2.0) AND Unicode-3.0')).toBe(true);
  });

  test('AND with a non-allowed license fails', () => {
    expect(allowed('Unicode-3.0 AND GPL-3.0')).toBe(false);
    expect(allowed('(MIT OR Apache-2.0) AND LGPL-2.1')).toBe(false);
    expect(allowed('MIT AND (GPL-2.0 OR AGPL-3.0)')).toBe(false);
  });

  test('OR with an allowed license passes', () => {
    expect(allowed('GPL-3.0 OR Unicode-3.0')).toBe(true);
    expect(allowed('(GPL-2.0 AND LGPL-2.1) OR MIT')).toBe(true);
    expect(allowed('AGPL-3.0 OR SSPL-1.0')).toBe(false);
  });

  test('missing or unknown license: rejected', () => {
    expect(allowed(null)).toBe(false);
    expect(allowed('')).toBe(false);
    expect(allowed('UNKNOWN')).toBe(false);
    expect(allowed('UNLICENSED')).toBe(false);
    expect(allowed('SEE LICENSE IN LICENSE.txt')).toBe(false);
  });

  test('OR needs one; AND needs all; WITH counts the base license', () => {
    expect(allowed('MIT OR Apache-2.0')).toBe(true);
    expect(allowed('GPL-3.0 OR MIT')).toBe(true);
    expect(allowed('MIT/Apache-2.0')).toBe(true); // formato antiguo de cargo
    expect(allowed('MIT AND BSD-3-Clause')).toBe(true);
    expect(allowed('(Apache-2.0 OR MIT) AND BSD-3-Clause')).toBe(true);
    expect(allowed('Apache-2.0 WITH LLVM-exception')).toBe(true);
    expect(allowed('Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT')).toBe(true);
    expect(allowed('GPL-2.0 WITH Classpath-exception-2.0')).toBe(false);
  });

  test('MPL-2.0 only without patches; OFL-1.1 only for fonts', () => {
    expect(allowed('MPL-2.0', { hasPatches: false })).toBe(true);
    expect(allowed('MPL-2.0', { hasPatches: true })).toBe(false);
    expect(allowed('OFL-1.1', { name: '@fontsource/inter' })).toBe(true);
    expect(allowed('OFL-1.1', { name: 'some-library' })).toBe(false);
  });

  test('precedence: AND before OR', () => {
    expect(parse('A OR B AND C')).toEqual({
      or: [{ license: 'A' }, { and: [{ license: 'B' }, { license: 'C' }] }],
    });
    // «GPL OR (MIT AND BSL)»: ninguna rama entera está admitida.
    expect(allowed('GPL-3.0 OR MIT AND BSL-1.0')).toBe(false);
    // «MIT OR (GPL AND BSL)»: basta la primera rama.
    expect(allowed('MIT OR GPL-3.0 AND BSL-1.0')).toBe(true);
  });
});
