<script lang="ts">
  import { tick } from 'svelte';
  import { t } from './i18n/i18n.svelte';
  import { PRESETS, parsePercent, type Zoom } from './viewer/zoom';

  let {
    zoom,
    onchange,
  }: {
    zoom: Zoom;
    onchange: (zoom: Zoom) => void;
  } = $props();

  let expanded = $state(false);
  let typed = $state('');
  let invalid = $state(false);
  let root: HTMLDivElement;
  let button: HTMLButtonElement;
  let list = $state<HTMLDivElement>();

  /** Lo que muestra el botón: el porcentaje, «Ancho» o «Página» (spec, «Aspecto»). */
  const value = $derived(
    zoom.mode === 'width'
      ? t('zoom.width')
      : zoom.mode === 'page'
        ? t('zoom.page')
        : t('zoom.percent', { value: Math.round(zoom.percent) }),
  );

  const isCurrent = (z: Zoom) =>
    z.mode === zoom.mode && (z.mode !== 'percent' || (zoom.mode === 'percent' && z.percent === zoom.percent));

  async function show() {
    expanded = true;
    typed = '';
    invalid = false;
    await tick();
    list?.querySelector<HTMLButtonElement>('button[aria-current="true"], button')?.focus();
  }

  function hide(restoreFocus: boolean) {
    expanded = false;
    if (restoreFocus) button.focus();
  }

  function choose(z: Zoom) {
    hide(true);
    onchange(z);
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const percent = parsePercent(typed);
    if (percent === null) {
      invalid = true;
      return;
    }
    choose({ mode: 'percent', percent });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (event.target instanceof HTMLInputElement) return;
    const buttons = Array.from(list?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? i + 1 : i - 1;
    buttons[(next + buttons.length) % buttons.length]?.focus();
    event.preventDefault();
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (expanded && !root.contains(event.target as Node)) hide(false);
  }

  function onFocusOut(event: FocusEvent) {
    // El foco sale de la lista y del botón (tabulador): se cierra.
    if (expanded && event.relatedTarget instanceof Node && !root.contains(event.relatedTarget)) hide(false);
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<div class="zoom-root" bind:this={root} onfocusout={onFocusOut}>
  <button
    type="button"
    class="zoom-button"
    bind:this={button}
    aria-label={t('zoom.button', { value })}
    aria-haspopup="dialog"
    aria-expanded={expanded}
    onclick={() => (expanded ? hide(true) : show())}
  >
    <span>{value}</span>
    <svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true">
      <path d="M1.5 3.5l3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.4" />
    </svg>
  </button>

  {#if expanded}
    <!-- Lista no modal: se cierra al elegir, con Esc o al pulsar fuera. -->
    <div
      class="list"
      role="dialog"
      aria-label={t('zoom.label')}
      bind:this={list}
      tabindex="-1"
      onkeydown={onKeyDown}
    >
      <button
        type="button"
        class="item"
        aria-current={isCurrent({ mode: 'width' })}
        onclick={() => choose({ mode: 'width' })}
      >
        {t('zoom.fit_width')}
      </button>
      <button
        type="button"
        class="item"
        aria-current={isCurrent({ mode: 'page' })}
        onclick={() => choose({ mode: 'page' })}
      >
        {t('zoom.fit_page')}
      </button>
      <div class="separator" role="separator"></div>
      {#each PRESETS as percent (percent)}
        <button
          type="button"
          class="item"
          aria-current={isCurrent({ mode: 'percent', percent })}
          onclick={() => choose({ mode: 'percent', percent })}
        >
          {t('zoom.percent', { value: percent })}
        </button>
      {/each}
      <div class="separator" role="separator"></div>
      <form onsubmit={submit}>
        <input
          type="text"
          inputmode="decimal"
          autocomplete="off"
          aria-label={t('zoom.typed')}
          placeholder={t('zoom.range')}
          aria-invalid={invalid}
          bind:value={typed}
          oninput={() => (invalid = false)}
        />
      </form>
    </div>
  {/if}
</div>

<style>
  .zoom-root {
    position: relative;
    display: flex;
    align-items: center;
    height: 100%;
  }
  .zoom-button {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 4.5rem;
    height: 28px;
    justify-content: space-between;
    padding: 0 0.6rem;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .zoom-button:hover,
  .zoom-button[aria-expanded='true'] {
    background: var(--reading);
  }
  .list {
    position: absolute;
    top: calc(100% - 2px);
    right: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 11rem;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 6px 20px rgb(0 0 0 / 18%);
  }
  .list:focus {
    outline: none;
  }
  .item {
    padding: 0.35rem 0.6rem;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    text-align: left;
    white-space: nowrap;
  }
  .item:hover,
  .item:focus-visible {
    background: var(--reading);
    outline: none;
  }
  .item[aria-current='true'] {
    font-weight: 600;
  }
  .separator {
    height: 1px;
    margin: 4px 0;
    background: var(--border);
  }
  input {
    box-sizing: border-box;
    width: 100%;
    padding: 0.35rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--reading);
    color: var(--text);
    font: inherit;
  }
  input:focus {
    outline: 2px solid var(--accent);
    outline-offset: 0;
  }
  input[aria-invalid='true'] {
    border-color: var(--error-text);
  }
</style>
