/**
 * Tokens de color de la interfaz: la paleta de la maqueta aprobada (spec 001, «Aspecto»). Fuente
 * única del CSS (`themeCss`) y del test de contraste (`tokens.test.ts`), que lee de aquí los pares en
 * vez de tener su propia lista.
 */
import type { MarkColor } from '../../platform/appdata';
import type { UseKind } from './contrast';

export const THEMES = {
  light: {
    surface: '#FFFFFF',
    reading: '#F3F3F1',
    border: '#E2E2DE',
    text: '#1F1F1C',
    textSecondary: '#5E5E58',
    accent: '#2F5BD3',
    // Aviso de error (RNF-05): fuera de la paleta de la maqueta, que no lo dibuja.
    errorBackground: '#FDE8E8',
    errorText: '#7A1010',
  },
  dark: {
    surface: '#222326',
    reading: '#17181A',
    border: '#34363A',
    text: '#E8E8E6',
    textSecondary: '#A7A7A2',
    accent: '#8AA9FF',
    errorBackground: '#3A1F1F',
    errorText: '#FFB4AB',
  },
} as const;

export type ThemeName = keyof typeof THEMES;
export type TokenName = keyof (typeof THEMES)['light'];

/** Colores que van sobre la página del PDF, iguales en los dos temas. */
export const PAGE_COLORS = {
  searchMatch: '#FFE896',
  searchCurrent: '#FFAE3D',
  selection: 'rgba(47, 91, 211, 0.24)',
} as const;

/** Colores de las marcas (spec 002, P2): los leen la pastilla, el motor y los tests. En el orden de
 *  las teclas 1 a 5. El `/C` que escribe el motor es cada canal / 255 (tasks.md, «Colores»). */
export const MARK_COLORS: Readonly<Record<MarkColor, string>> = Object.freeze({
  yellow: '#FFD400',
  green: '#8EDE6B',
  blue: '#5CACFF',
  pink: '#FF8FCA',
  red: '#E5484D',
});

/** Razón de luminancia mínima entre dos colores de marca, y entre uno y los de la búsqueda. */
export const MARK_MIN_RATIO = 1.12;

/** Un color `#rrggbb` en bytes. */
export function rgbOf(hex: string): { r: number; g: number; b: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return { r, g, b };
}

export interface ContrastPair {
  readonly foreground: TokenName;
  readonly background: TokenName;
  readonly kind: UseKind;
  readonly description: string;
}

export const DECLARED_PAIRS: readonly ContrastPair[] = [
  { foreground: 'text', background: 'surface', kind: 'text', description: 'texto de la barra, el menú y los diálogos' },
  { foreground: 'text', background: 'reading', kind: 'text', description: 'texto de la pantalla vacía y de la pestaña activa' },
  { foreground: 'textSecondary', background: 'surface', kind: 'text', description: 'texto secundario: atajos del menú, pestañas inactivas' },
  { foreground: 'textSecondary', background: 'reading', kind: 'text', description: 'texto secundario de la pantalla vacía: carpeta y página en recientes' },
  { foreground: 'accent', background: 'surface', kind: 'text', description: 'texto de acento sobre la barra y los diálogos' },
  { foreground: 'accent', background: 'surface', kind: 'non-text', description: 'raya de la pestaña activa frente a la barra (WCAG 1.4.11)' },
  { foreground: 'accent', background: 'reading', kind: 'non-text', description: 'raya de la pestaña activa frente al fondo de la propia pestaña' },
  { foreground: 'border', background: 'surface', kind: 'decorative', description: 'borde que solo separa la barra del área de lectura' },
  { foreground: 'errorText', background: 'errorBackground', kind: 'text', description: 'aviso de error' },
  { foreground: 'errorText', background: 'surface', kind: 'text', description: 'contraseña incorrecta, en el diálogo' },
  { foreground: 'surface', background: 'accent', kind: 'text', description: 'texto del botón principal («Abrir…», «Abrir»)' },
]; // prettier-ignore

const cssName = (token: string) => `--${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

/** Declaraciones CSS de los dos temas. El tema que se ve lo decide `data-theme` en `<html>`. */
export function themeCss(): string {
  const page = Object.entries(PAGE_COLORS)
    .map(([name, value]) => `${cssName(name)}: ${value};`)
    .join(' ');
  return (Object.keys(THEMES) as ThemeName[])
    .map((theme) => {
      const vars = Object.entries(THEMES[theme])
        .map(([name, value]) => `${cssName(name)}: ${value};`)
        .join(' ');
      return `:root[data-theme="${theme}"] { color-scheme: ${theme}; ${vars} ${page} }`;
    })
    .join('\n');
}
