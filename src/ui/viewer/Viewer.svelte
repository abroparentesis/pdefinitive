<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    rotatedSize,
    type DocumentId,
    type Engine,
    type LinkTarget,
    type Place as EnginePlace,
    type Rotation,
    type SearchMatch,
    type Size,
  } from '../../engine/engine';
  import { t } from '../i18n/i18n.svelte';
  import { matchesByPage, type PageMatch } from '../search/search';
  import {
    REST_MS,
    SUSTAINED_SCROLL_MS,
    computeLayout,
    lowScale,
    mountedPages,
    positionAt,
    resolutionFor,
    scrollTopFor,
    visiblePages,
    type Layout,
  } from './layout';
  import Page from './Page.svelte';
  import { currentPixelRatio, watchPixelRatio } from './pixelRatio';
  import { rotateArea, rotatePoint } from './rotation';
  import { joinPieces, sliceOf, type Piece } from './selection';
  import { TILE_DELAY_MS, TILE_STILL_FRAMES, needsTiles, planTiles, type Tile } from './tiles';
  import {
    MAX_PERCENT,
    MIN_PERCENT,
    anchoredScroll,
    isPinchWheel,
    percentOf,
    pinchWheelZoom,
    stepZoom,
    wheelZoom,
    zoomScale,
    zoomScrollBase,
    type Zoom,
  } from './zoom';

  type Place = { page: number; offset: number };

  let {
    engine,
    id,
    name,
    sizes,
    zoom,
    rotation = 0,
    initial = null,
    autofocus = false,
    invert = false,
    matches = [],
    currentMatch = -1,
    onpainted,
    onposition,
    onzoom,
    onpage,
    onlink,
  }: {
    engine: Engine;
    id: DocumentId;
    name: string;
    sizes: Size[];
    /** Zum de la pestaña (F-02). Los cambios desde la vista (rueda, pellizco, teclado) llegan por `onzoom`. */
    zoom: Zoom;
    /** Giro de la vista de la pestaña. */
    rotation?: Rotation;
    /** Dónde empieza la vista: la posición guardada o la de la pestaña (F-07). */
    initial?: Place | null;
    /** Lleva el foco al área de lectura al montarse (al abrir un documento o cambiar de pestaña). */
    autofocus?: boolean;
    /** Modo noche (F-08): las páginas con los colores invertidos. */
    invert?: boolean;
    /** Coincidencias de la búsqueda de la pestaña (F-04) y la actual. */
    matches?: SearchMatch[];
    currentMatch?: number;
    onpainted?: (index: number) => void;
    /** La posición cambió al desplazarse (como mucho una vez por fotograma). */
    onposition?: (place: Place) => void;
    onzoom?: (zoom: Zoom) => void;
    /** La página actual (la del centro de la vista) cambió. */
    onpage?: (index: number) => void;
    /** Un enlace externo pulsado (los internos se siguen aquí). */
    onlink?: (target: LinkTarget) => void;
  } = $props();

  let container: HTMLDivElement;
  let width = $state(0);
  let height = $state(0);
  let scrollTop = $state(0);
  let scrollLeft = $state(0);
  let framePending = false;
  let destroyed = false;
  /** Cambia con la pantalla: la maquetación y el pintado lo siguen (CA4). */
  let dpr = $state(currentPixelRatio());

  const shownSizes = $derived(sizes.map((s) => rotatedSize(s, rotation)));
  const cssScale = $derived(zoomScale(zoom, shownSizes, { width, height }));
  const layout = $derived(computeLayout(shownSizes, width, dpr, cssScale));
  const mounted = $derived.by(() => {
    const r = mountedPages(layout, scrollTop, height);
    return r ? Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k) : [];
  });

  // Resolución de cada página (tasks.md, «Pintado a zum alto»): se desplaza mientras llegan `scroll`
  // y hasta REST_MS después; el sentido es el del último cambio.
  let scrolling = $state(false);
  let direction = $state<1 | -1>(1);
  let restTimer: ReturnType<typeof setTimeout> | undefined;
  /** Desplazamiento seguido de al menos SUSTAINED_SCROLL_MS (sin una parada en que se pidan
   *  teselas), hasta el reposo: solo entonces vuelve al tope la base de las páginas con teselas. */
  let sustained = $state(false);
  let runStart = 0;
  /** Desde el último desplazamiento hubo una parada en que se pidieron teselas: el siguiente empieza
   *  un tramo nuevo de `sustained`. */
  let stoppedSinceScroll = true;
  const visible = $derived(visiblePages(layout, scrollTop, height));
  // En reposo (REST_MS sin desplazarse, el mismo de la resolución), el Worker suelta sus búferes para
  // reutilizar; al desplazarse otra vez vuelve a guardarlos (cierre de H1, RNF-03).
  $effect(() => engine.rest(!scrolling));
  /** La página del centro de la vista: la de «Página n de N» y la miniatura marcada. */
  const current = $derived(layout.tops.length > 0 ? positionAt(layout, scrollTop + height / 2).page : 0);
  /** «Página n de N» solo tras un desplazamiento del usuario, no al colocar la vista al abrir. */
  let showPill = $state(false);

  // Teselas (tasks.md, «Teselas de detalle»): se planean con la vista de la última parada, tras
  // TILE_STILL_FRAMES fotogramas sin desplazamiento y al menos TILE_DELAY_MS desde el último
  // desplazamiento o cambio de zum. El margen se decide al parar, no al empezar a desplazarse: si no,
  // las del margen de la vista anterior ocuparían el Worker justo antes de pedir las de la nueva. En
  // reposo (REST_MS), sin margen.
  let settled = $state<{ left: number; top: number; width: number; height: number; margin: boolean } | null>(
    null,
  );
  let tileFrame = 0;
  /** Eventos `scroll`, contados en el propio evento (antes de los fotogramas): así el bucle de las
   *  teselas sabe si hubo desplazamiento entre dos de sus fotogramas. */
  let scrollEvents = 0;
  let lastScrollEvent = 0;
  const plan = $derived(
    settled ? planTiles(layout, settled, { margin: settled.margin }) : new Map<number, Tile[]>(),
  );
  const NO_TILES: Tile[] = [];
  const NO_MATCHES: PageMatch[] = [];
  const byPage = $derived(matchesByPage(matches, currentMatch));

  function scheduleTiles() {
    cancelAnimationFrame(tileFrame);
    const since = performance.now();
    let seen = scrollEvents;
    let still = 0;
    const step = () => {
      tileFrame = 0;
      if (destroyed || !container.isConnected) return;
      if (scrollEvents !== seen) {
        seen = scrollEvents;
        still = 0;
      } else still++;
      const quiet = performance.now() - Math.max(since, lastScrollEvent);
      if (still < TILE_STILL_FRAMES || quiet < TILE_DELAY_MS) {
        tileFrame = requestAnimationFrame(step);
        return;
      }
      stoppedSinceScroll = true;
      settled = { left: container.scrollLeft, top: container.scrollTop, width, height, margin: scrolling };
    };
    tileFrame = requestAnimationFrame(step);
  }

  /** Ya se conoce el ancho y se aplicó (o se pidió) la posición inicial. */
  let started = false;
  /** Dónde está la vista, en páginas: no cambia aunque cambie la maquetación. */
  let anchor: Place | null = null;
  /** Posición pedida que se aplica en cuanto el DOM tenga el alto de la maquetación actual. */
  let pending: Place | null = null;
  let pendingPx: { left: number; top: number } | null = null;
  let anchoredLayout: Layout | null = null;
  let anchoredView: { zoom: Zoom; rotation: Rotation } | null = null;
  /** Punto (px CSS desde la esquina de la vista) que el próximo cambio de zum deja donde está: el
   *  puntero con la rueda o el pellizco; sin él, el centro (teclado, lista). */
  let zoomAnchor: { x: number; y: number } | null = null;
  /** Desplazamiento exacto del último cambio de zum, antes de que el contenedor lo redondee: el
   *  siguiente parte de ahí si la vista no se ha movido (zoom.ts, zoomScrollBase). */
  let zoomTarget: { left: number; top: number } | null = null;

  /** Posición actual, leída del DOM: vale aunque el último `scroll` no se haya procesado aún. */
  export function currentPosition(): Place {
    if (pending) return pending; // pedida pero aún sin aplicar (un cambio de pestaña muy rápido)
    if (!started) return initial ?? { page: 0, offset: 0 };
    if (pendingPx) return positionAt(layout, pendingPx.top);
    return positionAt(layout, container.scrollTop);
  }

  /** Va a una página (desde 0), con su borde superior arriba. */
  export function goToPage(index: number) {
    goTo({ page: index, offset: 0 });
  }

  /** Va a un destino del documento (índice, enlace): la página y, si la trae, la posición. */
  export function goToPlace(place: EnginePlace) {
    const [fx, fy] = rotatePoint(place.left ?? 0, place.top ?? 0, rotation);
    // Con la vista girada 90° o 270°, la posición vertical sale de la horizontal del destino.
    const upright = rotation % 180 === 0;
    const vertical = upright ? place.top !== null : place.left !== null;
    const horizontal = upright ? place.left !== null : place.top !== null;
    goTo({ page: place.page, offset: vertical ? fy : 0 }, horizontal ? fx : null);
  }

  /** Ctrl++ (`1`) o Ctrl+− (`-1`), con el centro de la vista quieto. */
  export function zoomStep(step: 1 | -1) {
    onzoom?.(stepZoom(layout.scale, step));
  }

  export function focus() {
    container?.focus({ preventScroll: true });
  }

  /** Lleva a la vista una coincidencia de la búsqueda (F-04): si no se ve entera, queda en el centro. */
  export function showMatch(match: SearchMatch) {
    const page = match.page;
    if (page < 0 || page >= layout.tops.length || match.areas.length === 0) return;
    const boxes = match.areas.map((a) => rotateArea(a, rotation));
    const fx0 = Math.min(...boxes.map((b) => b.left));
    const fx1 = Math.max(...boxes.map((b) => b.right));
    const fy0 = Math.min(...boxes.map((b) => b.top));
    const fy1 = Math.max(...boxes.map((b) => b.bottom));
    const top = layout.tops[page] + fy0 * layout.heights[page];
    const bottom = layout.tops[page] + fy1 * layout.heights[page];
    const left = layout.lefts[page] + fx0 * layout.widths[page];
    const right = layout.lefts[page] + fx1 * layout.widths[page];
    const view = currentScroll();
    const margin = 24;
    let y = view.top;
    let x = view.left;
    if (top < view.top + margin || bottom > view.top + height - margin) y = (top + bottom) / 2 - height / 2;
    if (left < view.left + margin || right > view.left + width - margin) x = (left + right) / 2 - width / 2;
    if (x === view.left && y === view.top) return;
    const clampTo = (v: number, max: number) => Math.round(Math.min(Math.max(0, max), Math.max(0, v)));
    scrollToPx({
      left: clampTo(x, layout.totalWidth - width),
      top: clampTo(y, layout.totalHeight - height),
    });
  }

  /** Desplazamiento de la vista, contando uno pedido que aún no se aplicó. */
  function currentScroll(): { left: number; top: number } {
    if (pendingPx) return pendingPx;
    if (pending) return { left: container.scrollLeft, top: scrollTopFor(layout, pending) };
    return { left: container.scrollLeft, top: container.scrollTop };
  }

  // --- Selección y copia (F-05) ---

  let frame: HTMLDivElement;
  /** La pastilla «Copiar», sobre la selección (spec, «Aspecto»), en px CSS desde la esquina del área. */
  let copyPill = $state<{ left: number; top: number } | null>(null);

  /** La selección de la capa de texto de este documento, o `null` si no hay. */
  function selectionRange(): Range | null {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    return container?.contains(range.commonAncestorContainer) ? range : null;
  }

  /** El texto seleccionado, en orden de lectura y con sus saltos de línea (selection.ts). */
  function selectedText(range: Range): string {
    const pieces: Piece[] = [];
    for (const span of container.querySelectorAll<HTMLSpanElement>('[data-text-layer] > span')) {
      const node = span.firstChild;
      if (!node || !range.intersectsNode(node)) continue;
      pieces.push({
        page: Number(span.dataset.runPage),
        newline: span.dataset.newline !== undefined,
        text: sliceOf(node.textContent ?? '', {
          start: range.startContainer === node ? range.startOffset : null,
          end: range.endContainer === node ? range.endOffset : null,
        }),
      });
    }
    return joinPieces(pieces);
  }

  function placeCopyPill() {
    const range = selectionRange();
    if (!range || selectedText(range) === '') {
      copyPill = null;
      return;
    }
    const bounds = range.getBoundingClientRect();
    const first = range.getClientRects()[0] ?? bounds;
    const area = frame.getBoundingClientRect();
    const left = Math.min(area.width - 48, Math.max(48, bounds.left + bounds.width / 2 - area.left));
    // Encima de la primera línea; si no cabe, debajo de la última.
    const above = first.top - area.top - 40;
    const top = above >= 4 ? above : Math.min(area.height - 40, bounds.bottom - area.top + 8);
    copyPill = { left, top };
  }

  /** Ctrl+C (el copiar nativo): el texto lo arma `selectedText`, igual en los tres navegadores. */
  function onCopy(event: ClipboardEvent) {
    const range = selectionRange();
    if (!range || !event.clipboardData) return;
    event.clipboardData.setData('text/plain', selectedText(range));
    event.preventDefault();
  }

  /** «Copiar» en la pastilla. */
  async function copySelection() {
    const range = selectionRange();
    if (!range) return;
    const text = selectedText(range);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Sin la API del portapapeles (permiso denegado): el copiar nativo, que pasa por `onCopy`.
      document.execCommand('copy');
    }
  }

  /** Lleva la vista a `place` tras `tick`, cuando el DOM ya tiene el alto de la maquetación actual:
   *  antes, el navegador recortaría el desplazamiento al alto anterior. Con `fx`, además, deja esa
   *  fracción del ancho de la página en el borde izquierdo si la página no cabe a lo ancho. */
  function goTo(place: Place, fx: number | null = null) {
    pending = place;
    pendingPx = null;
    void tick().then(() => {
      if (destroyed || pending !== place) return;
      container.scrollTop = scrollTopFor(layout, place);
      if (fx !== null && layout.totalWidth > width) {
        const page = Math.min(layout.lefts.length - 1, Math.max(0, place.page));
        container.scrollLeft = layout.lefts[page] + fx * layout.widths[page];
      }
      scrollTop = container.scrollTop;
      scrollLeft = container.scrollLeft;
      anchor = place;
      pending = null;
      scheduleTiles();
    });
  }

  /** Lo mismo con un desplazamiento en px CSS (el anclaje del zum). */
  function scrollToPx(target: { left: number; top: number }) {
    pending = null;
    pendingPx = target;
    // El estado va ya al destino: otro cambio de zum antes del `tick` parte de aquí.
    scrollTop = target.top;
    scrollLeft = target.left;
    void tick().then(() => {
      if (destroyed || pendingPx !== target) return;
      container.scrollLeft = target.left;
      container.scrollTop = target.top;
      scrollTop = container.scrollTop;
      scrollLeft = container.scrollLeft;
      anchor = positionAt(layout, scrollTop);
      pendingPx = null;
      onposition?.(anchor);
      scheduleTiles();
    });
  }

  const sameZoom = (a: Zoom, b: Zoom) =>
    a.mode === b.mode &&
    (a.mode !== 'percent' || (b.mode === 'percent' && a.percent === b.percent)) &&
    (a.mode !== 'width' || (b.mode === 'width' && !!a.capped === !!b.capped));

  // La posición inicial se aplica cuando se conoce el ancho, que decide el alto de cada página. Si
  // luego cambia la maquetación:
  // - por el zum o el giro, el punto del ancla (puntero o centro) se queda donde estaba (F-02);
  // - por otra cosa (aparece la barra de desplazamiento, se redimensiona la ventana, otra pantalla),
  //   la vista vuelve a la misma posición en el documento.
  $effect(() => {
    const current = layout;
    const view = { zoom, rotation };
    if (width <= 0 || current === anchoredLayout) return;
    const previous = anchoredLayout;
    const before = anchoredView;
    const first = !started;
    started = true;
    anchoredLayout = current;
    anchoredView = view;
    settled = null; // las teselas planeadas eran de la maquetación anterior
    scheduleTiles();
    if (first) {
      if (initial) goTo(initial);
      return;
    }
    if (pending) return goTo(pending);
    const zoomed = before && (!sameZoom(before.zoom, view.zoom) || before.rotation !== view.rotation);
    if (previous && zoomed) {
      const point = zoomAnchor ?? { x: width / 2, y: height / 2 };
      zoomAnchor = null;
      const base = zoomScrollBase({ left: scrollLeft, top: scrollTop }, zoomTarget);
      zoomTarget = anchoredScroll(previous, current, base, point);
      scrollToPx(zoomTarget);
    } else if (anchor) goTo(anchor);
  });

  $effect(() => {
    onpage?.(current);
  });

  /** La tecla Ctrl pulsada de verdad: separa Ctrl+rueda del pellizco del touchpad, que llega con
   *  `ctrlKey` sin ella. */
  let ctrlHeld = false;
  const trackCtrl = (event: KeyboardEvent) => (ctrlHeld = event.ctrlKey);
  const releaseCtrl = () => (ctrlHeld = false);

  /** Ctrl+rueda y el pellizco del touchpad en Chromium, WebView2 y Firefox, que llega así: zum bajo el
   *  puntero. El pellizco sigue a los dedos; la rueda, en pasos (zoom.ts). */
  function onWheel(event: WheelEvent) {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault(); // sin el zum propio del navegador
    const next = isPinchWheel(event, ctrlHeld)
      ? pinchWheelZoom(layout.scale, event.deltaY)
      : wheelZoom(layout.scale, event.deltaY, event.deltaMode);
    requestZoom(next, event.clientX, event.clientY);
  }

  function requestZoom(next: Zoom, clientX: number, clientY: number) {
    if (next.mode === 'percent' && Math.abs(next.percent - percentOf(layout.scale)) < 1e-6) return;
    const r = container.getBoundingClientRect();
    zoomAnchor = { x: clientX - r.left, y: clientY - r.top };
    onzoom?.(next);
  }

  const clampPercent = (p: number) => Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, p));

  // Pellizco en WebKit (eventos `gesture*` del trackpad).
  type GestureEvent = Event & { scale: number; clientX: number; clientY: number };
  let gestureBase = 0;
  function onGestureStart(event: Event) {
    event.preventDefault();
    gestureBase = layout.scale;
  }
  function onGestureChange(event: Event) {
    event.preventDefault();
    const e = event as GestureEvent;
    requestZoom(
      { mode: 'percent', percent: clampPercent(percentOf(gestureBase * e.scale)) },
      e.clientX,
      e.clientY,
    );
  }

  // Pellizco en pantalla táctil: dos punteros.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- no es estado de la interfaz
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { distance: number; scale: number } | null = null;
  const spread = () => {
    const [a, b] = [...touches.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  function onPointerDown(event: PointerEvent) {
    if (event.pointerType !== 'touch') return;
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.size === 2) pinch = { distance: spread(), scale: layout.scale };
  }
  // El zum del pellizco, una vez por fotograma y con los dos dedos ya movidos: el navegador manda un
  // `pointermove` por dedo, y entre uno y otro el punto medio está desplazado (hasta 11 px en el
  // pellizco sintético de Chromium). Anclar ahí desplazaba el punto bajo los dedos (CA4).
  let pinchFrame = 0;
  function onPointerMove(event: PointerEvent) {
    if (event.pointerType !== 'touch' || !touches.has(event.pointerId)) return;
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch && touches.size === 2 && !pinchFrame) pinchFrame = requestAnimationFrame(applyPinch);
  }
  function applyPinch() {
    pinchFrame = 0;
    if (!pinch || touches.size !== 2 || pinch.distance <= 0) return;
    const [a, b] = [...touches.values()];
    const percent = clampPercent(percentOf((pinch.scale * spread()) / pinch.distance));
    requestZoom({ mode: 'percent', percent }, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  function onPointerUp(event: PointerEvent) {
    // El último movimiento antes de levantar un dedo cuenta.
    if (pinchFrame) {
      cancelAnimationFrame(pinchFrame);
      applyPinch();
    }
    touches.delete(event.pointerId);
    if (touches.size < 2) pinch = null;
  }

  onMount(() => {
    if (autofocus) container.focus({ preventScroll: true });
    const stopWatching = watchPixelRatio((ratio) => (dpr = ratio));
    // Sin `passive`: hace falta `preventDefault` para que el navegador no haga su propio zum.
    container.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', trackCtrl, true);
    window.addEventListener('keyup', trackCtrl, true);
    window.addEventListener('blur', releaseCtrl);
    container.addEventListener('gesturestart', onGestureStart);
    container.addEventListener('gesturechange', onGestureChange);
    container.addEventListener('gestureend', (e) => e.preventDefault());
    document.addEventListener('selectionchange', placeCopyPill);
    document.addEventListener('copy', onCopy);
    return () => {
      destroyed = true;
      engine.rest(true); // sin vista, el Worker no guarda búferes
      document.removeEventListener('selectionchange', placeCopyPill);
      document.removeEventListener('copy', onCopy);
      stopWatching();
      clearTimeout(restTimer);
      cancelAnimationFrame(tileFrame);
      cancelAnimationFrame(pinchFrame);
      container.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', trackCtrl, true);
      window.removeEventListener('keyup', trackCtrl, true);
      window.removeEventListener('blur', releaseCtrl);
    };
  });

  function onScroll() {
    scrollEvents++;
    lastScrollEvent = performance.now();
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      // Desmontada entre el `scroll` y este fotograma (cambio de pestaña): fuera del DOM,
      // `scrollTop` vale 0 y pisaría la posición de la pestaña que se deja.
      if (destroyed || !container.isConnected) return;
      const top = container.scrollTop;
      if (top !== scrollTop) direction = top > scrollTop ? 1 : -1;
      const moved = top !== scrollTop || container.scrollLeft !== scrollLeft;
      scrollTop = top;
      scrollLeft = container.scrollLeft;
      scrolling = true;
      const now = performance.now();
      if (stoppedSinceScroll) runStart = now;
      stoppedSinceScroll = false;
      if (!sustained && now - runStart >= SUSTAINED_SCROLL_MS) sustained = true;
      clearTimeout(restTimer);
      restTimer = setTimeout(() => {
        scrolling = false;
        sustained = false;
        showPill = false;
        if (settled?.margin) settled = { ...settled, margin: false };
      }, REST_MS);
      scheduleTiles();
      if (copyPill) placeCopyPill(); // la pastilla sigue a la selección
      if (pending || pendingPx || !started) return; // la vista va a otra posición: esta no cuenta
      if (moved) showPill = true;
      anchor = positionAt(layout, scrollTop);
      onposition?.(anchor);
    });
  }

  /** Resolución de la base de una página montada. Con teselas, cuenta como desplazamiento solo el
   *  seguido (`sustained`): en reposo y en los saltos, su base se queda baja y lo nítido son ellas. */
  function pageResolution(index: number, shown: { first: number; last: number }) {
    const tiled = needsTiles(layout, index);
    return resolutionFor(index, shown, tiled ? sustained : scrolling, direction, tiled);
  }

  /** Enlace pulsado en una página: los internos van a su destino; los externos, a la app. */
  async function followLink(target: LinkTarget) {
    if (target.kind === 'internal') {
      try {
        goToPlace(await engine.locate(id, target.dest));
      } catch {
        // El destino no se pudo leer: el enlace no hace nada.
      }
    } else onlink?.(target);
  }
