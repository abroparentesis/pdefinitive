<script lang="ts">
  import type { OutlineItem } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';
  import Self from './OutlineNode.svelte';

  let {
    item,
    path,
    level,
    expanded,
    focused,
    ontoggle,
    onselect,
    onfocus,
  }: {
    item: OutlineItem;
    /** Posición en el árbol («0.2.1»): identifica el marcador. */
    path: string;
    level: number;
    expanded: ReadonlySet<string>;
    /** El marcador con el foco del árbol (un solo elemento enfocable con el tabulador). */
    focused: string;
    ontoggle: (path: string) => void;
    onselect: (item: OutlineItem) => void;
    onfocus: (path: string) => void;
  } = $props();

  const open = $derived(expanded.has(path));
  const hasChildren = $derived(item.children.length > 0);
  const title = $derived(item.title.trim() || t('panel.untitled'));
</script>

<li
  role="treeitem"
  aria-label={title}
  aria-level={level}
  aria-expanded={hasChildren ? open : undefined}
  aria-selected="false"
>
  <div class="row" style:padding-left="{(level - 1) * 14}px">
    {#if hasChildren}
      <button
        type="button"
        class="toggle"
        tabindex="-1"
        aria-label={t(open ? 'panel.collapse' : 'panel.expand')}
        onclick={() => ontoggle(path)}
      >
        <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true" class:open>
          <path d="M3.5 1.5l3.5 3.5-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.4" />
        </svg>
      </button>
    {:else}
      <span class="spacer"></span>
    {/if}
    <button
      type="button"
      class="title"
      data-outline={path}
      tabindex={focused === path ? 0 : -1}
      onfocus={() => onfocus(path)}
      onclick={() => onselect(item)}
    >
      {title}
    </button>
  </div>
  {#if hasChildren && open}
    <ul role="group">
      {#each item.children as child, k (k)}
        <Self
          item={child}
          path="{path}.{k}"
          level={level + 1}
          {expanded}
          {focused}
          {ontoggle}
          {onselect}
          {onfocus}
        />
      {/each}
    </ul>
  {/if}
</li>

<style>
  li {
    list-style: none;
  }
  ul {
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .toggle,
  .spacer {
    flex: none;
    display: grid;
    place-items: center;
    width: 20px;
    height: 24px;
  }
  .toggle {
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
  }
  .toggle svg {
    transition: transform 0.1s;
  }
  .toggle svg.open {
    transform: rotate(90deg);
  }
  .title {
    flex: 1;
    min-width: 0;
    padding: 0.25rem 0.4rem;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text);
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title:hover,
  .toggle:hover {
    background: var(--reading);
  }
  .title:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
</style>
