<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    EngineError,
    type Annotation,
    type AnnotationKey,
    type DocumentId,
    type Engine,
    type LinkTarget,
    type PageLink,
    type RenderedPage,
    type Rotation,
    type TextRun,
  } from '../../engine/engine';
  import { externalUrl } from '../../platform/external';
  import { t } from '../i18n/i18n.svelte';
  import type { Resolution } from './layout';
  import { rotateArea } from './rotation';
  import { nextSerial, noteMount } from './mounts';
  import TextLayer from './TextLayer.svelte';
  import TileView from './Tile.svelte';
  import type { Tile } from './tiles';
  import type { PageMatch } from '../search/search';

  let {
    engine,
    id,
    index,
    rotation = 0,
    top,
    left,
    width,
    height,
    scale,
    lowScale,
    resolution,
    tiled = false,
    tileScale = 0,
    tiles = [],
    dpr = 1,
    invert = false,
    matches = [],
    revision = 0,
    selectedKey = null,
    onpainted,
    onlink,
    onannotations,
  }: {
    engine: Engine;
    id: DocumentId;
    index: number;
    /** Giro de la vista (F-02). */
    rotation?: Rotation;
    /** Caja en px CSS, alineada a píxel de dispositivo (layout.ts). */
    top: number;
    left: number;
    width: number;
    height: number;
    /** Píxeles de dispositivo por punto PDF, a resolución completa (con el tope de la base). */
    scale: number;
    /** Lo mismo, a baja resolución (como mucho 1 MP). */
    lowScale: number;
    /** Lo que debe guardar el lienzo (layout.ts, `resolutionFor`). */
    resolution: Resolution;
    /** La escala de pantalla pasa del tope de la base: encima van teselas (tiles.ts). */
    tiled?: boolean;
    /** Escala de pantalla, sin tope: la de las teselas. */
    tileScale?: number;
    tiles?: Tile[];
    dpr?: number;
    /** Modo noche (F-08): la página con los colores invertidos. */
    invert?: boolean;
    matches?: PageMatch[];
    /** Cambios de anotaciones de la página (spec 002): al cambiar, se pinta de nuevo (también sus
     *  teselas) y se leen otra vez sus anotaciones. */
    revision?: number;
    /** Identidad de la anotación seleccionada si es de esta página: lleva el contorno de acento. */
    selectedKey?: AnnotationKey | null;
    onpainted?: (index: number) => void;
    onlink?: (target: LinkTarget) => void;
    /** Las anotaciones editables de la página, cada vez que se leen (para seleccionarlas). */
    onannotations?: (index: number, list: Annotation[]) => void;
  } = $props();

  // Gancho de pruebas (D-03): cada montaje de la página.
  const serial = nextSerial();
  onMount(() => {
    const event = { what: 'page' as const, doc: id, page: index, serial };
    noteMount({ ...event, mounted: true });
    return () => noteMount({ ...event, mounted: false });
  });

  let canvasEl: HTMLCanvasElement | undefined;
  let status = $state<'pending' | 'painted' | 'error'>('pending');
  /** Lo que guarda el lienzo ahora, y a qué escala y con qué giro. */
  let held = $state<Resolution>('none');
  let heldScale = 0;
  let heldRotation: Rotation = 0;
  let heldInvert = false;
  let heldRevision = 0;
  /** El lienzo ya tiene la página invertida (los tests de CA13 esperan a esto para leer un píxel). */
  let shownInverted = $state(false);

  function draw(canvas: HTMLCanvasElement, page: RenderedPage) {
    // El lienzo mide lo que el mapa de bits: con la caja de layout.ts, CSS × devicePixelRatio, y el
    // navegador lo pinta 1:1.
    canvas.width = page.width;
    canvas.height = page.height;
    // Un solo paso (ADR-007): los píxeles del Worker, sin copiar, entran con putImageData, que los
    // sube directamente al lienzo. Con `bitmaprenderer` o drawImage, Chromium sube cada página por
    // la caché de imágenes de la GPU (unos 250 MB que no suelta hasta 30 s después de parar): al
    // recorrer el PDF de 1.005 páginas con devicePixelRatio 1,25, pico de 662–664 MB frente a unos
    // 400 MB así (RNF-03).
    const pixels = new ImageData(new Uint8ClampedArray(page.pixels), page.width, page.height);
    canvas.getContext('2d')?.putImageData(pixels, 0, 0);
    // putImageData ya los ha copiado: el búfer vuelve al Worker para la página siguiente.
    engine.recycle(page.pixels);
  }

  /** Suelta ya los píxeles del lienzo, sin esperar al recolector: lienzo a 0×0. */
  function clear(canvas: HTMLCanvasElement) {
    canvas.width = 0;
    canvas.height = 0;
  }

  // Pinta a la resolución pedida (tasks.md, «Pintado a zum alto»), y vuelve a pintar si cambia la
  // escala (zum, otra pantalla) o el giro. Mientras llega el nuevo mapa de bits, se ve el anterior.
  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    const want = resolution;
    const target = want === 'full' ? scale : lowScale;
    const turn = rotation;
    const inverted = invert;
    const rev = revision;
    const has = untrack(() => held);
    if (want === 'none') {
      // En reposo, lo que no se ve suelta sus píxeles.
      clear(canvas);
      heldScale = 0;
      held = 'none';
      if (untrack(() => status) === 'painted') status = 'pending';
      return;
    }
    // La baja resolución solo sirve para rebajar una página que tenía la completa; sin nada, se queda
    // sin nada hasta que haga falta verla. Con teselas sí se pinta: es la base que queda bajo ellas en
    // reposo, y nunca se ve en blanco una tesela que falte.
    if (want === 'low' && has !== 'full' && !tiled) return;
    if (
      has === want &&
      heldScale === target &&
      heldRotation === turn &&
      heldInvert === inverted &&
      heldRevision === rev
    )
      return;
    const controller = new AbortController();
    // Con teselas, la base ampliada solo cubre lo que aún no tiene tesela: va después de ellas.
    const priority = want === 'full' && !untrack(() => tiled) ? 'high' : 'low';
    engine
      .render(id, index, target, { signal: controller.signal, priority, rotation: turn, invert: inverted })
      .then(
        (rendered) => {
          // Llegó tarde (página desmontada o pintado cancelado): los píxeles vuelven al Worker.
          if (controller.signal.aborted) return engine.recycle(rendered.pixels);
          draw(canvas, rendered);
          heldScale = target;
          heldRotation = turn;
          heldInvert = inverted;
          heldRevision = rev;
          shownInverted = inverted;
          held = want;
          status = 'painted';
          if (want === 'full') {
            onpainted?.(index);
            // Gancho de pruebas (D-03): con la revisión, la prueba sabe cuándo está en reposo.
            noteMount({ what: 'paint', mounted: false, doc: id, page: index, serial, detail: `r${rev}` });
          }
        },
        (error: unknown) => {
          if (controller.signal.aborted || (error instanceof EngineError && error.code === 'cancelled'))
            return;
          status = 'error';
        },
      );
    return () => controller.abort();
  });

  // Al desmontar, el lienzo se vacía.
  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    return () => clear(canvas);
  });

  // Enlaces de la página (F-03): se leen al montarla. Los que no son ir a un destino ni una URI
  // admitida no tienen elemento: no se pueden pulsar.
  // Sin proxy: el destino de un enlace va al Worker, y postMessage no clona un Proxy.
  let links = $state.raw<PageLink[]>([]);
  $effect(() => {
    const controller = new AbortController();
    engine.links(id, index, controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) links = list.filter(usable);
      },
      () => {
        // Sin enlaces legibles, la página se ve igual.
      },
    );
    return () => controller.abort();
  });

  // Texto de la página (F-05), cuando ya está pintada: no retrasa el pintado de la primera.
  let runs = $state.raw<TextRun[]>([]);
  const wantsText = $derived(status === 'painted');
  $effect(() => {
    if (!wantsText) return;
    const controller = new AbortController();
    engine.textRuns(id, index, controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) runs = list;
      },
      () => {
        // Sin texto legible, la página se ve igual y no se selecciona.
      },
    );
    return () => controller.abort();
  });

  // Anotaciones editables de la página (spec 002), cuando ya está pintada y tras cada cambio: con
  // ellas se selecciona una con un clic y se dibuja el contorno de la seleccionada.
  let annotations = $state.raw<Annotation[]>([]);
  $effect(() => {
    if (!wantsText) return;
    void revision;
    const controller = new AbortController();
    engine.annotations(id, index, controller.signal).then(
      (list) => {
        if (controller.signal.aborted) return;
        annotations = list.filter((a) => a.editable);
        onannotations?.(index, annotations);
      },
      () => {
        // Sin anotaciones legibles, la página se ve igual y no se selecciona ninguna.
      },
    );
    return () => controller.abort();
  });

  /** Caja de la anotación seleccionada en la página girada: la unión de sus cajas. */
  const outline = $derived.by(() => {
    if (selectedKey === null) return null;
    const annotation = annotations.find((a) => a.key === selectedKey);
    if (!annotation || annotation.areas.length === 0) return null;
    const boxes = annotation.areas.map((a) => rotateArea(a, rotation));
    return {
      left: Math.min(...boxes.map((b) => b.left)),
      top: Math.min(...boxes.map((b) => b.top)),
      right: Math.max(...boxes.map((b) => b.right)),
      bottom: Math.max(...boxes.map((b) => b.bottom)),
    };
  });

  function usable(link: PageLink): boolean {
    if (link.target.kind === 'internal') return true;
    return link.target.kind === 'uri' && externalUrl(link.target.uri) !== null;
  }

  function linkLabel(target: LinkTarget): string {
    if (target.kind === 'internal') return t('link.internal', { number: target.dest.page + 1 });
    return t('link.external', { url: target.kind === 'uri' ? (externalUrl(target.uri) ?? '') : '' });
  }
