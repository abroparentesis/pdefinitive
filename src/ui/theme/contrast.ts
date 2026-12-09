/**
 * Contraste WCAG 2.1. Adaptado de Códex (`apps/desktop/src/lib/tema/contraste.ts`, MIT, mismo autor).
 * No conoce ningún color concreto: recibe hex y compara con el mínimo que exige cada tipo de uso.
 */

/** Mínimo por tipo de uso:
 *  - `text`: SC 1.4.3, texto de tamaño normal, 4,5:1;
 *  - `non-text`: SC 1.4.11, componentes de interfaz y estados (la raya de la pestaña activa), 3:1;
 *  - `decorative`: un borde que solo separa y no transmite información; WCAG no le pide contraste,
 *    pero se declara para que ningún token quede sin evaluar. */
export type UseKind = 'text' | 'non-text' | 'decorative';

export const MIN_RATIO: Readonly<Record<UseKind, number>> = {
  text: 4.5,
  'non-text': 3,
  decorative: 1,
};

function linearChannel(value8bit: number): number {
  const c = value8bit / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Luminancia relativa de un color `#rrggbb`. */
export function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

/** `(L1 + 0,05) / (L2 + 0,05)`, con L1 la más clara: el orden no importa y nunca baja de 1. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Tokens que ningún par menciona. Vacío es lo que se pide: un token nuevo sin par hace fallar el
 *  test en vez de quedar sin evaluar. */
export function tokensWithoutPair(
  tokens: Readonly<Record<string, string>>,
  pairs: readonly { foreground: string; background: string }[],
): string[] {
  const mentioned = new Set(pairs.flatMap((p) => [p.foreground, p.background]));
  return Object.keys(tokens).filter((name) => !mentioned.has(name));
}
