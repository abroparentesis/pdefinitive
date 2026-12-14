<script lang="ts">
  import { tick } from 'svelte';
  import type { ThemeSetting } from '../platform/appdata';
  import type { RecentFile } from '../platform/platform';
  import { t } from './i18n/i18n.svelte';
  import type { KeyLabel } from './shortcuts';

  let {
    recents,
    openKey,
    closeKey,
    viewKeys,
    nightKeys,
    theme,
    invert,
    ontheme,
    oninvert,
    canClose,
    editKeys,
    saveKeys,
    canSave = false,
    onsave,
    onsaveas,
    canUndo = false,
    canRedo = false,
    onundo,
    onredo,
    onaddnote,
    onshow,
    onopen,
    onrecent,
    onclosetab,
    ongotopage,
    ontogglepanel,
    onrotate,
  }: {
    recents: readonly RecentFile[];
    openKey: KeyLabel;
    closeKey: KeyLabel;
    /** Atajos del grupo de la vista. */
    viewKeys: { goToPage: KeyLabel; togglePanel: KeyLabel; rotateRight: KeyLabel; rotateLeft: KeyLabel };
    /** Atajos del modo noche (F-08). */
    nightKeys: { theme: KeyLabel; invert: KeyLabel };
    theme: ThemeSetting;
    invert: boolean;
    /** Tema e invertir no cierran el menú: se ve el cambio. */
    ontheme: (theme: ThemeSetting) => void;
    oninvert: () => void;
    /** Hay un documento abierto: la vista y cerrar pestaña se pueden usar. */
    canClose: boolean;
    /** Atajos de Guardar y Guardar como… (spec 002, F-11). */
    saveKeys: { save: KeyLabel; saveAs: KeyLabel };
    /** La pestaña activa tiene cambios sin guardar. Guardar como… se puede con cualquier documento. */
    canSave?: boolean;
    onsave: () => void;
    onsaveas: () => void;
    /** Atajos de Añadir nota, Deshacer y Rehacer (spec 002). */
    editKeys: { addNote: KeyLabel; undo: KeyLabel; redo: KeyLabel };
    /** Hay algo que deshacer o rehacer en la pestaña activa: si no, la entrada va desactivada. */
    canUndo?: boolean;
    canRedo?: boolean;
    onundo: () => void;
    onredo: () => void;
    /** «Añadir nota» (F-10): el siguiente clic en una página coloca una nota suelta. */
    onaddnote: () => void;
    /** El menú se va a abrir: momento de refrescar los recientes. */
    onshow: () => void;
    onopen: () => void;
    onrecent: (entry: RecentFile) => void;
    onclosetab: () => void;
    ongotopage: () => void;
    ontogglepanel: () => void;
    onrotate: (step: 1 | -1) => void;
  } = $props();

  let expanded = $state(false);
  let submenu = $state(false);
  let root: HTMLDivElement;
  let button: HTMLButtonElement;
  let menu = $state<HTMLDivElement>();
  let recentItem = $state<HTMLButtonElement>();
  let recentMenu = $state<HTMLDivElement>();

  const items = (container: HTMLElement | undefined) =>
    container
      ? Array.from(
          container.querySelectorAll<HTMLButtonElement>(
            ':scope > [role^="menuitem"], :scope > [role="none"] > [role="menuitem"], :scope > [role="group"] > [role^="menuitem"]',
          ),
        ).filter((b) => !b.disabled)
      : [];

  async function show() {
    onshow();
    expanded = true;
    submenu = false;
    await tick();
    items(menu)[0]?.focus();
  }

  function hide(restoreFocus: boolean) {
    expanded = false;
    submenu = false;
    if (restoreFocus) button.focus();
  }

  async function openSubmenu() {
    submenu = true;
    await tick();
    items(recentMenu)[0]?.focus();
  }

  function closeSubmenu() {
    submenu = false;
    recentItem?.focus();
  }

  /** Cada acción cierra el menú antes de ejecutarse, en el mismo gesto del usuario (el diálogo de
   *  abrir de la web lo necesita). */
  function run(action: () => void) {
    hide(false);
    action();
  }

  function onKeyDown(event: KeyboardEvent) {
    const inSubmenu = submenu && recentMenu?.contains(document.activeElement);
    const list = items(inSubmenu ? recentMenu : menu);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (k: number) => list[(k + list.length) % list.length]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        focus(i + 1);
        break;
      case 'ArrowUp':
        focus(i - 1);
        break;
      case 'Home':
        focus(0);
        break;
      case 'End':
        focus(list.length - 1);
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        // El submenú se despliega a la izquierda: cualquiera de las dos flechas entra en él y sale.
        if (inSubmenu) closeSubmenu();
        else if (document.activeElement === recentItem) void openSubmenu();
        break;
      case 'Escape':
        if (inSubmenu) closeSubmenu();
        else hide(true);
        break;
      case 'Tab':
        hide(false);
        return;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (expanded && !root.contains(event.target as Node)) hide(false);
  }

  /** Esc cierra el menú aunque el foco no esté en él: WebKit no enfoca un botón al pulsarlo, y tras
   *  elegir el tema o invertir (que no cierran el menú) el foco sigue fuera. */
  function onWindowKeyDown(event: KeyboardEvent) {
    if (!expanded || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    hide(true);
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKeyDown} />

<div class="menu-root" bind:this={root}>
  <button
    type="button"
    class="menu-button"
    bind:this={button}
    aria-label={t('menu.label')}
    aria-haspopup="menu"
    aria-expanded={expanded}
    onclick={() => (expanded ? hide(true) : show())}
  >
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
  </button>

  {#if expanded}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="menu" role="menu" aria-label={t('menu.label')} bind:this={menu} onkeydown={onKeyDown}>
      <button type="button" role="menuitem" aria-keyshortcuts={openKey.aria} onclick={() => run(onopen)}>
        <span>{t('menu.open')}</span><kbd>{openKey.text}</kbd>
      </button>
      <div role="none" class="has-submenu">
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={submenu}
          bind:this={recentItem}
          onclick={() => (submenu ? closeSubmenu() : openSubmenu())}
        >
          <span>{t('menu.recent')}</span><span class="chevron" aria-hidden="true">›</span>
        </button>
        {#if submenu}
          <div class="menu submenu" role="menu" aria-label={t('menu.recent')} bind:this={recentMenu}>
            {#each recents as entry (entry.key)}
              <button
                type="button"
                role="menuitem"
                title={entry.folder ?? entry.name}
                onclick={() => run(() => onrecent(entry))}
              >
                <span class="recent-name">{entry.name}</span>
              </button>
            {:else}
              <button type="button" role="menuitem" disabled>{t('menu.recent_empty')}</button>
            {/each}
          </div>
        {/if}
      </div>
      <div role="separator"></div>
      <!-- Guardar y Guardar como… (spec 002, «Aspecto»). -->
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={saveKeys.save.aria}
        disabled={!canSave}
        onclick={() => run(onsave)}
      >
        <span>{t('menu.save')}</span><kbd>{saveKeys.save.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={saveKeys.saveAs.aria}
        disabled={!canClose}
        onclick={() => run(onsaveas)}
      >
        <span>{t('menu.save_as')}</span><kbd>{saveKeys.saveAs.text}</kbd>
      </button>
      <div role="separator"></div>
      <!-- Añadir nota, Deshacer y Rehacer (spec 002, «Aspecto»). -->
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={editKeys.addNote.aria}
        disabled={!canClose}
        onclick={() => run(onaddnote)}
      >
        <span>{t('menu.add_note')}</span><kbd>{editKeys.addNote.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={editKeys.undo.aria}
        disabled={!canUndo}
        onclick={() => run(onundo)}
      >
        <span>{t('menu.undo')}</span><kbd>{editKeys.undo.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={editKeys.redo.aria}
        disabled={!canRedo}
        onclick={() => run(onredo)}
      >
        <span>{t('menu.redo')}</span><kbd>{editKeys.redo.text}</kbd>
      </button>
      <div role="separator"></div>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={viewKeys.goToPage.aria}
        disabled={!canClose}
        onclick={() => run(ongotopage)}
      >
        <span>{t('menu.go_to_page')}</span><kbd>{viewKeys.goToPage.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={viewKeys.togglePanel.aria}
        disabled={!canClose}
        onclick={() => run(ontogglepanel)}
      >
        <span>{t('menu.panel')}</span><kbd>{viewKeys.togglePanel.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={viewKeys.rotateRight.aria}
        disabled={!canClose}
        onclick={() => run(() => onrotate(1))}
      >
        <span>{t('menu.rotate_right')}</span><kbd>{viewKeys.rotateRight.text}</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={viewKeys.rotateLeft.aria}
        disabled={!canClose}
        onclick={() => run(() => onrotate(-1))}
      >
        <span>{t('menu.rotate_left')}</span><kbd>{viewKeys.rotateLeft.text}</kbd>
      </button>
      <div role="separator"></div>
      <!-- Tema (Sistema | Claro | Oscuro, control segmentado) e Invertir páginas (interruptor). -->
      <div class="theme-row" role="group" aria-labelledby="menu-theme-label">
        <span id="menu-theme-label" class="theme-label" title={nightKeys.theme.text}>{t('menu.theme')}</span>
        {#each ['system', 'light', 'dark'] as const as value, k (value)}
          <button
            type="button"
            role="menuitemradio"
            class="segment"
            class:first={k === 0}
            aria-checked={theme === value}
            aria-keyshortcuts={value === 'system' ? undefined : nightKeys.theme.aria}
            onclick={() => ontheme(value)}
          >
            {t(`menu.theme_${value}`)}
          </button>
        {/each}
      </div>
      <button
        type="button"
        role="menuitemcheckbox"
        class="switch-item"
        aria-checked={invert}
        aria-keyshortcuts={nightKeys.invert.aria}
        onclick={oninvert}
      >
        <span>{t('menu.invert')}</span>
        <span class="switch-end">
          <kbd>{nightKeys.invert.text}</kbd>
          <span class="switch" class:on={invert} aria-hidden="true"><i></i></span>
        </span>
      </button>
      <div role="separator"></div>
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts={closeKey.aria}
        disabled={!canClose}
        onclick={() => run(onclosetab)}
      >
        <span>{t('menu.close_tab')}</span><kbd>{closeKey.text}</kbd>
      </button>
    </div>
  {/if}
</div>

<style>
  .menu-root {
    position: relative;
    display: flex;
    align-items: center;
    height: 100%;
  }
  .menu-button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text);
  }
  .menu-button:hover,
  .menu-button[aria-expanded='true'] {
    background: var(--reading);
  }
  .menu {
    position: absolute;
    top: calc(100% - 2px);
    right: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 15rem;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 6px 20px rgb(0 0 0 / 18%);
  }
  .has-submenu {
    position: relative;
    display: flex;
    flex-direction: column;
  }
  .submenu {
    top: -5px;
    right: calc(100% + 4px);
    max-width: 22rem;
  }
  [role='menuitem'] {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.5rem;
    padding: 0.4rem 0.6rem;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    white-space: nowrap;
  }
  [role='menuitem']:hover:not(:disabled),
  [role='menuitem']:focus-visible {
    background: var(--reading);
    outline: none;
  }
  [role='menuitem']:disabled {
    color: var(--text-secondary);
  }
  .recent-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  kbd,
  .chevron {
    color: var(--text-secondary);
    font: inherit;
  }
  [role='separator'] {
    height: 1px;
    margin: 4px 0;
    background: var(--border);
  }
  [role='menuitemcheckbox'] {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.5rem;
    padding: 0.4rem 0.6rem;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    white-space: nowrap;
  }
  [role='menuitemcheckbox']:hover,
  [role='menuitemcheckbox']:focus-visible {
    background: var(--reading);
    outline: none;
  }
  /* Control segmentado del tema: tres botones pegados, el elegido con el fondo de acento. */
  .theme-row {
    display: flex;
    align-items: center;
    padding: 0.3rem 0.6rem;
  }
  .theme-label {
    flex: 1;
    padding-right: 1rem;
  }
  .segment {
    padding: 0.2rem 0.55rem;
    border: 1px solid var(--border);
    border-left-width: 0;
    border-radius: 0;
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  .segment.first {
    border-left-width: 1px;
    border-radius: 4px 0 0 4px;
  }
  .segment:last-child {
    border-radius: 0 4px 4px 0;
  }
  .segment[aria-checked='true'] {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--surface);
  }
  .segment:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .switch-end {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  /* Interruptor: una pista con su botón, a la derecha cuando está activo. */
  .switch {
    position: relative;
    width: 28px;
    height: 16px;
    border-radius: 8px;
    background: var(--border);
  }
  .switch i {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--surface);
  }
  .switch.on {
    background: var(--accent);
  }
  .switch.on i {
    left: 14px;
  }
</style>
