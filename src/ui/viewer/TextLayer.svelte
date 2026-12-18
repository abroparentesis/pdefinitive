<script lang="ts" module>
  /** Ancho de cada texto a 100 px: el lienzo de medir es uno para toda la app. */
  let measurer: CanvasRenderingContext2D | null = null;
  const FONT = 'sans-serif';

  function naturalWidth(text: string): number {
    measurer ??= document.createElement('canvas').getContext('2d');
    if (!measurer) return text.length * 50;
    measurer.font = `100px ${FONT}`;
    return measurer.measureText(text).width || 1;
  }
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import type { DocumentId, Rotation, TextRun } from '../../engine/engine';
  import { nextSerial, noteMount } from './mounts';
  import { layerTransform } from './selection';

  let {
    runs,
    doc,
    index,
    width,
    height,
    rotation,
  }: {
    runs: TextRun[];
    /** Documento del motor (solo para el gancho de pruebas). */
    doc: DocumentId;
    /** Página (desde 0). */
    index: number;
    /** Caja de la página mostrada, en px CSS. */
    width: number;
    height: number;
    rotation: Rotation;
  } = $props();

  // La capa va en el espacio de la página sin girar y se gira entera: el texto sigue el giro.
  const upright = $derived(rotation % 180 === 0);
  const w0 = $derived(upright ? width : height);
  const h0 = $derived(upright ? height : width);
  const natural = $derived(runs.map((r) => naturalWidth(r.text)));

  // Gancho de pruebas (D-03): cada montaje de la capa, con su página y su número de instancia.
  const serial = nextSerial();
  onMount(() => {
    const event = { what: 'text-layer' as const, doc, page: index, serial };
    noteMount({ ...event, mounted: true, detail: `${runs.length} trozos` });
    return () => noteMount({ ...event, mounted: false });
  });
</script>

<!-- Capa de texto (F-05): un trozo transparente por cada `TextRun`, del tamaño de su caja, para que la
     selección nativa del navegador caiga sobre el texto pintado. -->
<div
  class="text-layer"
  data-text-layer={index + 1}
  style:width="{w0}px"
  style:height="{h0}px"
  style:transform={layerTransform(rotation, w0, h0)}
>
  {#each runs as run, k (k)}
    {@const size = Math.max(1, (run.area.bottom - run.area.top) * h0)}
    {@const box = (run.area.right - run.area.left) * w0}
    <!-- Caracteres de PDFium del trozo y su esquina en la página: la selección se traduce a ellos
         para crear una marca (spec 002, F-09). -->
    <span
      data-run-page={index}
      data-run-start={run.start}
      data-run-count={run.count}
      data-run-top={run.area.top}
      data-run-left={run.area.left}
      data-newline={run.newline ? '' : undefined}
      style:left="{run.area.left * 100}%"
      style:top="{run.area.top * 100}%"
      style:font-size="{size}px"
      style:transform="scaleX({box / ((natural[k] * size) / 100)})"
    >
      {run.text}
    </span>
  {/each}
</div>

<style>
  .text-layer {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 4;
    transform-origin: 0 0;
    font-family: sans-serif;
    line-height: 1;
  }
  /* Texto transparente: lo que se ve es el lienzo. La selección, azul translúcido (spec, «Aspecto»). */
  span {
    position: absolute;
    color: transparent;
    white-space: pre;
    transform-origin: 0 0;
    cursor: text;
  }
  span::selection {
    background: var(--selection);
    color: transparent;
  }
</style>
