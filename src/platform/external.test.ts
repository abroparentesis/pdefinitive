import { describe, expect, test } from 'vitest';
import { externalUrl } from './external';

describe('external link policy (F-03, T-25)', () => {
  test.each([
    ['https://example.org/ruta?x=1', 'https://example.org/ruta?x=1'],
    ['http://example.org', 'http://example.org/'],
    ['HTTPS://Example.org/A', 'https://example.org/A'],
    ['mailto:alguien@example.org', 'mailto:alguien@example.org'],
    ['  https://example.org/  ', 'https://example.org/'],
  ])('%s opens (as %s)', (uri, shown) => {
    expect(externalUrl(uri)).toBe(shown);
  });

  test.each([
    'file:///C:/Windows/win.ini',
    'FILE:///etc/passwd',
    'ms-msdt:/id PCWDiagnostic',
    'ms-settings:privacy',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'pdefinitive-prueba:abc',
    'vbscript:msgbox(1)',
    'ftp://example.org',
    'https://exa mple.org',
    'https://example.org/\nevil',
    'ht\ttps://example.org',
    'https://',
    'https:',
    'mailto:',
    '//example.org',
    'example.org',
    '',
  ])('%j never opens', (uri) => {
    expect(externalUrl(uri)).toBeNull();
  });
});