</script>

<div class="frame" bind:this={frame}>
  <!-- Región desplazable: necesita foco para desplazarse con el teclado (F-17). -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="viewer"
    bind:this={container}
    bind:clientWidth={width}
    bind:clientHeight={height}
    onscroll={onScroll}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    role="region"
    aria-label={t('viewer.label', { name })}
    data-rotation={rotation}
    tabindex="0"
  >
    <div class="track" style:height="{layout.totalHeight}px" style:width="{layout.totalWidth}px">
      {#each mounted as index (index)}
        <Page
          {engine}
          {id}
          {index}
          {rotation}
          top={layout.tops[index]}
          left={layout.lefts[index]}
          width={layout.widths[index]}
          height={layout.heights[index]}
          scale={layout.renderScales[index]}
          lowScale={lowScale(shownSizes[index], layout.renderScales[index])}
          resolution={visible ? pageResolution(index, visible) : 'none'}
          tiled={needsTiles(layout, index)}
          tileScale={layout.scale * layout.dpr}
          tiles={plan.get(index) ?? NO_TILES}
          dpr={layout.dpr}
          {invert}
          matches={byPage.get(index) ?? NO_MATCHES}
          {onpainted}
          onlink={followLink}
        />
      {/each}
    </div>
  </div>
  {#if copyPill}
    <!-- Pastilla «Copiar» (F-05): no se lleva el foco ni quita la selección al pulsarla. -->
    <button
      type="button"
      class="copy-pill"
      style:left="{copyPill.left}px"
      style:top="{copyPill.top}px"
      onmousedown={(e) => e.preventDefault()}
      onclick={copySelection}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <rect
          x="5.5"
          y="5.5"
          width="8"
          height="8"
          rx="1.5"
          fill="none"
          stroke="currentColor"
          stroke-width="1.3"
        />
        <path
          d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5"
          fill="none"
          stroke="currentColor"
          stroke-width="1.3"
        />
      </svg>
      <span>{t('copy.button')}</span>
    </button>
  {/if}
  <!-- Anillo de foco del área de lectura: cuatro barras encima, fuera del área desplazable. -->
  <div class="ring" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
  {#if showPill && scrolling}
    <div class="pill">{t('pill.page', { page: current + 1, count: sizes.length })}</div>
  {/if}
</div>

<style>
  .frame {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  .viewer {
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--reading);
    /* El pellizco de la pantalla táctil lo hace la app (F-02), no el navegador. */
    touch-action: pan-x pan-y;
  }
  /* El anillo de foco (2 px de acento por dentro) no es un `outline` del área desplazable: ese
     se pintaba encima de las páginas, en una capa de teselas del tamaño de la ventana (con
     escala 2 y ventana de 2.880 × 1.800 px, unos 35 MB, RNF-03). Son cuatro barras, cada una una
     capa de un solo color, sin teselas. */
  .viewer:focus-visible {
    outline: none;
  }
  .ring {
    display: none;
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .viewer:focus-visible + .ring {
    display: block;
  }
  .ring i {
    position: absolute;
    background: var(--accent);
    will-change: transform;
  }
  .ring i:nth-child(1) {
    inset: 0 0 auto;
    height: 2px;
  }
  .ring i:nth-child(2) {
    inset: auto 0 0;
    height: 2px;
  }
  .ring i:nth-child(3) {
    inset: 0 auto 0 0;
    width: 2px;
  }
  .ring i:nth-child(4) {
    inset: 0 0 0 auto;
    width: 2px;
  }
  .track {
    position: relative;
    min-width: 100%;
  }
  /* «Página n de N» (spec, «Aspecto»): pastilla oscura translúcida, centrada abajo. */
  .pill {
    position: absolute;
    bottom: 1rem;
    left: 50%;
    transform: translateX(-50%);
    padding: 0.35rem 0.8rem;
    border-radius: 999px;
    background: rgb(20 20 20 / 78%);
    color: #fff;
    pointer-events: none;
    white-space: nowrap;
  }
  /* Pastilla «Copiar» (spec, «Aspecto»): oscura, con icono, sobre la selección. */
  .copy-pill {
    position: absolute;
    z-index: 10;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.3rem 0.75rem;
    border: 0;
    border-radius: 999px;
    background: rgb(20 20 20 / 88%);
    color: #fff;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .copy-pill:hover {
    background: rgb(0 0 0 / 92%);
  }
</style>
