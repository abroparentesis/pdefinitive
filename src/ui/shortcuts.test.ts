import { describe, expect, test } from 'vitest';
import {
  ACTIONS,
  MARK_ACTIONS,
  RESERVED,
  SHORTCUTS,
  ariaCombo,
  comboId,
  formatCombo,
  matchShortcut,
  type Action,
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
    for (const id of ['ctrl+r', 'f5', 'ctrl+t', 'ctrl+p', 'ctrl+shift+i', 'alt+f4', 'f12', 'ctrl+9']) {
      expect(web.has(id) && desktop.has(id), id).toBe(true);
    }
    // H2 ya usa guardar, deshacer y rehacer (spec 002, tasks.md, «Atajos»); imprimir sigue reservado.
    for (const id of ['ctrl+s', 'ctrl+z', 'ctrl+y', 'ctrl+shift+z']) {
      expect(web.has(id) || desktop.has(id), id).toBe(false);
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

  test('every H2 action is in the table (spec 002, tasks.md, «Atajos»)', () => {
    const h2: Action[] = [
      'save',
      'saveAs',
      'undo',
      'redo',
      'highlight',
      'underline',
      'strikeOut',
      'note',
      'colorYellow',
      'colorGreen',
      'colorBlue',
      'colorPink',
      'colorRed',
      'deleteAnnotation',
      'addNote',
    ];
    for (const action of h2) expect(ACTIONS, action).toContain(action);
    const ids = (action: Action) => SHORTCUTS.find((s) => s.action === action)!.web.map(comboId);
    expect(ids('save')).toEqual(['ctrl+s']);
    expect(ids('saveAs')).toEqual(['ctrl+shift+s']);
    expect(ids('undo')).toEqual(['ctrl+z']);
    expect(ids('redo')).toEqual(['ctrl+y', 'ctrl+shift+z']);
    expect(['highlight', 'underline', 'strikeOut', 'note', 'addNote'].map((a) => ids(a as Action))).toEqual([
      ['h'],
      ['u'],
      ['x'],
      ['n'],
      ['shift+n'],
    ]);
    expect(MARK_ACTIONS.map((a) => ids(a))).toEqual([['1'], ['2'], ['3'], ['4'], ['5']]);
    expect(ids('deleteAnnotation')).toEqual(['delete']);
  });

  test('H2 single keys carry no Ctrl or Alt and never act app-wide (WCAG 2.1.4)', () => {
    const single: Action[] = ['highlight', 'underline', 'strikeOut', 'note', 'addNote', 'deleteAnnotation'];
    for (const action of [...single, ...MARK_ACTIONS]) {
      const s = SHORTCUTS.find((x) => x.action === action)!;
      expect(['reader', 'marks'], action).toContain(s.scope);
      for (const platform of PLATFORMS)
        expect(
          s[platform].every((c) => !c.ctrl && !c.alt && !c.scope),
          action,
        ).toBe(true);
    }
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

  test('undo and redo act everywhere but in a text field, where the field’s own win', () => {
    for (const where of ['app', 'reader', 'annotations'] as const) {
      expect(matchShortcut(key('z', { ctrlKey: true }), 'web', where)).toBe('undo');
      expect(matchShortcut(key('y', { ctrlKey: true }), 'desktop', where)).toBe('redo');
      expect(matchShortcut(key('Z', { ctrlKey: true, shiftKey: true }), 'web', where)).toBe('redo');
    }
    for (const where of ['search', 'field'] as const) {
      expect(matchShortcut(key('z', { ctrlKey: true }), 'web', where)).toBeNull();
      expect(matchShortcut(key('y', { ctrlKey: true }), 'web', where)).toBeNull();
    }
    // Guardar sí vale en un campo (se aplica antes lo escrito).
    expect(matchShortcut(key('s', { ctrlKey: true }), 'web', 'field')).toBe('save');
    expect(matchShortcut(key('S', { ctrlKey: true, shiftKey: true }), 'web', 'search')).toBe('saveAs');
  });

  test('marking keys: H, U, X need selected text; Supr an annotation; N and 1 to 5 either', () => {
    const none = { text: false, annotation: false };
    const text = { text: true, annotation: false };
    const annotation = { text: false, annotation: true };
    expect(matchShortcut(key('h'), 'web', 'reader', { state: text })).toBe('highlight');
    expect(matchShortcut(key('u'), 'web', 'reader', { state: text })).toBe('underline');
    expect(matchShortcut(key('x'), 'web', 'reader', { state: text })).toBe('strikeOut');
    expect(matchShortcut(key('h'), 'web', 'reader', { state: none })).toBeNull();
    expect(matchShortcut(key('h'), 'web', 'reader', { state: annotation })).toBeNull();
    expect(matchShortcut(key('Delete'), 'web', 'reader', { state: annotation })).toBe('deleteAnnotation');
    expect(matchShortcut(key('Delete'), 'web', 'reader', { state: text })).toBeNull();
    for (const state of [text, annotation]) {
      expect(matchShortcut(key('n'), 'web', 'reader', { state })).toBe('note');
      expect(matchShortcut(key('3'), 'web', 'reader', { state })).toBe('colorBlue');
    }
    expect(matchShortcut(key('3'), 'web', 'reader', { state: none })).toBeNull();
    // N, 1 a 5 y Supr, también desde la vista Anotaciones; H, U y X, solo en el área de lectura.
    expect(matchShortcut(key('5'), 'web', 'annotations', { state: annotation })).toBe('colorRed');
    expect(matchShortcut(key('Delete'), 'web', 'annotations', { state: annotation })).toBe(
      'deleteAnnotation',
    );
    expect(matchShortcut(key('h'), 'web', 'annotations', { state: text })).toBeNull();
    // Nunca en un campo de texto ni fuera del área de lectura.
    expect(matchShortcut(key('1'), 'web', 'field', { state: annotation })).toBeNull();
    expect(matchShortcut(key('1'), 'web', 'app', { state: annotation })).toBeNull();
    // Añadir nota: el área de lectura con el foco, sin más.
    expect(matchShortcut(key('N', { shiftKey: true }), 'web', 'reader', { state: none })).toBe('addNote');
    expect(matchShortcut(key('N', { shiftKey: true }), 'web', 'app', { state: none })).toBeNull();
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

  test('Spanish key names as in the approved mockup: Mayús, Intro, Supr (spec 002)', () => {
    const first = (action: string, platform: ShortcutPlatform = 'web') =>
      SHORTCUTS.find((s) => s.action === action)![platform][0];
    expect(formatCombo(first('saveAs'), 'es')).toBe('Ctrl+Mayús+S');
    expect(formatCombo(first('saveAs'), 'en')).toBe('Ctrl+Shift+S');
    expect(formatCombo(first('addNote'), 'es')).toBe('Mayús+N');
    expect(formatCombo(first('addNote'), 'en')).toBe('Shift+N');
    expect(formatCombo(first('deleteAnnotation'), 'es')).toBe('Supr');
    expect(formatCombo(first('deleteAnnotation'), 'en')).toBe('Del');
    expect(formatCombo(first('previousTab', 'desktop'), 'es')).toBe('Ctrl+Mayús+Tab');
    expect(formatCombo(first('findNext'), 'es')).toBe('Intro');
    expect(formatCombo(first('redo'), 'es')).toBe('Ctrl+Y');
    expect(ariaCombo(first('deleteAnnotation'))).toBe('Delete');
    expect(ariaCombo(first('colorYellow'))).toBe('1');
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
