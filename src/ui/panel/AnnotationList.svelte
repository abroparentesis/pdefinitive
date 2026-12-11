<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { AnnotationEntry } from '../../engine/engine';
  import type { SelectedAnnotation, TabAnnotations } from '../annotations/state.svelte';
  import { t } from '../i18n/i18n.svelte';

  let {
    annotations,
    onselect,
  }: {
    /** Las anotaciones de la pestaña: la lista, lo que falta por leer y la seleccionada. */
    annotations: TabAnnotations;
    /** Una entrada pulsada (o Intro): la app la lleva a la vista y la selecciona. */
    onselect: (entry: AnnotationEntry) => void;
  } = $props();

  /** Alto de cada entrada, fijo para virtualizar sin medir. */
  const ROW = 68;
  /** Entradas de más por encima y por debajo de las visibles. */
  const OVERSCAN = 3;
  /** Spec 002, «Vista Anotaciones»: nunca más de 30 elementos en el DOM. */
  const MAX_ROWS = 30;

  let list = $state<HTMLDivElement>();
  let scrollTop = $state(0);
  let height = $state(0);
  /** Entrada con el foco (índice en la lista), para moverse con las flechas. */
  let focused = $state(0);

  const entries = $derived(annotations.entries);
  const selectedIndex = $derived(indexOf(annotations.selected));
  const mounted = $derived.by(() => {
    if (entries.length === 0) return [];
    const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
    const last = Math.min(
      entries.length - 1,
      Math.ceil((scrollTop + height) / ROW) + OVERSCAN,
      first + MAX_ROWS - 1,
    );
    return Array.from({ length: last - first + 1 }, (_, k) => first + k);
  });

  onMount(() => {
    annotations.loadList();
    return () => annotations.stopList();
  });

  function indexOf(selected: SelectedAnnotation | null): number {
    if (!selected) return -1;
    return entries.findIndex((e) => e.page === selected.page && e.key === selected.key);
  }

  // La entrada de la anotación seleccionada se mantiene a la vista y toma el sitio del foco.
  $effect(() => {
    const i = selectedIndex;
    if (i < 0) return;
    focused = i;
    reveal(i);
  });

  function reveal(i: number) {
    if (!list) return;
    const top = i * ROW;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight;
    scrollTop = list.scrollTop;
  }

  async function moveFocus(i: number) {
    focused = Math.max(0, Math.min(entries.length - 1, i));
    reveal(focused);
    await tick();
    list?.querySelector<HTMLButtonElement>(`[data-entry="${focused}"]`)?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    const page = Math.max(1, Math.floor((list?.clientHeight ?? ROW) / ROW));
    const moves: Record<string, number> = {
      ArrowDown: focused + 1,
      ArrowUp: focused - 1,
      PageDown: focused + page,
      PageUp: focused - page,
      Home: 0,
      End: entries.length - 1,
    };
    if (!(event.key in moves) || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    void moveFocus(moves[event.key]);
  }

  const css = (e: AnnotationEntry) =>
    e.color ? `rgb(${e.color.r} ${e.color.g} ${e.color.b})` : 'var(--border)';
</script>

<!-- Vista Anotaciones (spec 002, «Aspecto»): una entrada por anotación, con su barra de color. Las
     teclas de marcar (1 a 5, Supr) actúan desde aquí sobre la seleccionada. -->
<div
  class="annotations"
  data-annotation-list
  role="list"
  aria-label={t('panel.annotations')}
  bind:this={list}
  bind:clientHeight={height}
  onscroll={() => (scrollTop = list!.scrollTop)}
>
  {#if entries.length === 0}
    {#if annotations.baseDone}
      <p class="empty">{t('panel.no_annotations')}</p>
    {/if}
  {:else}
    <div class="track" style:height="{entries.length * ROW}px">
      {#each mounted as index (index)}
        {@const entry = entries[index]}
        <div role="listitem" class="row" style:top="{index * ROW}px" style:height="{ROW}px">
          <button
            type="button"
            class="entry"
            class:selected={index === selectedIndex}
            data-entry={index}
            data-entry-page={entry.page + 1}
            tabindex={index === focused ? 0 : -1}
            aria-current={index === selectedIndex ? 'true' : undefined}
            onfocus={() => (focused = index)}
            onkeydown={onKeyDown}
            onclick={() => onselect(entry)}
          >
            <span class="bar" style:background={css(entry)} aria-hidden="true"></span>
            <span class="body">
              <span class="meta">
                {t('annotation.entry', { type: t(`annotation.type_${entry.subtype}`), page: entry.page + 1 })}
                {#if entry.contents !== ''}
                  {t('annotation.with_note')}
                {/if}
              </span>
              {#if entry.text !== ''}<span class="text">“{entry.text}”</span>{/if}
              {#if entry.contents !== ''}<span class="note">{entry.contents}</span>{/if}
            </span>
          </button>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .annotations {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .track {
    position: relative;
  }
  .row {
    position: absolute;
    left: 0;
    right: 0;
    box-sizing: border-box;
    padding: 2px 8px;
  }
  .entry {
    display: flex;
    gap: 8px;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    margin: 0;
    padding: 6px 8px 6px 6px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text);
    text-align: left;
  }
  .entry:hover {
    background: var(--reading);
  }
  .entry.selected {
    background: var(--reading);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .entry:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .bar {
    flex: none;
    width: 4px;
    border-radius: 2px;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .meta {
    color: var(--text-secondary);
    font-size: 0.8em;
  }
  .text,
  .note {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .note {
    color: var(--text-secondary);
  }
  .empty {
    margin: 1rem 12px;
    color: var(--text-secondary);
  }
</style>
