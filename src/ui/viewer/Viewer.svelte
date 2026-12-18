<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    rotatedSize,
    type Annotation,
    type DocumentId,
    type Engine,
    type LinkTarget,
    type MarkSubtype,
    type Place as EnginePlace,
    type Rgb,
    type Rotation,
    type SearchMatch,
    type Size,
  } from '../../engine/engine';
  import { MARK_COLOR_NAMES, type MarkColor } from '../../platform/appdata';
  import type { MarkRange, NoteEditing, SelectedAnnotation } from '../annotations/state.svelte';
  import { t } from '../i18n/i18n.svelte';
  import type { KeyLabel } from '../shortcuts';
  import { MARK_COLORS, rgbOf } from '../theme/tokens';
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
  import NoteEditor from './NoteEditor.svelte';
  import { nextSerial, noteMount } from './mounts';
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
    revisionOf = () => 0,
    selectedAnnotation = null,
    markColor = 'yellow',
    markKeys,
    onmark,
    onmarkcolor,
    onselectannotation,
    onannotationcolor,
    ondeleteannotation,
    noteEditor = null,
    noteKeys = { apply: '', discard: '' },
    mac = false,
    placingNote = false,
    onnote,
    onannotationnote,
    onnoteclose,
    onplacenote,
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
    /** Cambios de anotaciones de cada página (spec 002): la página y sus teselas se pintan de nuevo. */
    revisionOf?: (index: number) => number;
    /** La anotación seleccionada (spec 002, F-10): su contorno y su pastilla. */
    selectedAnnotation?: SelectedAnnotation | null;
    /** Color de la siguiente marca (spec 002, F-09). */
    markColor?: MarkColor;
    /** Atajos de las pastillas, para sus textos de ayuda. */
    markKeys?: {
      highlight: KeyLabel;
      underline: KeyLabel;
      strikeOut: KeyLabel;
      colors: readonly KeyLabel[];
      deleteAnnotation: KeyLabel;
      note: KeyLabel;
    };
    /** Resaltar, Subrayar o Tachar lo seleccionado: un rango por página. */
    onmark?: (subtype: MarkSubtype, ranges: MarkRange[]) => void;
    /** Un color de la pastilla de selección: el de la siguiente marca. */
    onmarkcolor?: (color: MarkColor) => void;
    /** Un clic sobre una anotación editable (o, con `null`, la selección de texto la deselecciona). */
    onselectannotation?: (annotation: SelectedAnnotation | null) => void;
    /** Un color de la pastilla de la anotación seleccionada. */
    onannotationcolor?: (color: MarkColor) => void;
    ondeleteannotation?: () => void;
    /** El editor de nota abierto (spec 002, F-10), junto a la anotación seleccionada. */
    noteEditor?: NoteEditing | null;
    /** Atajos de la ayuda del editor («Ctrl+Intro», «Esc»). */
    noteKeys?: { apply: string; discard: string };
    /** En macOS, ⌘ hace de Ctrl (Ctrl+Intro del editor). */
    mac?: boolean;
    /** «Añadir nota» activo: cursor en cruz; un clic en una página coloca la nota. */
    placingNote?: boolean;
    /** «Nota» con texto seleccionado: el resaltado y su nota. */
    onnote?: (ranges: MarkRange[]) => void;
    /** «Nota» de la anotación seleccionada. */
    onannotationnote?: () => void;
    /** El editor se cierra: con lo escrito o, con `null`, descartado. */
    onnoteclose?: (text: string | null) => void;
    /** Coloca la nota suelta con su esquina superior izquierda en `at` (fracciones de la página mostrada
     *  sin girar la vista). */
    onplacenote?: (page: number, at: { x: number; y: number }) => void;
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
  /** La pastilla de la selección (spec 002, «Aspecto»: Resaltar, Subrayar, Tachar | colores |
   *  Copiar), sobre la selección, en px CSS desde la esquina del área. */
  let selectionPill = $state<{ left: number; top: number } | null>(null);
  /** La pastilla de la anotación seleccionada (colores | Borrar), sobre su contorno. */
  let annotationPill = $state<{ left: number; top: number } | null>(null);
  /** Media anchura de las pastillas, para que no se salgan del área. */
  const PILL_HALF = 180;
  /** Anotaciones editables de cada página montada, para seleccionarlas con un clic. No se pinta. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- no es estado de la interfaz
  const pageAnnotations = new Map<number, Annotation[]>();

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

  /** Lo seleccionado de cada página, en caracteres de PDFium (spec 002: una marca por página). */
  function selectedRanges(range: Range): MarkRange[] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, no es estado de la interfaz
    const pages = new Map<number, MarkRange & { end: number; pieces: Piece[] }>();
    for (const span of container.querySelectorAll<HTMLSpanElement>('[data-text-layer] > span')) {
      const node = span.firstChild;
      if (!node || !range.intersectsNode(node)) continue;
      const text = node.textContent ?? '';
      const from = range.startContainer === node ? range.startOffset : 0;
      const to = range.endContainer === node ? range.endOffset : text.length;
      const runStart = Number(span.dataset.runStart);
      const runCount = Number(span.dataset.runCount);
      if (to <= from || !Number.isFinite(runStart) || !Number.isFinite(runCount)) continue;
      const start = runStart + Math.min(from, runCount);
      const end = runStart + Math.min(to, runCount);
      if (end <= start) continue;
      const page = Number(span.dataset.runPage);
      const piece = { page, newline: span.dataset.newline !== undefined, text: text.slice(from, to) };
      const entry = pages.get(page);
      if (entry) {
        entry.start = Math.min(entry.start, start);
        entry.end = Math.max(entry.end, end);
        entry.pieces.push(piece);
      } else {
        const top = Number(span.dataset.runTop);
        const left = Number(span.dataset.runLeft);
        pages.set(page, { page, start, end, count: 0, text: '', top, left, pieces: [piece] });
      }
    }
    return [...pages.values()].map(({ page, start, end, top, left, pieces }) => ({
      page,
      start,
      count: end - start,
      text: joinPieces(pieces),
      top,
      left,
    }));
  }

  /** Hay texto seleccionado en el documento (las teclas H, U, X y los colores lo necesitan). */
  export function hasTextSelection(): boolean {
    const range = selectionRange();
    return range !== null && selectedRanges(range).length > 0;
  }

  /** Resaltar, Subrayar o Tachar lo seleccionado (pastilla o H, U, X). La selección se recoge. */
  export function markSelection(subtype: MarkSubtype): boolean {
    const range = selectionRange();
    const ranges = range ? selectedRanges(range) : [];
    if (ranges.length === 0) return false;
    onmark?.(subtype, ranges);
    document.getSelection()?.removeAllRanges();
    selectionPill = null;
    return true;
  }

  /** «Nota» con texto seleccionado (pastilla o N): el resaltado y su nota. La selección se recoge. */
  export function noteSelection(): boolean {
    const range = selectionRange();
    const ranges = range ? selectedRanges(range) : [];
    if (ranges.length === 0 || !range) return false;
    noteAnchor = range.getClientRects()[0] ?? range.getBoundingClientRect();
    onnote?.(ranges);
    document.getSelection()?.removeAllRanges();
    selectionPill = null;
    return true;
  }

  function placeSelectionPill() {
    const range = selectionRange();
    if (!range || selectedText(range) === '') {
      selectionPill = null;
      return;
    }
    // Seleccionar texto deselecciona la anotación: las dos pastillas no se ven a la vez.
    if (selectedAnnotation) onselectannotation?.(null);
    const bounds = range.getBoundingClientRect();
    const first = range.getClientRects()[0] ?? bounds;
    const area = frame.getBoundingClientRect();
    const half = Math.min(PILL_HALF, area.width / 2);
    const left = Math.min(area.width - half, Math.max(half, bounds.left + bounds.width / 2 - area.left));
    // Encima de la primera línea; si no cabe, debajo de la última.
    const above = first.top - area.top - 40;
    const top = above >= 4 ? above : Math.min(area.height - 40, bounds.bottom - area.top + 8);
    selectionPill = { left, top };
  }

  /** La pastilla de la anotación seleccionada, encima de su contorno (o debajo si no cabe). */
  function placeAnnotationPill() {
    const outline = selectedAnnotation
      ? frame?.querySelector<HTMLElement>('[data-selected-annotation]')
      : null;
    if (!outline) {
      annotationPill = null;
      return;
    }
    const box = outline.getBoundingClientRect();
    const area = frame.getBoundingClientRect();
    if (box.bottom < area.top || box.top > area.bottom) {
      annotationPill = null;
      return;
    }
    const half = Math.min(PILL_HALF / 2, area.width / 2);
    const left = Math.min(area.width - half, Math.max(half, box.left + box.width / 2 - area.left));
    const above = box.top - area.top - 44;
    const top = above >= 4 ? above : Math.min(area.height - 40, box.bottom - area.top + 8);
    annotationPill = { left, top };
  }

  // La pastilla sigue a la anotación seleccionada: al seleccionarla, al pintarse su página o al
  // cambiar la vista.
  $effect(() => {
    void selectedAnnotation;
    void layout;
    void revisionOf(selectedAnnotation?.page ?? -1);
    void tick().then(placeAnnotationPill);
  });

  // --- Notas (spec 002, F-10) ---

  /** Lado de una nota suelta, en pt (como en el motor). */
  const NOTE_PT = 20;
  /** Ancho de la tarjeta del editor (maqueta) y su separación de la anotación. */
  const EDITOR_WIDTH = 280;
  const EDITOR_GAP = 12;
  /** Dónde va el editor de nota, en px CSS desde la esquina del área, y su alto. */
  let editorPlace = $state<{ left: number; top: number } | null>(null);
  let editorHeight = $state(180);
  let noteEditorView = $state<ReturnType<typeof NoteEditor>>();
  /** Dónde va a estar la anotación que se está creando (la selección o el icono), en px de la
   *  pantalla: el editor se abre a su lado sin esperar a su contorno. */
  let noteAnchor: { left: number; top: number; right: number; bottom: number } | null = null;

  /**
   * El editor, junto a la anotación: a su derecha si cabe; si no, a su izquierda; si tampoco, debajo
   * (o encima). Siempre dentro del área. Sin su contorno (la página aún no lo pinta), en el centro.
   */
  function placeNoteEditor() {
    if (!noteEditor || !frame) {
      editorPlace = null;
      return;
    }
    const area = frame.getBoundingClientRect();
    const width = Math.min(EDITOR_WIDTH, area.width - 16);
    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
    // El contorno, si es el de su anotación; mientras se crea, donde va a estar; si no, en el centro.
    const own =
      noteEditor.key !== null &&
      selectedAnnotation?.key === noteEditor.key &&
      selectedAnnotation.page === noteEditor.page;
    const outline = own ? frame.querySelector<HTMLElement>('[data-selected-annotation]') : null;
    const box = outline?.getBoundingClientRect() ?? (noteEditor.key === null ? noteAnchor : null);
    if (!box) {
      editorPlace = {
        left: (area.width - width) / 2,
        top: clamp(area.height / 3, 8, area.height - editorHeight - 8),
      };
      return;
    }
    const right = box.right - area.left + EDITOR_GAP;
    const left = box.left - area.left - EDITOR_GAP - width;
    let place: { left: number; top: number };
    if (right + width <= area.width - 8) place = { left: right, top: box.top - area.top };
    else if (left >= 8) place = { left, top: box.top - area.top };
    else {
      const below = box.bottom - area.top + EDITOR_GAP;
      const above = box.top - area.top - EDITOR_GAP - editorHeight;
      place = {
        left: clamp(box.left - area.left, 8, area.width - width - 8),
        top: below + editorHeight <= area.height - 8 || above < 8 ? below : above,
      };
    }
    editorPlace = {
      left: place.left,
      top: clamp(place.top, 8, Math.max(8, area.height - editorHeight - 8)),
    };
  }

  // El editor sigue a su anotación, como la pastilla.
  $effect(() => {
    void noteEditor;
    void selectedAnnotation;
    void layout;
    void editorHeight;
    void revisionOf(noteEditor?.page ?? -1);
    void tick().then(placeNoteEditor);
  });

  const inverse = (r: Rotation) => ((360 - r) % 360) as Rotation;

  /**
   * La esquina superior izquierda de una nota suelta para un punto de la pantalla sobre una página: el
   * icono, con su esquina superior izquierda en el punto tal como se ve (también con la vista girada) y
   * dentro de la página, en fracciones de la página mostrada sin girar.
   */
  function noteCorner(index: number, box: DOMRect, x: number, y: number): { x: number; y: number } {
    const size = rotatedSize(sizes[index], rotation);
    const w = Math.min(1, NOTE_PT / size.width);
    const h = Math.min(1, NOTE_PT / size.height);
    const fx = Math.min(1 - w, Math.max(0, (x - box.left) / box.width));
    const fy = Math.min(1 - h, Math.max(0, (y - box.top) / box.height));
    noteAnchor = {
      left: box.left + fx * box.width,
      top: box.top + fy * box.height,
      right: box.left + (fx + w) * box.width,
      bottom: box.top + (fy + h) * box.height,
    };
    const area = rotateArea({ left: fx, top: fy, right: fx + w, bottom: fy + h }, inverse(rotation));
    return { x: area.left, y: area.top };
  }

  /** Intro con «Añadir nota»: la nota, en el centro de la zona visible de la página actual. */
  export function placeNoteInView(): boolean {
    const pageEl = container?.querySelector<HTMLElement>(`[data-page="${current + 1}"]`);
    if (!pageEl) return false;
    const box = pageEl.getBoundingClientRect();
    const view = container.getBoundingClientRect();
    const left = Math.max(box.left, view.left);
    const right = Math.min(box.right, view.left + container.clientWidth);
    const top = Math.max(box.top, view.top);
    const bottom = Math.min(box.bottom, view.top + container.clientHeight);
    if (right <= left || bottom <= top) return false;
    const size = rotatedSize(sizes[current], rotation);
    const half = {
      x: ((NOTE_PT / 2) * box.width) / size.width,
      y: ((NOTE_PT / 2) * box.height) / size.height,
    };
    onplacenote?.(
      current,
      noteCorner(current, box, (left + right) / 2 - half.x, (top + bottom) / 2 - half.y),
    );
    return true;
  }

  /** Un clic sobre una anotación editable la selecciona (spec 002, F-10); fuera de ellas, la
   *  deselecciona. Arrastrar para seleccionar texto no es un clic: la selección no está vacía. Los
   *  enlaces van primero. */
  function onClick(event: MouseEvent) {
    if (placingNote) {
      const pageEl =
        event.target instanceof Element ? event.target.closest<HTMLElement>('[data-page]') : null;
      if (!pageEl) return;
      const index = Number(pageEl.dataset.page) - 1;
      document.getSelection()?.removeAllRanges();
      onplacenote?.(index, noteCorner(index, pageEl.getBoundingClientRect(), event.clientX, event.clientY));
      return;
    }
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('.link')) return;
    const pageEl = target.closest<HTMLElement>('[data-page]');
    if (!pageEl) {
      if (selectedAnnotation) onselectannotation?.(null);
      return;
    }
    const index = Number(pageEl.dataset.page) - 1;
    const box = pageEl.getBoundingClientRect();
    const fx = (event.clientX - box.left) / box.width;
    const fy = (event.clientY - box.top) / box.height;
    const list = pageAnnotations.get(index) ?? [];
    // La de encima es la última de /Annots.
    for (let k = list.length - 1; k >= 0; k--) {
      const a = list[k];
      const hit = a.areas.some((area) => {
        const r = rotateArea(area, rotation);
        return fx >= r.left && fx <= r.right && fy >= r.top && fy <= r.bottom;
      });
      if (hit && a.key) {
        onselectannotation?.({ page: index, key: a.key, subtype: a.subtype, color: a.color });
        return;
      }
    }
    if (selectedAnnotation) onselectannotation?.(null);
  }

  function onPageAnnotations(index: number, list: Annotation[]) {
    pageAnnotations.set(index, list);
    if (selectedAnnotation?.page === index) void tick().then(placeAnnotationPill);
    if (noteEditor?.page === index) void tick().then(placeNoteEditor);
  }

  /** Lleva a la vista un punto de una página (la entrada de la vista Anotaciones), en fracciones de la
   *  página mostrada sin girar, como una coincidencia de la búsqueda. */
  /** Gancho de pruebas (D-03): las anotaciones de una página tal como las usa el clic para
   *  seleccionarlas (se leen de nuevo tras cada cambio de la página). */
  export function annotationsOn(index: number): Annotation[] {
    return pageAnnotations.get(index) ?? [];
  }

  export function revealPoint(page: number, top: number, left: number) {
    const area = { left, top, right: Math.min(1, left + 0.02), bottom: Math.min(1, top + 0.02) };
    showMatch({ page, areas: [area] });
  }

  /** Lleva a la vista una página si no se ve (deshacer y rehacer). */
  /** Si el editor de nota está abierto, aplica lo escrito y lo cierra (antes de guardar). */
  export function applyNote(): void {
    noteEditorView?.apply();
  }

  export function revealPage(index: number) {
    const shown = visible;
    if (shown && index >= shown.first && index <= shown.last) return;
    goToPage(index);
  }

  /** Nombre del color de la paleta de un `/C`, si es uno de los cinco. */
  function colorName(color: Rgb | null): MarkColor | null {
    if (!color) return null;
    return (
      MARK_COLOR_NAMES.find((name) => {
        const c = rgbOf(MARK_COLORS[name]);
        return c.r === color.r && c.g === color.g && c.b === color.b;
      }) ?? null
    );
  }

  const keyHint = (label: KeyLabel | undefined) => (label ? ` (${label.text})` : '');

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

  // Gancho de pruebas (D-03): cada montaje del visor.
  const serial = nextSerial();
  onMount(() => {
    noteMount({ what: 'viewer', mounted: true, doc: id, serial });
    return () => noteMount({ what: 'viewer', mounted: false, doc: id, serial });
  });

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
    document.addEventListener('selectionchange', placeSelectionPill);
    document.addEventListener('copy', onCopy);
    container.addEventListener('click', onClick);
    return () => {
      destroyed = true;
      engine.rest(true); // sin vista, el Worker no guarda búferes
      document.removeEventListener('selectionchange', placeSelectionPill);
      document.removeEventListener('copy', onCopy);
      container.removeEventListener('click', onClick);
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
      if (selectionPill) placeSelectionPill(); // las pastillas siguen a la selección
      if (selectedAnnotation) placeAnnotationPill();
      if (noteEditor) placeNoteEditor();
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
    data-placing={placingNote ? '' : undefined}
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
          revision={revisionOf(index)}
          selectedKey={selectedAnnotation?.page === index ? selectedAnnotation.key : null}
          {onpainted}
          onlink={followLink}
          onannotations={onPageAnnotations}
        />
      {/each}
    </div>
  </div>
  {#if selectionPill}
    <!-- Pastilla de la selección (spec 002, «Aspecto»): Resaltar, Subrayar, Tachar | los cinco colores |
         Copiar. Ningún botón se lleva el foco ni quita la selección al pulsarlo. -->
    <div
      class="pill-bar"
      role="toolbar"
      aria-label={t('marks.toolbar')}
      style:--pill-color={MARK_COLORS[markColor]}
      style:left="{selectionPill.left}px"
      style:top="{selectionPill.top}px"
    >
      <button
        type="button"
        class="tool"
        aria-label={t('marks.highlight')}
        aria-keyshortcuts={markKeys?.highlight.aria}
        title={t('marks.highlight') + keyHint(markKeys?.highlight)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => markSelection('Highlight')}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <rect x="2" y="9" width="12" height="4" rx="1" fill="var(--pill-color)" opacity="0.9" />
          <path d="M5 8.5l4.5-6 2 1.5-4.5 6H5z" fill="none" stroke="currentColor" stroke-width="1.2" />
        </svg>
      </button>
      <button
        type="button"
        class="tool"
        aria-label={t('marks.underline')}
        aria-keyshortcuts={markKeys?.underline.aria}
        title={t('marks.underline') + keyHint(markKeys?.underline)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => markSelection('Underline')}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M4.5 2.5v5a3.5 3.5 0 0 0 7 0v-5" fill="none" stroke="currentColor" stroke-width="1.3" />
          <path d="M3 14h10" stroke="var(--pill-color)" stroke-width="2" />
        </svg>
      </button>
      <button
        type="button"
        class="tool"
        aria-label={t('marks.strike')}
        aria-keyshortcuts={markKeys?.strikeOut.aria}
        title={t('marks.strike') + keyHint(markKeys?.strikeOut)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => markSelection('StrikeOut')}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M11 4.5c-.5-1.2-1.7-2-3.2-2-1.8 0-3.1 1-3.1 2.4 0 2.9 6.6 2 6.6 5.3 0 1.5-1.4 2.6-3.4 2.6-1.6 0-3-.8-3.5-2.1"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
          />
          <path d="M2 8h12" stroke="var(--pill-color)" stroke-width="1.8" />
        </svg>
      </button>
      <button
        type="button"
        class="tool"
        aria-label={t('marks.note')}
        aria-keyshortcuts={markKeys?.note.aria}
        title={t('marks.note') + keyHint(markKeys?.note)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => noteSelection()}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M3.5 2.5h9a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H8.5l-3.5 3v-3H3.5A1.5 1.5 0 0 1 2 9.5V4a1.5 1.5 0 0 1 1.5-1.5z"
            fill="var(--pill-color)"
            fill-opacity="0.35"
            stroke="currentColor"
            stroke-width="1.2"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <span class="divider" aria-hidden="true"></span>
      <div class="swatches" role="group" aria-label={t('marks.colors')}>
        {#each MARK_COLOR_NAMES as name, k (name)}
          <button
            type="button"
            class="swatch"
            style:--swatch={MARK_COLORS[name]}
            aria-label={t(`color.${name}`)}
            aria-pressed={markColor === name}
            aria-keyshortcuts={markKeys?.colors[k]?.aria}
            title={t(`color.${name}`) + keyHint(markKeys?.colors[k])}
            onmousedown={(e) => e.preventDefault()}
            onclick={() => onmarkcolor?.(name)}
          ></button>
        {/each}
      </div>
      <span class="divider" aria-hidden="true"></span>
      <button type="button" class="copy" onmousedown={(e) => e.preventDefault()} onclick={copySelection}>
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
    </div>
  {/if}
  {#if annotationPill && selectedAnnotation && !noteEditor}
    {@const current = colorName(selectedAnnotation.color)}
    <!-- Pastilla de la anotación seleccionada (spec 002, «Aspecto»): colores | Nota | Borrar. Una nota
         suelta, sin colores. -->
    <div
      class="pill-bar"
      role="toolbar"
      aria-label={t('annotation.toolbar')}
      style:left="{annotationPill.left}px"
      style:top="{annotationPill.top}px"
    >
      {#if selectedAnnotation.subtype !== 'Text'}
        <div class="swatches" role="group" aria-label={t('marks.colors')}>
          {#each MARK_COLOR_NAMES as name, k (name)}
            <button
              type="button"
              class="swatch"
              style:--swatch={MARK_COLORS[name]}
              aria-label={t(`color.${name}`)}
              aria-pressed={current === name}
              aria-keyshortcuts={markKeys?.colors[k]?.aria}
              title={t(`color.${name}`) + keyHint(markKeys?.colors[k])}
              onmousedown={(e) => e.preventDefault()}
              onclick={() => onannotationcolor?.(name)}
            ></button>
          {/each}
        </div>
        <span class="divider" aria-hidden="true"></span>
      {/if}
      <button
        type="button"
        class="copy"
        aria-keyshortcuts={markKeys?.note.aria}
        title={t('annotation.note') + keyHint(markKeys?.note)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => onannotationnote?.()}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d="M3.5 2.5h9a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H8.5l-3.5 3v-3H3.5A1.5 1.5 0 0 1 2 9.5V4a1.5 1.5 0 0 1 1.5-1.5z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linejoin="round"
          />
        </svg>
        <span>{t('annotation.note')}</span>
      </button>
      <span class="divider" aria-hidden="true"></span>
      <button
        type="button"
        class="copy"
        aria-keyshortcuts={markKeys?.deleteAnnotation.aria}
        title={t('annotation.delete') + keyHint(markKeys?.deleteAnnotation)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => ondeleteannotation?.()}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linejoin="round"
          />
        </svg>
        <span>{t('annotation.delete')}</span>
      </button>
    </div>
  {/if}
  {#if noteEditor && editorPlace}
    {#key noteEditor.serial}
      <NoteEditor
        bind:this={noteEditorView}
        page={noteEditor.page + 1}
        color={noteEditor.subtype === 'Text' || !noteEditor.color
          ? MARK_COLORS.yellow
          : `rgb(${noteEditor.color.r}, ${noteEditor.color.g}, ${noteEditor.color.b})`}
        text={noteEditor.text}
        applyKey={noteKeys.apply}
        discardKey={noteKeys.discard}
        {mac}
        left={editorPlace.left}
        top={editorPlace.top}
        onclose={(text) => onnoteclose?.(text)}
        onheight={(h) => (editorHeight = h)}
      />
    {/key}
  {/if}
  <!-- Anillo de foco del área de lectura: cuatro barras encima, fuera del área desplazable. -->
  <div class="ring" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
  <!-- «Añadir nota» activo: el aviso para el lector de pantalla (el cursor en cruz lo ve el resto). -->
  <div class="visually-hidden" role="status">{placingNote ? t('note.placing') : ''}</div>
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
  /* «Añadir nota»: cursor en cruz en todo el documento, también sobre el texto; los enlaces no se
     siguen (el clic coloca la nota). */
  .viewer[data-placing],
  .viewer[data-placing] :global(*) {
    cursor: crosshair;
  }
  .viewer[data-placing] :global(.link) {
    pointer-events: none;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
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
  /* Pastillas (spec 002, «Aspecto»): oscuras, como la de «Copiar» de la 001, sobre la selección o
     sobre la anotación seleccionada, en grupos separados por una línea fina. */
  .pill-bar {
    position: absolute;
    z-index: 10;
    width: max-content;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px 4px;
    border-radius: 999px;
    background: rgb(20 20 20 / 90%);
    color: #fff;
    transform: translateX(-50%);
    white-space: nowrap;
    box-shadow: 0 2px 8px rgb(0 0 0 / 25%);
  }
  /* Nada se encoge: la pastilla va en posición absoluta y, cerca del borde derecho del área, el ancho
     disponible es menor que el suyo; sin esto, los iconos y los colores se aplastaban. */
  .pill-bar > *,
  .pill-bar .swatches > * {
    flex: none;
  }
  .pill-bar button {
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
  }
  .pill-bar .tool {
    width: 30px;
    height: 28px;
    border-radius: 999px;
  }
  .pill-bar .copy {
    gap: 0.4rem;
    height: 28px;
    padding: 0 0.7rem 0 0.55rem;
    border-radius: 999px;
  }
  .pill-bar .tool:hover,
  .pill-bar .copy:hover {
    background: rgb(255 255 255 / 14%);
  }
  .pill-bar button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .pill-bar .divider {
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: rgb(255 255 255 / 25%);
  }
  .pill-bar .swatches {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  /* Los colores, en círculo; el elegido, con un anillo blanco separado del círculo. */
  .pill-bar .swatch {
    position: relative;
    width: 24px;
    height: 24px;
    border-radius: 50%;
  }
  .pill-bar .swatch::before {
    content: '';
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--swatch);
  }
  .pill-bar .swatch[aria-pressed='true']::after {
    content: '';
    position: absolute;
    inset: 2px;
    border: 2px solid #fff;
    border-radius: 50%;
  }
  .pill-bar .swatch:hover::before {
    transform: scale(1.12);
  }
</style>
