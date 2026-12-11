<script lang="ts">
  import {
    EngineError,
    rotatedSize,
    type DocumentId,
    type Engine,
    type Rotation,
    type Size,
  } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';

  let {
    engine,
    id,
    index,
    size,
    rotation,
    invert = false,
    top,
    width,
    height,
    dpr,
    current,
    revision = 0,
    onselect,
  }: {
    engine: Engine;
    id: DocumentId;
    index: number;
    /** Tamaño de la página en puntos, sin el giro de la vista. */
    size: Size;
    rotation: Rotation;
    invert?: boolean;
    /** Caja de la miniatura en px CSS (thumbs.ts). */
    top: number;
    width: number;
    height: number;
    dpr: number;
    current: boolean;
    /** Cambios de anotaciones de la página (spec 002): al cambiar, se pinta de nuevo. */
    revision?: number;
    onselect: (index: number) => void;
  } = $props();

  let canvasEl: HTMLCanvasElement | undefined;
  let painted = $state(false);

  // Una imagen pequeña de la página, después de las páginas del área de lectura (prioridad baja).
  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    const shown = rotatedSize(size, rotation);
    const scale = (width / shown.width) * dpr;
    void revision; // se pinta de nuevo al cambiar una anotación; se ve la anterior mientras llega
    const controller = new AbortController();
    painted = false;
    engine.render(id, index, scale, { signal: controller.signal, priority: 'low', rotation, invert }).then(
      (rendered) => {
        if (controller.signal.aborted) return engine.recycle(rendered.pixels);
        canvas.width = rendered.width;
        canvas.height = rendered.height;
        const pixels = new ImageData(new Uint8ClampedArray(rendered.pixels), rendered.width, rendered.height);
        canvas.getContext('2d')?.putImageData(pixels, 0, 0);
        engine.recycle(rendered.pixels);
        painted = true;
      },
      (error: unknown) => {
        if (controller.signal.aborted || (error instanceof EngineError && error.code === 'cancelled')) return;
      },
    );
    return () => controller.abort();
  });

  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    return () => {
      canvas.width = 0;
      canvas.height = 0;
    };
  });
</script>

<button
  type="button"
  class="thumb"
  class:current
  data-thumb={index + 1}
  aria-current={current ? 'page' : undefined}
  aria-label={t('panel.thumb', { number: index + 1 })}
  style:top="{top}px"
  onclick={() => onselect(index)}
>
  <span class="image" style:width="{width}px" style:height="{height}px">
    <canvas bind:this={canvasEl} width="0" height="0" data-state={painted ? 'painted' : 'pending'}></canvas>
  </span>
  <span class="number" aria-hidden="true">{index + 1}</span>
</button>

<style>
  .thumb {
    position: absolute;
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-secondary);
  }
  /* Como las páginas (Page.svelte): el borde (::before, por fuera) y el fondo blanco (::after) son
     capas de un solo color, por debajo del lienzo, que el compositor pinta sin teselas. Con `outline`
     y `background` en la caja, el contorno se pintaba encima del lienzo (que va en su capa) y cada
     miniatura sumaba otra capa con teselas (RNF-03; medida en changelog.md). Nada se pinta encima del
     lienzo: la marca de la actual y la del foco son ese mismo borde, más grueso y de acento. */
  .image {
    position: relative;
    display: block;
  }
  .image::before,
  .image::after {
    content: '';
    position: absolute;
    z-index: 0;
    will-change: transform;
  }
  .image::before {
    inset: -1px;
    background: var(--border);
  }
  .image::after {
    inset: 0;
    background: #fff;
  }
  .current .image::before {
    inset: -2px;
    background: var(--accent);
  }
  .thumb:focus-visible .image::before {
    inset: -4px;
    background: var(--accent);
  }
  .thumb:focus-visible {
    outline: none;
  }
  canvas {
    position: relative;
    z-index: 1;
    display: block;
    width: 100%;
    height: 100%;
  }
  .number {
    font-size: 0.85rem;
    line-height: 18px;
    font-variant-numeric: tabular-nums;
  }
  .current .number {
    color: var(--accent);
    font-weight: 600;
  }
</style>
