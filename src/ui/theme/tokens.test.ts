import { describe, expect, test } from 'vitest';
import { MIN_RATIO, contrastRatio, relativeLuminance, tokensWithoutPair } from './contrast';
import { DECLARED_PAIRS, MARK_COLORS, MARK_MIN_RATIO, PAGE_COLORS, THEMES, themeCss } from './tokens';

describe('theme tokens', () => {
  for (const [theme, tokens] of Object.entries(THEMES)) {
    test(`${theme}: every declared pair meets its WCAG minimum`, () => {
      for (const pair of DECLARED_PAIRS) {
        const ratio = contrastRatio(tokens[pair.foreground], tokens[pair.background]);
        expect(ratio, `${theme}: ${pair.description} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(
          MIN_RATIO[pair.kind],
        );
      }
    });
  }

  test('text pairs are checked at 4.5:1 and the active tab stripe at 3:1 against the bar', () => {
    const text = DECLARED_PAIRS.filter((p) => p.kind === 'text');
    expect(text.map((p) => `${p.foreground}/${p.background}`)).toEqual(
      expect.arrayContaining([
        'text/surface',
        'text/reading',
        'textSecondary/surface',
        'textSecondary/reading',
      ]),
    );
    const stripe = DECLARED_PAIRS.filter((p) => p.foreground === 'accent' && p.kind === 'non-text');
    expect(stripe.map((p) => p.background).sort()).toEqual(['reading', 'surface']);
    expect(MIN_RATIO.text).toBe(4.5);
    expect(MIN_RATIO['non-text']).toBe(3);
  });

  test('no token is left without a declared pair, in either theme', () => {
    for (const tokens of Object.values(THEMES)) {
      expect(tokensWithoutPair(tokens, DECLARED_PAIRS)).toEqual([]);
    }
    expect(Object.keys(THEMES.light).sort()).toEqual(Object.keys(THEMES.dark).sort());
  });

  test('the current search match is darker than the other matches', () => {
    expect(relativeLuminance(PAGE_COLORS.searchCurrent)).toBeLessThan(
      relativeLuminance(PAGE_COLORS.searchMatch),
    );
  });

  test('contrast formula: black on white is 21:1 and order does not matter', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#2F5BD3', '#FFFFFF')).toBeCloseTo(contrastRatio('#FFFFFF', '#2F5BD3'), 10);
  });

  // Colores de las marcas (spec 002, P2; tasks.md, «Colores»): cada uno se distingue por luminancia
  // de los demás y de los de la búsqueda, también con las páginas invertidas.
  describe('mark colors (P2)', () => {
    const marks = Object.entries(MARK_COLORS);
    const search = [PAGE_COLORS.searchMatch, PAGE_COLORS.searchCurrent];
    /** El color invertido como lo invierte el Worker: 255 − c por canal. */
    const inverted = (hex: string) =>
      '#' +
      [1, 3, 5].map((i) => (255 - parseInt(hex.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('');

    test('the five colors of the spec, in the order of keys 1 to 5', () => {
      expect(MARK_COLORS).toEqual({
        yellow: '#FFD400',
        green: '#8EDE6B',
        blue: '#5CACFF',
        pink: '#FF8FCA',
        red: '#E5484D',
      });
    });

    test('normal pages: every pair, and each against both search colors, at least 1.12', () => {
      for (const [i, [a, ha]] of marks.entries()) {
        for (const [b, hb] of marks.slice(i + 1))
          expect(contrastRatio(ha, hb), `${a}/${b}`).toBeGreaterThanOrEqual(MARK_MIN_RATIO);
        for (const s of search)
          expect(contrastRatio(ha, s), `${a}/${s}`).toBeGreaterThanOrEqual(MARK_MIN_RATIO);
      }
    });

    test('inverted pages: inverted colors apart from each other and from the search colors, and 2:1 on black', () => {
      for (const [i, [a, ha]] of marks.entries()) {
        for (const [b, hb] of marks.slice(i + 1))
          expect(contrastRatio(inverted(ha), inverted(hb)), `${a}/${b}`).toBeGreaterThanOrEqual(
            MARK_MIN_RATIO,
          );
        // La búsqueda la pinta el DOM, que no se invierte.
        for (const s of search)
          expect(contrastRatio(inverted(ha), s), `${a}/${s}`).toBeGreaterThanOrEqual(MARK_MIN_RATIO);
        expect(contrastRatio(inverted(ha), '#000000'), `${a} sobre negro`).toBeGreaterThanOrEqual(2);
      }
    });

    test('the lowest ratios are the ones tasks.md states (1.13 and 2.35)', () => {
      const ratios = [
        ...marks.flatMap(([, ha], i) => marks.slice(i + 1).map(([, hb]) => contrastRatio(ha, hb))),
        ...marks.flatMap(([, ha]) => search.map((s) => contrastRatio(ha, s))),
      ];
      expect(Math.min(...ratios)).toBeCloseTo(1.126, 2);
      expect(Math.min(...marks.map(([, h]) => contrastRatio(inverted(h), '#000000')))).toBeCloseTo(2.35, 2);
    });
  });

  test('CSS: one block per theme, with every token as a variable', () => {
    const css = themeCss();
    expect(css).toContain(':root[data-theme="light"]');
    expect(css).toContain(':root[data-theme="dark"]');
    expect(css).toContain('--surface: #FFFFFF;');
    expect(css).toContain('--accent: #8AA9FF;');
    expect(css).toContain('--text-secondary: #5E5E58;');
  });
});
