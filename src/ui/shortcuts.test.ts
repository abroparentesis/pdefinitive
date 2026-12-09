import { describe, expect, test } from 'vitest';
import {
  ACTIONS,
  RESERVED,
  SHORTCUTS,
  ariaCombo,
  comboId,
  formatCombo,
  matchShortcut,
  type Combo,
  type ShortcutPlatform,
} from './shortcuts';

const PLATFORMS: ShortcutPlatform[] = ['desktop', 'web'];

/** Teclas de un evento, como las daría el navegador. */
function key(
  k: string,
  mods: Partial<Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>> = {},
) {
  return { key: k, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods };
}

describe('shortcut table', () => {
  test('every H1 action has a shortcut on each platform', () => {
    for (const action of ACTIONS) {
      const entry = SHORTCUTS.find((s) => s.action === action);
      expect(entry, action).toBeDefined();
      for (const platform of PLATFORMS)
        expect(entry![platform].length, `${action} ${platform}`).toBeGreaterThan(0);
    }
  });

  test('no two actions share a shortcut on the same platform', () => {
    for (const platform of PLATFORMS) {
      const seen = new Map<string, string>();
      for (const s of SHORTCUTS) {
        for (const combo of s[platform]) {
          const id = comboId(combo);
          expect(seen.get(id), `${platform}: ${id} en ${s.action} y ${seen.get(id)}`).toBeUndefined();
          seen.set(id, s.action);
        }
      }
    }
  });

  test('no shortcut is reserved by browsers, the OS or future features', () => {
    for (const platform of PLATFORMS) {
      const reserved = new Set(RESERVED[platform].map(comboId));
      for (const s of SHORTCUTS) {
        for (const combo of s[platform]) {
          expect(reserved.has(comboId(combo)), `${platform}: ${s.action} usa ${comboId(combo)}`).toBe(false);
          // Ctrl+Alt+tecla es AltGr en el teclado español, y gira la pantalla o cambia de escritorio.
          expect(combo.ctrl && combo.alt, `${platform}: ${s.action} usa Ctrl+Alt`).toBeFalsy();
        }
      }
    }
  });

  test('the reserved list contains what tasks.md names', () => {
    const web = new Set(RESERVED.web.map(comboId));
    const desktop = new Set(RESERVED.desktop.map(comboId));
    for (const id of [
      'ctrl+r',
      'f5',
      'ctrl+t',
      'ctrl+p',
      'ctrl+s',
      'ctrl+z',
      'ctrl+shift+i',
      'alt+f4',
      'f12',
      'ctrl+9',
    ]) {
      expect(web.has(id) && desktop.has(id), id).toBe(true);
    }
    for (const id of ['ctrl+w', 'ctrl+tab', 'ctrl+shift+tab']) {
      expect(web.has(id), id).toBe(true);
      expect(desktop.has(id), id).toBe(false);
    }
  });

  test('the platforms differ only in closing and switching tabs (constitución §6)', () => {
    const differing = SHORTCUTS.filter(
      (s) => JSON.stringify(s.desktop.map(comboId)) !== JSON.stringify(s.web.map(comboId)),
    ).map((s) => s.action);
    expect(differing.sort()).toEqual(['closeTab', 'nextTab', 'previousTab']);
  });

  test('R, T and I are single keys that act only in the reading area', () => {
    for (const action of ['rotateRight', 'toggleTheme', 'invertPages'] as const) {
      const s = SHORTCUTS.find((x) => x.action === action)!;
      expect(s.scope, action).toBe('reader');
      expect(
        s.desktop.every((c: Combo) => !c.ctrl && !c.alt),
        action,
      ).toBe(true);
    }
  });
});

