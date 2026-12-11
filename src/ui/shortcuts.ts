/**
 * Fuente única de atajos (tasks.md de la spec 001, «Atajos»): la interfaz, el menú y los tests leen
 * de aquí. Un atajo por plataforma y el ámbito en que actúa.
 */
import { CATALOGS, type Locale } from './i18n/catalogs';

export type ShortcutPlatform = 'desktop' | 'web';

/** Dónde actúa un atajo:
 *  - `app`: en toda la app, salvo con un diálogo modal abierto;
 *  - `outsideField`: igual, salvo en un campo de texto, donde manda el del campo (deshacer, H2);
 *  - `reader`: solo con el foco en el área de lectura (atajos de una tecla, WCAG 2.1.4);
 *  - `marks`: en el área de lectura y en la vista Anotaciones (una tecla, spec 002);
 *  - `search`: en el campo de búsqueda;
 *  - `selection`: con texto seleccionado (el copiar nativo). */
export type Scope = 'app' | 'outsideField' | 'reader' | 'marks' | 'search' | 'selection';

/** Dónde está el foco cuando llega la tecla: fuera de todo lo demás (`app`), el área de lectura, la
 *  vista Anotaciones, el campo de búsqueda u otro campo de texto (el editor de nota). */
export type Where = 'app' | 'reader' | 'annotations' | 'search' | 'field';

/** Lo que tiene que haber seleccionado para que actúe una tecla de marcar (spec 002): texto, una
 *  anotación, o cualquiera de las dos. */
export type Requires = 'text' | 'annotation' | 'either';

/** Qué hay seleccionado en la pestaña activa. */
export interface Selected {
  text: boolean;
  annotation: boolean;
}

/** Combinación de teclas. `key` es `KeyboardEvent.key` en minúsculas. */
export interface Combo {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  /** Vale con Shift o sin él: el + de muchos teclados necesita Shift. */
  anyShift?: boolean;
  /** Ámbito propio de esta combinación, si no es el de la acción (Enter busca solo en el campo). */
  scope?: Scope;
}

export const ACTIONS = [
  'open',
  'closeTab',
  'nextTab',
  'previousTab',
  'find',
  'findNext',
  'findPrevious',
  'closeFind',
  'zoomIn',
  'zoomOut',
  'goToPage',
  'togglePanel',
  'rotateRight',
  'rotateLeft',
  'toggleTheme',
  'invertPages',
  'copy',
  // H2 (spec 002).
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
] as const;
export type Action = (typeof ACTIONS)[number];

/** Las acciones de color, en el orden de las teclas 1 a 5 y de MARK_COLORS (tokens.ts). */
export const MARK_ACTIONS = ['colorYellow', 'colorGreen', 'colorBlue', 'colorPink', 'colorRed'] as const;

export interface Shortcut {
  action: Action;
  scope: Scope;
  desktop: Combo[];
  web: Combo[];
  /** Solo con algo seleccionado (las teclas de marcar). */
  requires?: Requires;
}

const same = (action: Action, scope: Scope, combos: Combo[], requires?: Requires): Shortcut => ({
  action,
  scope,
  desktop: combos,
  web: combos,
  ...(requires ? { requires } : {}),
});