</script>

<div
  class="page"
  data-page={index + 1}
  data-state={status}
  data-resolution={held}
  data-tile-scale={tiled ? tileScale : undefined}
  data-inverted={held !== 'none' && shownInverted ? '' : undefined}
  class:inverted={invert}
  style:top="{top}px"
  style:left="{left}px"
  style:width="{width}px"
  style:height="{height}px"
  role="group"
  aria-label={t('page.label', { number: index + 1 })}
>
  <canvas bind:this={canvasEl} class="base" aria-hidden="true"></canvas>
  {#if tiled}
    {#each tiles as tile (`${tileScale}:${rotation}:${invert}:${tile.key}`)}
      <TileView {engine} {id} {index} {tile} scale={tileScale} {rotation} {dpr} {invert} {revision} />
    {/each}
  {/if}
  <!-- Resaltados de la búsqueda: capas de un solo color, translúcidas, sin pintar sobre el lienzo. -->
  {#each matches as match, m (m)}
    {#each match.areas as area, a (a)}
      {@const box = rotateArea(area, rotation)}
      <div
        class="match"
        class:current={match.current}
        data-match={match.current ? 'current' : ''}
        style:left="{box.left * 100}%"
        style:top="{box.top * 100}%"
        style:width="{(box.right - box.left) * 100}%"
        style:height="{(box.bottom - box.top) * 100}%"
      ></div>
    {/each}
  {/each}
  {#if outline}
    <!-- Contorno de la anotación seleccionada (spec 002, «Aspecto»): un solo elemento, del tamaño de
         la anotación, para no sumar capas (001, «Pintado a zum alto»). -->
    <div
      class="annotation-outline"
      data-selected-annotation={selectedKey}
      style:left="{outline.left * 100}%"
      style:top="{outline.top * 100}%"
      style:width="{(outline.right - outline.left) * 100}%"
      style:height="{(outline.bottom - outline.top) * 100}%"
    ></div>
  {/if}
  {#if runs.length > 0}
    <TextLayer {runs} doc={id} {index} {width} {height} {rotation} />
  {/if}
  {#each links as link, k (k)}
    {@const box = rotateArea(link.area, rotation)}
    <button
      type="button"
      class="link"
      style:left="{box.left * 100}%"
      style:top="{box.top * 100}%"
      style:width="{(box.right - box.left) * 100}%"
      style:height="{(box.bottom - box.top) * 100}%"
      aria-label={linkLabel(link.target)}
      onclick={() => onlink?.(link.target)}
    ></button>
  {/each}
  {#if status === 'error'}
    <p class="failure">{t('error.page', { number: index + 1 })}</p>
  {/if}
</div>

<style>
  .page {
    position: absolute;
    /* Sin transform para centrar: con anchos impares dejaba la página en medio píxel. */
  }
  /* El borde fino (::before, 1 px por fuera) y el fondo blanco (::after) son capas de un solo
     color, que el compositor pinta sin teselas. Con `outline` y `background` en la propia página,
     el contorno se pintaba encima del lienzo (que va en su capa) y obligaba a una capa de teselas
     del tamaño de la página, y el fondo y el borde llenaban de teselas el área desplazable: con
     escala 2 y ventana de 2.880 × 1.800 px, unos 200 MB más en reposo (RNF-03). Sin box-shadow:
     en WebKit repintar las sombras al desplazar triplica el coste de cada cuadro (49 ms frente a
     16 ms, medido en H0). */
  .page::before,
  .page::after {
    content: '';
    position: absolute;
    z-index: 0;
    will-change: transform;
  }
  .page::before {
    inset: -1px;
    background: rgb(0 0 0 / 25%);
  }
  .page::after {
    inset: 0;
    background: #fff;
  }
  /* Invertida (F-08), el fondo que se ve mientras llega el mapa de bits es negro, no blanco. */
  .page.inverted::after {
    background: #000;
  }
  .base {
    position: relative;
    z-index: 1;
    display: block;
    width: 100%;
    height: 100%;
  }
  /* Resaltado de la búsqueda (spec, «Aspecto»): naranja la actual y amarillo las demás, translúcidos
     para que el texto siga a la vista. Cada uno es una capa de un solo color (como el borde y el fondo
     de la página): pintarlos en la capa del texto obligaría a teselas del tamaño de la página. */
  .match {
    position: absolute;
    z-index: 3;
    background: color-mix(in srgb, var(--search-match) 55%, transparent);
    pointer-events: none;
    will-change: transform;
  }
  .match.current {
    background: color-mix(in srgb, var(--search-current) 65%, transparent);
  }
  /* Contorno de acento de la anotación seleccionada, 2 px por fuera, sin tapar el texto. */
  .annotation-outline {
    position: absolute;
    z-index: 3;
    margin: -3px 0 0 -3px;
    padding: 1px;
    border: 2px solid var(--accent);
    border-radius: 2px;
    pointer-events: none;
    will-change: transform;
  }
  /* Zona pulsable de un enlace: transparente, encima de la página, las teselas y el texto. */
  .link {
    position: absolute;
    z-index: 5;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
  }
  .link:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .failure {
    position: absolute;
    z-index: 1;
    inset: 0;
    margin: auto;
    height: fit-content;
    text-align: center;
  }
</style>
