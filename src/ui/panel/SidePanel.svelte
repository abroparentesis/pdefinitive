<script module lang="ts">
  export type PanelView = 'thumbnails' | 'outline';
</script>

<script lang="ts">
  import type { DocumentId, Engine, OutlineItem, Rotation, Size } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';
  import Outline from './Outline.svelte';
  import Thumbnails from './Thumbnails.svelte';

  let {
    engine,
    id,
    sizes,
    rotation,
    invert = false,
    current,
    view = $bindable(),
    onpage,
    onbookmark,
  }: {
    engine: Engine;
    id: DocumentId;
    sizes: Size[];
    rotation: Rotation;
    /** Modo noche (F-08): las miniaturas, invertidas como las páginas. */
    invert?: boolean;
    current: number;
    /** Vista del panel: la de la app, no la de cada documento (spec, F-03). */
    view: PanelView;
    onpage: (index: number) => void;
    onbookmark: (item: OutlineItem) => void;
  } = $props();
</script>

<!-- Panel lateral (spec, «Aspecto»): unos 232 px, con el conmutador Miniaturas | Índice arriba. -->
<aside class="panel" aria-label={t('panel.label')}>
  <div class="switch" role="radiogroup" aria-label={t('panel.view')}>
    <label class:checked={view === 'thumbnails'}>
      <input type="radio" name="panel-view" value="thumbnails" bind:group={view} />
      <span>{t('panel.thumbnails')}</span>
    </label>
    <label class:checked={view === 'outline'}>
      <input type="radio" name="panel-view" value="outline" bind:group={view} />
      <span>{t('panel.outline')}</span>
    </label>
  </div>
  {#if view === 'thumbnails'}
    <Thumbnails {engine} {id} {sizes} {rotation} {invert} {current} onselect={onpage} />
  {:else}
    <Outline {engine} {id} onselect={onbookmark} />
  {/if}
</aside>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    width: 232px;
    flex: none;
    border-right: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
  }
  .switch {
    display: flex;
    margin: 10px 12px 6px;
    padding: 2px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--reading);
  }
  .switch label {
    position: relative;
    flex: 1;
    padding: 0.25rem 0;
    border-radius: 4px;
    color: var(--text-secondary);
    text-align: center;
  }
  .switch label.checked {
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 0 0 1px var(--border);
  }
  /* El botón de radio, invisible pero enfocable y operable con el teclado. */
  .switch input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
  }
  .switch label:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
</style>
