<script module lang="ts">
  export type PanelView = 'thumbnails' | 'outline' | 'annotations';
</script>

<script lang="ts">
  import type { AnnotationEntry, DocumentId, Engine, OutlineItem, Rotation, Size } from '../../engine/engine';
  import type { TabAnnotations } from '../annotations/state.svelte';
  import { t } from '../i18n/i18n.svelte';
  import AnnotationList from './AnnotationList.svelte';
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
    annotations,
    onpage,
    onbookmark,
    onannotation,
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
    /** Las anotaciones de la pestaña (spec 002): la vista Anotaciones y lo que repintan. */
    annotations: TabAnnotations;
    onpage: (index: number) => void;
    onbookmark: (item: OutlineItem) => void;
    onannotation: (entry: AnnotationEntry) => void;
  } = $props();
</script>

<!-- Panel lateral (spec, «Aspecto»): unos 232 px, con el conmutador Miniaturas | Índice | Anotaciones
     arriba (spec 002). -->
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
    <label class:checked={view === 'annotations'}>
      <input type="radio" name="panel-view" value="annotations" bind:group={view} />
      <span>{t('panel.annotations')}</span>
    </label>
  </div>
  {#if view === 'thumbnails'}
    <Thumbnails
      {engine}
      {id}
      {sizes}
      {rotation}
      {invert}
      {current}
      revisionOf={(index) => annotations.revision(index)}
      onselect={onpage}
    />
  {:else if view === 'outline'}
    <Outline {engine} {id} onselect={onbookmark} />
  {:else}
    <!-- Una lista por pestaña: su lectura por tramos y su desplazamiento son de su documento. -->
    {#key annotations}
      <AnnotationList {annotations} onselect={onannotation} />
    {/key}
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
  /* Tres vistas en 232 px: cada una toma lo que pide su texto y el resto se reparte. */
  .switch label {
    position: relative;
    flex: 1 1 auto;
    padding: 0.25rem 0.25rem;
    font-size: 12px;
    white-space: nowrap;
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
