<script lang="ts">
  import { EngineError, type DocumentId, type Engine, type Rotation } from '../../engine/engine';
  import type { Tile } from './tiles';

  let {
    engine,
    id,
    index,
    tile,
    scale,
    rotation,
    dpr,
    invert = false,
    revision = 0,
  }: {
    engine: Engine;
    id: DocumentId;
    index: number;
    /** Región del mapa de bits de la página a escala de pantalla, en px de dispositivo (tiles.ts). */
    tile: Tile;
    /** Píxeles de dispositivo por punto: zum × devicePixelRatio, sin tope. */
    scale: number;
    rotation: Rotation;
    dpr: number;
    /** Modo noche (F-08): la página la monta de nuevo si cambia. */
    invert?: boolean;
    /** Cambios de anotaciones de la página (spec 002): se pinta de nuevo, sin quitar la anterior
     *  mientras llega la nueva. */
    revision?: number;
  } = $props();

  let canvasEl: HTMLCanvasElement | undefined;
  let painted = $state(false);

  // Cada tesela se pinta una vez: si cambia la escala o el giro, la página la monta de nuevo con
  // otra clave. El lienzo no ocupa memoria hasta que llegan sus píxeles. Si cambia una anotación de
  // la página, se pinta otra vez en el mismo lienzo.
  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    void revision;
    const controller = new AbortController();
    const { x, y, width, height } = tile;
    engine
      .render(id, index, scale, {
        signal: controller.signal,
        // Las de la zona visible, antes que la base ampliada y que las del margen.
        priority: tile.visible ? 'high' : 'low',
        rotation,
        clip: { x, y, width, height },
        invert,
      })
      .then(
        (rendered) => {
          if (controller.signal.aborted) return engine.recycle(rendered.pixels);
          canvas.width = rendered.width;
          canvas.height = rendered.height;
          const pixels = new ImageData(
            new Uint8ClampedArray(rendered.pixels),
            rendered.width,
            rendered.height,
          );
          canvas.getContext('2d')?.putImageData(pixels, 0, 0);
          engine.recycle(rendered.pixels);
          painted = true;
        },
        (error: unknown) => {
          if (controller.signal.aborted || (error instanceof EngineError && error.code === 'cancelled'))
            return;
          // Sin tesela se sigue viendo la base ampliada.
        },
      );
    return () => controller.abort();
  });

  // Al desmontar, suelta ya los píxeles, sin esperar al recolector.
  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    return () => {
      canvas.width = 0;
      canvas.height = 0;
    };
  });
</script>

<!-- En píxel de dispositivo entero: la caja de la página lo está (layout.ts) y la tesela empieza en
     un múltiplo entero de px de dispositivo. -->
<canvas
  bind:this={canvasEl}
  width="0"
  height="0"
  class="tile"
  aria-hidden="true"
  data-tile="{tile.x},{tile.y},{tile.width},{tile.height}"
  data-state={painted ? 'painted' : 'pending'}
  style:left="{tile.x / dpr}px"
  style:top="{tile.y / dpr}px"
  style:width="{tile.width / dpr}px"
  style:height="{tile.height / dpr}px"
  style:visibility={painted ? 'visible' : 'hidden'}
></canvas>

<style>
  .tile {
    position: absolute;
    z-index: 2;
    display: block;
  }
</style>
