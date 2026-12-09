import { describe, expect, test } from 'vitest';
import { CATALOGS, LOCALES } from './catalogs';
import { i18n, resolve, systemLocale, t } from './i18n.svelte';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n', () => {
  test('es and en have the same keys and the same placeholders', () => {
    const keys = Object.keys(CATALOGS.es).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(CATALOGS[locale]).sort()).toEqual(keys);
      for (const key of keys) {
        expect(CATALOGS[locale][key].trim(), `${locale}:${key}`).not.toBe('');
        expect(placeholders(CATALOGS[locale][key]), `${locale}:${key}`).toEqual(
          placeholders(CATALOGS.es[key]),
        );
      }
    }
  });

  test('a missing key or value is an error, not raw text', () => {
    expect(() => resolve(CATALOGS.es, 'no.such.key')).toThrow(/no existe la clave/);
    expect(() => resolve(CATALOGS.es, 'error.format')).toThrow(/falta el valor \{name\}/);
    expect(resolve(CATALOGS.es, 'error.format', { name: 'a.pdf' })).toContain('«a.pdf»');
  });

  test('system locale and live switching', () => {
    expect(systemLocale(['en-GB', 'es-ES'])).toBe('en');
    expect(systemLocale(['fr-FR', 'es-MX'])).toBe('es');
    expect(systemLocale(['de'])).toBe('es');
    i18n.setLocale('en');
    expect(t('menu.open')).toBe('Open…');
    i18n.setLocale('es');
    expect(t('menu.open')).toBe('Abrir…');
  });
});
