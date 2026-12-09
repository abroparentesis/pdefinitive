<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import type { DocumentId, Engine, OutlineItem } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';
  import OutlineNode from './OutlineNode.svelte';

  let {
    engine,
    id,
    onselect,
  }: {
    engine: Engine;
    id: DocumentId;
    /** Un marcador pulsado: la app lo lleva a su destino (si no tiene, no hace nada). */
    onselect: (item: OutlineItem) => void;
  } = $props();

  let items = $state.raw<OutlineItem[] | null>(null);
  /** Marcadores desplegados: plegados al principio. */
  const expanded = new SvelteSet<string>();
  let focused = $state('0');
  let tree = $state<HTMLUListElement>();

  $effect(() => {
    const doc = id;
    let stale = false;
    items = null;
    expanded.clear();
    focused = '0';
    engine.outline(doc).then(
      (list) => {
        if (!stale) items = list;
      },
      () => {
        if (!stale) items = [];
      },
    );
    return () => {
      stale = true;
    };
  });

  function toggle(path: string) {
    if (expanded.has(path)) expanded.delete(path);
    else expanded.add(path);
  }

  /** Navegación del árbol con las flechas (patrón «tree» de ARIA, simplificado). */
  function onKeyDown(event: KeyboardEvent) {
    const titles = Array.from(tree?.querySelectorAll<HTMLButtonElement>('button[data-outline]') ?? []);
    const i = titles.findIndex((b) => b.dataset.outline === focused);
    const path = focused;
    const item = itemAt(path);
    const go = (k: number) => titles[Math.max(0, Math.min(titles.length - 1, k))]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        go(i + 1);
        break;
      case 'ArrowUp':
        go(i - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(titles.length - 1);
        break;
      case 'ArrowRight':
        if (item && item.children.length > 0 && !expanded.has(path)) expanded.add(path);
        else if (item && item.children.length > 0) go(i + 1);
        break;
      case 'ArrowLeft':
        if (expanded.has(path)) expanded.delete(path);
        else if (path.includes('.')) {
          const parent = path.slice(0, path.lastIndexOf('.'));
          titles.find((b) => b.dataset.outline === parent)?.focus();
        }
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  function itemAt(path: string): OutlineItem | null {
    let list = items ?? [];
    let found: OutlineItem | null = null;
    for (const k of path.split('.').map(Number)) {
      found = list[k] ?? null;
      if (!found) return null;
      list = found.children;
    }
    return found;
  }
</script>

<div class="outline">
  {#if items === null}
    <!-- Leyendo el índice. -->
  {:else if items.length === 0}
    <p class="empty">{t('panel.no_outline')}</p>
  {:else}
    <ul class="tree" role="tree" aria-label={t('panel.outline')} bind:this={tree} onkeydown={onKeyDown}>
      {#each items as item, k (k)}
        <OutlineNode
          {item}
          path={String(k)}
          level={1}
          {expanded}
          {focused}
          ontoggle={toggle}
          {onselect}
          onfocus={(p) => (focused = p)}
        />
      {/each}
    </ul>
  {/if}
</div>

<style>
  .outline {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 6px 6px 12px;
  }
  .tree {
    margin: 0;
    padding: 0;
  }
  .empty {
    margin: 1rem 0.5rem;
    color: var(--text-secondary);
  }
</style>
