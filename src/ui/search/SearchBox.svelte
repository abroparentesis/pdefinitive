<script lang="ts">
  import { t } from '../i18n/i18n.svelte';
  import type { KeyLabel } from '../shortcuts';

  let {
    query,
    current,
    total,
    done,
    keys,
    oninput,
    onstep,
    onclose,
  }: {
    query: string;
    /** Coincidencia actual (desde 0), o -1. */
    current: number;
    /** Coincidencias encontradas hasta ahora. */
    total: number;
    /** La búsqueda ya recorrió todo el documento. */
    done: boolean;
    keys: { find: KeyLabel; next: KeyLabel; previous: KeyLabel };
    oninput: (query: string) => void;
    onstep: (direction: 1 | -1) => void;
    /** Esc o la ×: se cierra la búsqueda y se quitan los resaltados. */
    onclose: () => void;
  } = $props();

  let input: HTMLInputElement;
  const searching = $derived(query.trim() !== '');

  /** Ctrl+F: el foco al campo, con su texto seleccionado. */
  export function focus() {
    input.focus();
    input.select();
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter y Shift+Enter recorren; Esc cierra (tabla de atajos, ámbito «search»). F3 lo atiende la app.
    if (event.key === 'Enter') {
      event.preventDefault();
      onstep(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    }
  }
</script>

<!-- Buscar (spec, «Aspecto»): campo fijo de unos 220 px; al buscar, contador, anterior, siguiente y
     cerrar dentro del mismo campo. -->
<div class="search" class:active={searching} role="search">
  <svg class="glass" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5" />
    <path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
  </svg>
  <input
    bind:this={input}
    type="search"
    value={query}
    placeholder={t('search.placeholder')}
    aria-label={t('search.label')}
    aria-keyshortcuts={keys.find.aria}
    autocomplete="off"
    spellcheck="false"
    oninput={(e) => oninput(e.currentTarget.value)}
    onkeydown={onKeyDown}
  />
  {#if searching}
    <span class="count" role="status" aria-live="polite">
      {#if total > 0}
        {t('search.count', { current: current + 1, total })}
      {:else if done}
        {t('search.none')}
      {/if}
    </span>
    <button
      type="button"
      class="icon"
      aria-label={t('search.previous')}
      title={`${t('search.previous')} (${keys.previous.text})`}
      disabled={total === 0}
      onclick={() => onstep(-1)}
    >
      <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
        <path d="M2.5 7.5L6 4l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" />
      </svg>
    </button>
    <button
      type="button"
      class="icon"
      aria-label={t('search.next')}
      title={`${t('search.next')} (${keys.next.text})`}
      disabled={total === 0}
      onclick={() => onstep(1)}
    >
      <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
        <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" />
      </svg>
    </button>
    <button
      type="button"
      class="icon"
      aria-label={t('search.close')}
      title={t('search.close')}
      onclick={onclose}
    >
      <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
        <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      </svg>
    </button>
  {/if}
</div>

<style>
  .search {
    display: flex;
    align-items: center;
    gap: 2px;
    box-sizing: border-box;
    width: 220px;
    height: 28px;
    margin: auto 0;
    padding: 0 4px 0 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text-secondary);
    flex-shrink: 0;
  }
  /* Borde de acento mientras está activo (con el foco o buscando). */
  .search:focus-within,
  .search.active {
    border-color: var(--accent);
  }
  .glass {
    flex-shrink: 0;
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 4px;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--text);
    font: inherit;
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .count {
    flex-shrink: 0;
    color: var(--text-secondary);
    font-size: 12px;
    white-space: nowrap;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text);
    flex-shrink: 0;
  }
  .icon:hover:not(:disabled) {
    background: var(--reading);
  }
  .icon:disabled {
    color: var(--text-secondary);
  }
</style>
