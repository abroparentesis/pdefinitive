<script lang="ts">
  import { rotatedSize, type DocumentId, type Engine, type Rotation, type Size } from '../../engine/engine';
  import { currentPixelRatio, watchPixelRatio } from '../viewer/pixelRatio';
  import Thumb from './Thumb.svelte';
  import { THUMB_LABEL, thumbLayout, thumbRange } from './thumbs';

  let {
    engine,
    id,
    sizes,
    rotation,
    invert = false,
    current,
    revisionOf = () => 0,
    onselect,
  }: {
    engine: Engine;
    id: DocumentId;
    sizes: Size[];
    rotation: Rotation;
    invert?: boolean;
    /** Página actual del área de lectura (desde 0): su miniatura va marcada. */
    current: number;
    /** Cambios de anotaciones de cada página (spec 002). */
    revisionOf?: (index: number) => number;
    onselect: (index: number) => void;
  } = $props();

  let list: HTMLDivElement;
  let scrollTop = $state(0);
  let height = $state(0);
  let dpr = $state(currentPixelRatio());

  const layout = $derived(thumbLayout(sizes.map((s) => rotatedSize(s, rotation))));
  const mounted = $derived.by(() => {
    const r = thumbRange(layout, scrollTop, height);
    return r ? Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k) : [];
  });

  $effect(() => watchPixelRatio((ratio) => (dpr = ratio)));

  // La miniatura de la página actual se mantiene a la vista al desplazarse por el documento.
  $effect(() => {
    const i = current;
    if (!list || i < 0 || i >= layout.tops.length) return;
    const top = layout.tops[i];
    const bottom = top + layout.heights[i] + THUMB_LABEL;
    const view = list.clientHeight;
    if (top < list.scrollTop) list.scrollTop = Math.max(0, top - 8);
    else if (bottom > list.scrollTop + view) list.scrollTop = bottom - view + 8;
  });
</script>

<div class="thumbs" bind:this={list} bind:clientHeight={height} onscroll={() => (scrollTop = list.scrollTop)}>
  <div class="track" style:height="{layout.totalHeight}px">
    {#each mounted as index (index)}
      <Thumb
        {engine}
        {id}
        {index}
        size={sizes[index]}
        {rotation}
        {invert}
        top={layout.tops[index]}
        width={layout.widths[index]}
        height={layout.heights[index]}
        {dpr}
        current={index === current}
        revision={revisionOf(index)}
        {onselect}
      />
    {/each}
  </div>
</div>

<style>
  .thumbs {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .track {
    position: relative;
  }
</style>