export const SHORTCUTS: readonly Shortcut[] = [
  same('open', 'app', [{ key: 'o', ctrl: true }]),
  // El navegador se reserva Ctrl+W, Ctrl+Tab y Ctrl+Shift+Tab (spec, F-06).
  { action: 'closeTab', scope: 'app', desktop: [{ key: 'w', ctrl: true }], web: [{ key: 'w', alt: true }] },
  {
    action: 'nextTab',
    scope: 'app',
    desktop: [{ key: 'tab', ctrl: true }],
    web: [{ key: 'pagedown', alt: true }],
  },
  {
    action: 'previousTab',
    scope: 'app',
    desktop: [{ key: 'tab', ctrl: true, shift: true }],
    web: [{ key: 'pageup', alt: true }],
  },
  same('find', 'app', [{ key: 'f', ctrl: true }]),
  same('findNext', 'app', [{ key: 'enter', scope: 'search' }, { key: 'f3' }]),
  same('findPrevious', 'app', [
    { key: 'enter', shift: true, scope: 'search' },
    { key: 'f3', shift: true },
  ]),
  same('closeFind', 'search', [{ key: 'escape' }]),
  same('zoomIn', 'app', [
    { key: '+', ctrl: true, anyShift: true },
    { key: '=', ctrl: true, anyShift: true },
  ]),
  same('zoomOut', 'app', [{ key: '-', ctrl: true }]),
  same('goToPage', 'app', [{ key: 'g', ctrl: true }]),
  same('togglePanel', 'app', [{ key: 'f4' }]),
  same('rotateRight', 'reader', [{ key: 'r' }]),
  same('rotateLeft', 'reader', [{ key: 'r', shift: true }]),
  same('toggleTheme', 'reader', [{ key: 't' }]),
  same('invertPages', 'reader', [{ key: 'i' }]),
  same('copy', 'selection', [{ key: 'c', ctrl: true }]),
  // H2 (spec 002, tasks.md, «Atajos»): iguales en el escritorio y en la web.
  same('save', 'app', [{ key: 's', ctrl: true }]),
  same('saveAs', 'app', [{ key: 's', ctrl: true, shift: true }]),
  same('undo', 'outsideField', [{ key: 'z', ctrl: true }]),
  same('redo', 'outsideField', [
    { key: 'y', ctrl: true },
    { key: 'z', ctrl: true, shift: true },
  ]),
  same('highlight', 'reader', [{ key: 'h' }], 'text'),
  same('underline', 'reader', [{ key: 'u' }], 'text'),
  same('strikeOut', 'reader', [{ key: 'x' }], 'text'),
  same('note', 'marks', [{ key: 'n' }], 'either'),
  ...MARK_ACTIONS.map((action, k) => same(action, 'marks', [{ key: String(k + 1) }], 'either')),
  same('deleteAnnotation', 'marks', [{ key: 'delete' }], 'annotation'),
  same('addNote', 'reader', [{ key: 'n', shift: true }]),
];

/** Identificador estable de una combinación, para comparar: `ctrl+shift+tab`. */
export function comboId(combo: Combo): string {
  return [combo.ctrl && 'ctrl', combo.shift && 'shift', combo.alt && 'alt', combo.key]
    .filter(Boolean)
    .join('+');
}

const parse = (id: string): Combo => {
  const parts = id.split('+');
  // `ctrl++`: la tecla es el propio +.
  const key = id.endsWith('++') ? '+' : parts[parts.length - 1];
  return { key, ctrl: parts.includes('ctrl'), shift: parts.includes('shift'), alt: parts.includes('alt') };
};

const COMMON_RESERVED = [
  // Recargar y navegar.
  'ctrl+r', 'ctrl+shift+r', 'f5', 'ctrl+f5', 'alt+arrowleft', 'alt+arrowright',
  // Ventanas y pestañas del navegador.
  'ctrl+t', 'ctrl+shift+t', 'ctrl+n', 'ctrl+shift+n', 'ctrl+shift+p', 'ctrl+shift+w',
  'ctrl+pagedown', 'ctrl+pageup',
  ...Array.from({ length: 9 }, (_, i) => `ctrl+${i + 1}`),
  // Otras funciones del navegador.
  'ctrl+d', 'ctrl+shift+d', 'ctrl+l', 'alt+d', 'ctrl+k', 'ctrl+e', 'ctrl+h', 'ctrl+j', 'ctrl+u',
  'ctrl+shift+b', 'ctrl+shift+delete',
  // Funcionalidades futuras: imprimir (F-15). Guardar, deshacer y rehacer ya los usa H2.
  'ctrl+p',
  // Herramientas de desarrollo.
  'ctrl+shift+i', 'ctrl+shift+j', 'ctrl+shift+c', 'ctrl+shift+k', 'ctrl+shift+m', 'ctrl+shift+e',
  // Sistema operativo (Ctrl+Shift+U: entrada Unicode de GTK).
  'ctrl+shift+q', 'ctrl+shift+u', 'alt+f4', 'f1', 'f6', 'f7', 'f10', 'f11', 'f12',
]; // prettier-ignore

/** Atajos que la app no puede usar. Ctrl+Alt+tecla se comprueba aparte: todo él está reservado. */
export const RESERVED: Readonly<Record<ShortcutPlatform, readonly Combo[]>> = {
  desktop: COMMON_RESERVED.map(parse),
  web: [...COMMON_RESERVED, 'ctrl+w', 'ctrl+tab', 'ctrl+shift+tab'].map(parse),
};

type KeyEventLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>;

