/**
 * Mecanismo de i18n (adaptado de Códex, `lib/i18n/`): una clave que falta es un fallo, nunca un
 * identificador filtrado a la pantalla. El idioma es un `$state` compartido: cambiarlo redibuja
 * todos los textos sin reiniciar.
 */
import { CATALOGS, DEFAULT_LOCALE, LOCALES, type Catalog, type Locale } from './catalogs';

export type Values = Readonly<Record<string, string | number>>;

/** Pura: resuelve `key` en `catalog` e interpola `{marcadores}`. Lanza si falta algo. */
export function resolve(catalog: Catalog, key: string, values: Values = {}): string {
  const template = catalog[key];
  if (template === undefined) throw new Error(`i18n: no existe la clave ${JSON.stringify(key)}`);
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!(name in values)) throw new Error(`i18n: falta el valor {${name}} de ${JSON.stringify(key)}`);
    return String(values[name]);
  });
}

export function systemLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0];
    if ((LOCALES as readonly string[]).includes(base)) return base as Locale;
  }
  return DEFAULT_LOCALE;
}

const state = $state<{ locale: Locale }>({
  locale: typeof navigator === 'undefined' ? DEFAULT_LOCALE : systemLocale(navigator.languages ?? []),
});

export const i18n = {
  get locale(): Locale {
    return state.locale;
  },
  setLocale(locale: Locale): void {
    state.locale = locale;
  },
};

/** Texto de interfaz en el idioma actual. Reactivo dentro de componentes. */
export function t(key: string, values?: Values): string {
  return resolve(CATALOGS[state.locale], key, values);
}
