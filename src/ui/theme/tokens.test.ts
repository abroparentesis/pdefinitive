import { describe, expect, test } from 'vitest';
import { MIN_RATIO, contrastRatio, relativeLuminance, tokensWithoutPair } from './contrast';
import { DECLARED_PAIRS, PAGE_COLORS, THEMES, themeCss } from './tokens';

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

  test('CSS: one block per theme, with every token as a variable', () => {
    const css = themeCss();
    expect(css).toContain(':root[data-theme="light"]');
    expect(css).toContain(':root[data-theme="dark"]');
    expect(css).toContain('--surface: #FFFFFF;');
    expect(css).toContain('--accent: #8AA9FF;');
    expect(css).toContain('--text-secondary: #5E5E58;');
  });
});