function matches(combo: Combo, event: KeyEventLike, mac: boolean): boolean {
  // En macOS, ⌘ ocupa el lugar de Ctrl; la otra tecla no puede estar pulsada.
  const ctrl = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  return (
    event.key.toLowerCase() === combo.key &&
    ctrl === !!combo.ctrl &&
    !other &&
    event.altKey === !!combo.alt &&
    (combo.anyShift || event.shiftKey === !!combo.shift)
  );
}

/** El ámbito `scope` incluye el sitio `where`. */
function inScope(scope: Scope, where: Where): boolean {
  switch (scope) {
    case 'app':
      return true;
    case 'outsideField':
      return where !== 'search' && where !== 'field';
    case 'marks':
      return where === 'reader' || where === 'annotations';
    case 'selection':
      return false;
    default:
      return scope === where;
  }
}

function satisfied(requires: Requires | undefined, selected: Selected): boolean {
  if (requires === 'text') return selected.text;
  if (requires === 'annotation') return selected.annotation;
  if (requires === 'either') return selected.text || selected.annotation;
  return true;
}

const NOTHING: Selected = { text: false, annotation: false };

/** Acción de un evento de teclado con el foco en `where`, o `null`. Los atajos de toda la app valen
 *  también en el área de lectura y en los campos; las teclas de marcar, solo con `state` (lo
 *  seleccionado) como piden. */
export function matchShortcut(
  event: KeyEventLike,
  platform: ShortcutPlatform,
  where: Where,
  { mac = false, state = NOTHING }: { mac?: boolean; state?: Selected } = {},
): Action | null {
  for (const s of SHORTCUTS) {
    if (!satisfied(s.requires, state)) continue;
    for (const combo of s[platform]) {
      if (!inScope(combo.scope ?? s.scope, where)) continue;
      if (matches(combo, event, mac)) return s.action;
    }
  }
  return null;
}

/** Combinaciones de una acción en una plataforma. */
export function combosOf(action: Action, platform: ShortcutPlatform): readonly Combo[] {
  return SHORTCUTS.find((s) => s.action === action)?.[platform] ?? [];
}

const ARIA_KEYS: Readonly<Record<string, string>> = {
  tab: 'Tab',
  pagedown: 'PageDown',
  pageup: 'PageUp',
  enter: 'Enter',
  escape: 'Escape',
  delete: 'Delete',
  '+': 'Plus', // el + separa las teclas en aria-keyshortcuts
};

/** Valor de `aria-keyshortcuts` de una combinación: «Control+O», «Alt+PageDown». */
export function ariaCombo(combo: Combo, { mac = false }: { mac?: boolean } = {}): string {
  const key = ARIA_KEYS[combo.key] ?? combo.key.toUpperCase();
  return [combo.ctrl && (mac ? 'Meta' : 'Control'), combo.shift && 'Shift', combo.alt && 'Alt', key]
    .filter(Boolean)
    .join('+');
}

/** Atajo de una acción tal como lo muestra la interfaz: texto visible y `aria-keyshortcuts`. */
export interface KeyLabel {
  text: string;
  aria: string;
}

export function keyLabel(
  action: Action,
  platform: ShortcutPlatform,
  locale: Locale,
  { mac = false }: { mac?: boolean } = {},
): KeyLabel {
  const combo = combosOf(action, platform)[0];
  return { text: formatCombo(combo, locale, { mac }), aria: ariaCombo(combo, { mac }) };
}

/** El sistema es macOS: ⌘ hace de Ctrl. */
export function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
}

/** Texto de una combinación para el menú y las ayudas: «Ctrl+O», «Alt+AvPág», «⌘O». Los nombres de
 *  tecla que cambian con el idioma salen de los catálogos (`key.*`). */
export function formatCombo(combo: Combo, locale: Locale, { mac = false }: { mac?: boolean } = {}): string {
  const catalog = CATALOGS[locale];
  const name = (key: string) => catalog[`key.${key}`] ?? (key === '-' ? '−' : key.toUpperCase());
  if (mac) {
    return [combo.ctrl && '⌘', combo.alt && '⌥', combo.shift && '⇧', name(combo.key)]
      .filter(Boolean)
      .join('');
  }
  return [combo.ctrl && name('ctrl'), combo.shift && name('shift'), combo.alt && name('alt'), name(combo.key)]
    .filter(Boolean)
    .join('+');
}