describe('matching keyboard events', () => {
  test('desktop and web tab shortcuts', () => {
    expect(matchShortcut(key('w', { ctrlKey: true }), 'desktop', 'app')).toBe('closeTab');
    expect(matchShortcut(key('w', { ctrlKey: true }), 'web', 'app')).toBeNull();
    expect(matchShortcut(key('w', { altKey: true }), 'web', 'app')).toBe('closeTab');
    expect(matchShortcut(key('Tab', { ctrlKey: true }), 'desktop', 'app')).toBe('nextTab');
    expect(matchShortcut(key('Tab', { ctrlKey: true, shiftKey: true }), 'desktop', 'app')).toBe(
      'previousTab',
    );
    expect(matchShortcut(key('PageDown', { altKey: true }), 'web', 'app')).toBe('nextTab');
    expect(matchShortcut(key('PageUp', { altKey: true }), 'web', 'app')).toBe('previousTab');
  });

  test('letters ignore case; Shift is part of the combination', () => {
    expect(matchShortcut(key('O', { ctrlKey: true }), 'web', 'app')).toBe('open');
    expect(matchShortcut(key('r'), 'web', 'reader')).toBe('rotateRight');
    expect(matchShortcut(key('R', { shiftKey: true }), 'web', 'reader')).toBe('rotateLeft');
  });

  test('scope: a reading-area key does nothing elsewhere; app keys work everywhere', () => {
    expect(matchShortcut(key('r'), 'web', 'app')).toBeNull();
    expect(matchShortcut(key('o', { ctrlKey: true }), 'web', 'reader')).toBe('open');
    expect(matchShortcut(key('Enter'), 'web', 'search')).toBe('findNext');
    expect(matchShortcut(key('Enter'), 'web', 'reader')).toBeNull();
  });

  test('zoom in accepts +, = and the numeric keypad +, with or without Shift', () => {
    expect(matchShortcut(key('+', { ctrlKey: true }), 'web', 'app')).toBe('zoomIn');
    expect(matchShortcut(key('+', { ctrlKey: true, shiftKey: true }), 'web', 'app')).toBe('zoomIn');
    expect(matchShortcut(key('=', { ctrlKey: true }), 'desktop', 'app')).toBe('zoomIn');
    expect(matchShortcut(key('-', { ctrlKey: true }), 'desktop', 'app')).toBe('zoomOut');
  });

  test('on macOS, ⌘ takes the place of Ctrl', () => {
    expect(matchShortcut(key('o', { metaKey: true }), 'desktop', 'app', { mac: true })).toBe('open');
    expect(matchShortcut(key('o', { metaKey: true }), 'desktop', 'app')).toBeNull();
  });
});

describe('labels for the menu', () => {
  test('in Spanish and English', () => {
    const next = SHORTCUTS.find((s) => s.action === 'nextTab')!;
    expect(formatCombo(next.web[0], 'es')).toBe('Alt+AvPág');
    expect(formatCombo(next.web[0], 'en')).toBe('Alt+PgDn');
    expect(formatCombo(next.desktop[0], 'es')).toBe('Ctrl+Tab');
    const open = SHORTCUTS.find((s) => s.action === 'open')!;
    expect(formatCombo(open.desktop[0], 'es')).toBe('Ctrl+O');
    expect(formatCombo(open.desktop[0], 'es', { mac: true })).toBe('⌘O');
  });

  test('for aria-keyshortcuts, with the key names of the standard', () => {
    const first = (action: string, platform: ShortcutPlatform) =>
      SHORTCUTS.find((s) => s.action === action)![platform][0];
    expect(ariaCombo(first('open', 'web'))).toBe('Control+O');
    expect(ariaCombo(first('open', 'web'), { mac: true })).toBe('Meta+O');
    expect(ariaCombo(first('nextTab', 'web'))).toBe('Alt+PageDown');
    expect(ariaCombo(first('previousTab', 'desktop'))).toBe('Control+Shift+Tab');
    expect(ariaCombo(first('zoomIn', 'web'))).toBe('Control+Plus');
    expect(ariaCombo(first('togglePanel', 'web'))).toBe('F4');
  });
});
