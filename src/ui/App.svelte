<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    EngineError,
    type AnnotationEntry,
    type DocumentId,
    type Engine,
    type LinkTarget,
    type MarkSubtype,
    type OutlineItem,
    type Rotation,
    type Size,
  } from '../engine/engine';
  import {
    DEFAULT_SETTINGS,
    documentIdentity,
    restoreFor,
    sameDocumentElsewhere,
    MARK_COLOR_NAMES,
    type MarkColor,
    type Settings,
    type ThemeSetting,
    type Zoom,
  } from '../platform/appdata';
  import { externalUrl } from '../platform/external';
  import {
    ReadError,
    WriteError,
    type OpenedFile,
    type Platform,
    type PlatformTesting,
    type RecentFile,
    type SaveResult,
    type SaveTarget,
  } from '../platform/platform';
  import { NOTE_RGB, TabAnnotations, type MarkRange } from './annotations/state.svelte';
  import EmptyScreen from './EmptyScreen.svelte';
  import GoToDialog from './GoToDialog.svelte';
  import { i18n, t, type Values } from './i18n/i18n.svelte';
  import LinkDialog from './LinkDialog.svelte';
  import { MARK_FIRST_PAGE, MARK_OPEN, MEASURE_FIRST_PAGE } from './marks';
  import Menu from './Menu.svelte';
  import SidePanel, { type PanelView } from './panel/SidePanel.svelte';
  import PasswordDialog from './PasswordDialog.svelte';
  import { createDebouncedSaver } from './position';
  import SearchBox from './search/SearchBox.svelte';
  import { stepMatch } from './search/search';
  import { TabSearch } from './search/state.svelte';
  import { MARK_ACTIONS, formatCombo, isMac, keyLabel, matchShortcut, type Where } from './shortcuts';
  import {
    EMPTY_TABS,
    activateTab,
    activeTab,
    closeTab,
    cycleTab,
    findTab,
    openTab,
    type Tabs,
  } from './tabs';
  import { applyTheme } from './theme/apply';
  import { MARK_COLORS, rgbOf } from './theme/tokens';
  import { layerMounts, mountEvents, noteMount } from './viewer/mounts';
  import { nextRotation } from './viewer/rotation';
  import Viewer from './viewer/Viewer.svelte';
  import { DEFAULT_ZOOM } from './viewer/zoom';
  import UnsavedDialog from './UnsavedDialog.svelte';
  import ZoomControl from './ZoomControl.svelte';

  let {
    platform,
    engine,
    harness = false,
  }: { platform: Platform; engine: Engine; harness?: boolean } = $props();

  type Place = { page: number; offset: number };

  /** Una pestaña: un documento abierto en el motor y dónde se dejó (F-06, F-07). */
  interface Tab {
    uid: number;
    key: string;
    name: string;
    docId: DocumentId;
    sizes: Size[];
    identity: string;
    /** Posición en vivo: se lee al cambiar de pestaña y al guardar. No redibuja. */
    place: Place | null;
    /** Zum y giro de la pestaña (F-02, F-06): estado reactivo, la vista los sigue. */
    view: { zoom: Zoom; rotation: Rotation };
    /** Su búsqueda (F-04, F-06). */
    search: TabSearch;
    /** Sus anotaciones: cambios, deshacer, la seleccionada y la vista Anotaciones (spec 002, P1). */
    annotations: TabAnnotations;
    /** Para reabrirlo si cae el motor (F-06) y para guardar en él (spec 002, F-11): su adaptador lo
     *  relee y escribe en él; su tamaño y su fecha son la marca del último guardado o apertura. */
    file: SaveTarget;
    password?: string;
    /** `reopening`: el motor cayó y se está reabriendo; `failed`: estaba en curso al caer (no se reabre). */
    status: 'open' | 'reopening' | 'failed';
  }

  interface Notice {
    key: string;
    values?: Values;
    /** Título, delante del texto (avisos de guardado, spec 002, «Aspecto»). */
    title?: string;
    /** Su acción: «Guardar como…» o «Descargar una copia». */
    action?: { key: string; run: () => void };
    /** Informativo (la copia descargada): se anuncia como estado, no como alerta. */
    info?: boolean;
  }

  const mac = isMac();
  const ERROR_KEYS: Record<string, string> = {
    format: 'error.format',
    security: 'error.security',
    engine_crashed: 'error.engine_crashed',
  };
  const READ_KEYS: Record<ReadError['code'], string> = {
    not_allowed: 'error.not_allowed',
    not_found: 'error.not_found',
    other: 'error.read',
  };

  let tabs = $state.raw<Tabs<Tab>>(EMPTY_TABS);
  const active = $derived(activeTab(tabs));
  // Gancho de pruebas (D-03): la pestaña activa, su estado y su documento, entre los montajes del visor.
  $effect(() => {
    if (!harness) return;
    const detail = `pestaña ${active?.uid ?? '-'} ${active?.status ?? '-'}`;
    noteMount({ what: 'tab', mounted: false, doc: active?.docId ?? null, detail });
  });
  let recents = $state.raw<RecentFile[]>([]);
  let notice = $state.raw<Notice | null>(null);
  let opening = $state.raw<string[]>([]);
  let hovering = $state(false);
  /** PDF que esperan su contraseña, de uno en uno (se pueden soltar varios a la vez). */
  let passwordQueue = $state.raw<OpenedFile[]>([]);
  const passwordFor = $derived(passwordQueue[0] ?? null);
  let viewer = $state<ReturnType<typeof Viewer>>();
  /** La siguiente vista que se monte toma el foco (al abrir y al cambiar de pestaña con el teclado). */
  let focusViewer = false;
  let nextUid = 1;
  /** Panel lateral (F-03): de la app, plegado al arrancar; su vista se conserva al cambiar de documento. */
  let panelOpen = $state(false);
  let panelView = $state<PanelView>('thumbnails');
  /** Página actual de la vista (desde 0): la miniatura marcada y el valor de partida de Ir a página. */
  let currentPage = $state(0);
  let goToOpen = $state(false);
  /** Enlace externo que espera confirmación (F-03). */
  let pendingLink = $state<string | null>(null);
  let firstPainted = true;
  type UnsavedAnswer = 'save' | 'discard' | 'cancel';
  /** La pregunta de cerrar con cambios (F-11): de qué pestaña y quién espera la respuesta. */
  let unsavedQuestion = $state.raw<{ name: string; answer: (a: UnsavedAnswer) => void } | null>(null);
  /** Alguna pestaña tiene cambios sin guardar: en la web, el aviso del navegador al salir. */
  const anyUnsaved = $derived(tabs.list.some((t) => t.status === 'open' && t.annotations.dirty));
  /** Gancho de pruebas (D-03): el siguiente guardado quita el cifrado antes de comprobar (CA14). */
  let breakEncryption = false;
  /** Claves que se están abriendo, para no abrir dos veces el mismo fichero a la vez. No se pinta. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- no es estado de la interfaz
  const inFlight = new Set<string>();

  const openKey = $derived(keyLabel('open', platform.kind, i18n.locale, { mac }));
  const closeKey = $derived(keyLabel('closeTab', platform.kind, i18n.locale, { mac }));
  const viewKeys = $derived({
    goToPage: keyLabel('goToPage', platform.kind, i18n.locale, { mac }),
    togglePanel: keyLabel('togglePanel', platform.kind, i18n.locale, { mac }),
    rotateRight: keyLabel('rotateRight', platform.kind, i18n.locale, { mac }),
    rotateLeft: keyLabel('rotateLeft', platform.kind, i18n.locale, { mac }),
  });

  // Tema: el del sistema hasta que lleguen los ajustes guardados (F-08 los cambia desde el menú).
  let stopTheme = applyTheme('system');
  let settings = $state<Settings>({ ...DEFAULT_SETTINGS });
  let searchBox = $state<ReturnType<typeof SearchBox>>();
  const searchKeys = $derived({
    find: keyLabel('find', platform.kind, i18n.locale, { mac }),
    next: keyLabel('findNext', platform.kind, i18n.locale, { mac }),
    previous: keyLabel('findPrevious', platform.kind, i18n.locale, { mac }),
  });
  const nightKeys = $derived({
    theme: keyLabel('toggleTheme', platform.kind, i18n.locale, { mac }),
    invert: keyLabel('invertPages', platform.kind, i18n.locale, { mac }),
  });
  const saveKeys = $derived({
    save: keyLabel('save', platform.kind, i18n.locale, { mac }),
    saveAs: keyLabel('saveAs', platform.kind, i18n.locale, { mac }),
  });
  const editKeys = $derived({
    addNote: keyLabel('addNote', platform.kind, i18n.locale, { mac }),
    undo: keyLabel('undo', platform.kind, i18n.locale, { mac }),
    redo: keyLabel('redo', platform.kind, i18n.locale, { mac }),
  });
  const markKeys = $derived({
    highlight: keyLabel('highlight', platform.kind, i18n.locale, { mac }),
    underline: keyLabel('underline', platform.kind, i18n.locale, { mac }),
    strikeOut: keyLabel('strikeOut', platform.kind, i18n.locale, { mac }),
    colors: MARK_ACTIONS.map((a) => keyLabel(a, platform.kind, i18n.locale, { mac })),
    deleteAnnotation: keyLabel('deleteAnnotation', platform.kind, i18n.locale, { mac }),
    note: keyLabel('note', platform.kind, i18n.locale, { mac }),
  });
  /** Teclas locales del editor de nota, fuera de la tabla (tasks.md, «Atajos»): Ctrl+Intro y Esc. */
  const noteKeys = $derived({
    apply: formatCombo({ key: 'enter', ctrl: true }, i18n.locale, { mac }),
    discard: formatCombo({ key: 'escape' }, i18n.locale, { mac }),
  });

  $effect(() => {
    document.documentElement.lang = i18n.locale;
  });

  // Web: con cambios sin guardar, cerrar o recargar la pestaña del navegador lo avisa (F-11). Solo
  // mientras los haya: sin ellos, el navegador no pregunta.
  $effect(() => {
    if (platform.kind !== 'web' || !anyUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  // --- Posición y recientes (F-07) ---

  let lastSave: Promise<void> = Promise.resolve();

  function persist(tab: Tab): void {
    const place = tab.place ?? { page: 0, offset: 0 };
    lastSave = platform
      .updateRecent(tab.key, {
        identity: tab.identity,
        pageCount: tab.sizes.length,
        // Una copia sin el proxy del estado: IndexedDB no puede guardar un Proxy.
        position: { page: place.page, offset: place.offset, zoom: $state.snapshot(tab.view.zoom) },
      })
      .catch(() => {});
  }

  const saver = createDebouncedSaver<Tab>(persist);

  /** Lee de la vista la posición de la pestaña activa y deja pendiente guardarla. */
  function captureActive(): void {
    const tab = active;
    if (!tab || !viewer) return;
    tab.place = viewer.currentPosition();
    saver.schedule(tab);
  }

  /** Guarda ya (cambiar o cerrar pestaña, ocultar la página, cerrar la app). */
  async function flushPosition(): Promise<void> {
    captureActive();
    saver.flush();
    await lastSave;
  }

  async function refreshRecents(): Promise<void> {
    try {
      recents = await platform.recentFiles();
    } catch {
      recents = [];
    }
  }

  /** Un fichero que no llegó a abrirse no se queda en recientes (los que se abrieron alguna vez, sí). */
  async function forgetIfNeverOpened(key: string): Promise<void> {
    try {
      const entry = (await platform.recentFiles()).find((e) => e.key === key);
      if (entry && entry.identity === null) await platform.forgetRecent(key);
    } catch {
      // Sin recientes no hay nada que olvidar.
    }
  }

  /** El gancho de guardar de la plataforma (solo en Chromium, con `?harness`). */
  function testing(): PlatformTesting {
    if (!platform.testing) throw new Error('Sin OPFS: el gancho de guardar es de Chromium.');
    return platform.testing;
  }

  // --- Abrir (F-01) ---

  function startTimer() {
    performance.clearMarks(MARK_OPEN);
    performance.clearMarks(MARK_FIRST_PAGE);
    performance.clearMeasures(MEASURE_FIRST_PAGE);
    performance.mark(MARK_OPEN);
    firstPainted = false;
  }

  async function failed(file: OpenedFile, error: unknown): Promise<void> {
    await forgetIfNeverOpened(file.key);
    const code = error instanceof EngineError ? error.code : 'unknown';
    notice = { key: ERROR_KEYS[code] ?? 'error.unknown', values: { name: file.name } };
    void refreshRecents();
  }

  /** El documento ya está en el motor: pestaña nueva, en su posición guardada. */
  async function finishOpen(file: OpenedFile, docId: DocumentId, password?: string): Promise<void> {
    const [sizes, fileId] = await Promise.all([engine.pageSizes(docId), engine.fileId(docId)]);
    const identity = documentIdentity(fileId, file);
    const list = await platform.recentFiles().catch(() => []);
    // Mismo /ID en otra ruta: movido si esa ruta ya no existe, copia si sigue (F-07). Si no se puede
    // saber, se da por copia y no se pierde nada.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local y de un solo uso, no es estado
    const stillThere = new Set<string>();
    for (const entry of sameDocumentElsewhere(list, file.key, identity)) {
      if (await platform.recentExists(entry).catch(() => true)) stillThere.add(entry.key);
    }
    const { position, forget } = restoreFor(list, file.key, identity, stillThere);
    for (const key of forget) await platform.forgetRecent(key).catch(() => {});
    captureActive();
    saver.flush();
    const view = $state({ zoom: position?.zoom ?? DEFAULT_ZOOM, rotation: 0 as Rotation });
    const tab: Tab = {
      uid: nextUid++,
      key: file.key,
      name: file.name,
      docId,
      sizes,
      identity,
      place: position && { page: position.page, offset: position.offset },
      view,
      search: new TabSearch(),
      annotations: new TabAnnotations(engine, docId, sizes.length),
      file,
      password,
      status: 'open',
    };
    focusViewer = true;
    tabs = openTab(tabs, tab).tabs;
    persist(tab);
    void lastSave.then(refreshRecents);
  }

  async function openFile(file: OpenedFile): Promise<void> {
    const existing = findTab(tabs, file.key);
    if (existing) return activate(existing.uid, true);
    if (inFlight.has(file.key)) return;
    inFlight.add(file.key);
    opening = [...opening, file.name];
    notice = null;
    startTimer();
    let docId: DocumentId | null = null;
    let askPassword = false;
    try {
      docId = (await engine.open(file.data)).id;
      await finishOpen(file, docId);
    } catch (error) {
      if (docId !== null) engine.close(docId).catch(() => {});
      if (error instanceof EngineError && error.code === 'password') askPassword = true;
      else await failed(file, error);
    } finally {
      const i = opening.indexOf(file.name);
      opening = opening.filter((_, k) => k !== i);
      if (askPassword) passwordQueue = [...passwordQueue, file];
      else inFlight.delete(file.key);
    }
  }

  /** Prueba una contraseña (F-01). Los bytes del primer intento ya pasaron al motor: se releen. */
  async function tryPassword(password: string): Promise<boolean> {
    const file = passwordFor;
    if (!file) return true;
    let docId: DocumentId;
    try {
      const fresh = await platform.reopen(file);
      startTimer();
      docId = (await engine.open(fresh.data, password)).id;
    } catch (error) {
      if (error instanceof EngineError && error.code === 'password') return false;
      endPassword();
      if (error instanceof EngineError) await failed(file, error);
      else {
        // No se pudo releer el fichero (se borró o se movió mientras se pedía la contraseña).
        await forgetIfNeverOpened(file.key);
        readFailed(error, file.name);
      }
      return true;
    }
    endPassword();
    try {
      await finishOpen(file, docId, password);
    } catch (error) {
      engine.close(docId).catch(() => {});
      await failed(file, error);
    }
    return true;
  }

  function endPassword(): void {
    if (passwordFor) inFlight.delete(passwordFor.key);
    passwordQueue = passwordQueue.slice(1);
  }

  async function cancelPassword(): Promise<void> {
    const file = passwordFor;
    endPassword();
    if (file) await forgetIfNeverOpened(file.key);
    void refreshRecents();
  }

  function readFailed(error: unknown, name: string | null): void {
    const e = ReadError.from(error);
    notice = name ? { key: READ_KEYS[e.code], values: { name } } : { key: 'error.read_unnamed' };
  }

  /** Diálogo de abrir. Se llama sin `await` previo: la web necesita el gesto del usuario. */
  function openDialog(): void {
    platform.open().then(
      (file) => file && openFile(file),
      (error: unknown) => readFailed(error, null),
    );
  }

  function openRecent(entry: RecentFile): void {
    platform.openRecent(entry).then(
      (file) => file && openFile(file),
      async (error: unknown) => {
        if (ReadError.from(error).code === 'not_found')
          await platform.forgetRecent(entry.key).catch(() => {});
        readFailed(error, entry.name);
        void refreshRecents();
      },
    );
  }

  // --- Pestañas (F-06) ---

  function activate(uid: number, focus: boolean): void {
    if (tabs.active === uid) return;
    captureActive();
    saver.flush();
    focusViewer = focus;
    tabs = activateTab(tabs, uid);
  }

  function cycle(step: 1 | -1): void {
    if (tabs.list.length < 2) return;
    captureActive();
    saver.flush();
    focusViewer = true;
    tabs = cycleTab(tabs, step);
  }

  /** ¿Tiene la pestaña cambios sin guardar? Antes, lo escrito en el editor de nota entra en la cola. */
  async function hasUnsaved(tab: Tab): Promise<boolean> {
    if (tab.status !== 'open') return false;
    if (tab === active) viewer?.applyNote();
    await tab.annotations.settled();
    return tab.annotations.dirty;
  }

  /** Pregunta qué hacer con los cambios de una pestaña. Una pregunta nueva cancela la que hubiera. */
  function askUnsaved(tab: Tab): Promise<UnsavedAnswer> {
    unsavedQuestion?.answer('cancel');
    return new Promise((resolve) => {
      unsavedQuestion = {
        name: tab.name,
        answer: (answer) => {
          unsavedQuestion = null;
          resolve(answer);
        },
      };
    });
  }

  /** Cerrar una pestaña a petición del usuario (×, Ctrl+W, clic central, menú): con cambios, pregunta
   *  (F-11). Guardar que falla deja la pestaña abierta, con su aviso. */
  async function requestClose(uid: number): Promise<void> {
    const tab = tabOf(uid);
    if (!tab) return;
    if (await hasUnsaved(tab)) {
      const answer = await askUnsaved(tab);
      if (answer === 'cancel') return void backToViewer();
      if (answer === 'save' && !(await save(uid, false))) return;
    }
    close(uid);
  }

  /** Cerrar la ventana (escritorio): una pregunta por cada pestaña con cambios, una tras otra, con su
   *  documento a la vista. Cancelar en cualquiera, o un Guardar que falla, deja la app abierta. */
  async function confirmCloseAll(): Promise<boolean> {
    for (const { uid } of tabs.list) {
      const tab = tabOf(uid);
      if (!tab || !(await hasUnsaved(tab))) continue;
      activate(uid, false);
      const answer = await askUnsaved(tab);
      if (answer === 'cancel') return false;
      if (answer === 'save' && !(await save(uid, false))) return false;
    }
    return true;
  }

  function close(uid: number): void {
    const tab = tabs.list.find((t) => t.uid === uid);
    if (!tab) return;
    if (uid === tabs.active) {
      captureActive();
      focusViewer = true;
    }
    saver.flush();
    tabs = closeTab(tabs, uid);
    tab.search.stop();
    tab.annotations.stopList();
    if (tab.status === 'open') engine.close(tab.docId).catch(() => {});
    void lastSave.then(refreshRecents);
  }

  function onPosition(tab: Tab, place: Place): void {
    tab.place = place;
    saver.schedule(tab);
  }

  function onPainted(index: number) {
    if (firstPainted || index !== 0) return;
    firstPainted = true;
    performance.mark(MARK_FIRST_PAGE);
    performance.measure(MEASURE_FIRST_PAGE, MARK_OPEN, MARK_FIRST_PAGE);
  }

  function takeFocusFlag(): boolean {
    const focus = focusViewer;
    focusViewer = false;
    return focus;
  }

  // --- Ver y navegar (F-02, F-03) ---

  /** Zum de la pestaña: se guarda con la posición (F-07). */
  function setZoom(tab: Tab, zoom: Zoom): void {
    tab.view.zoom = zoom;
    saver.schedule(tab);
  }

  function rotate(step: 1 | -1): void {
    if (active) active.view.rotation = nextRotation(active.view.rotation, step);
  }

  function togglePanel(): void {
    if (active) panelOpen = !panelOpen;
  }

  function openGoTo(): void {
    if (active) goToOpen = true;
  }

  /** Cierra un diálogo de la vista y devuelve el foco al área de lectura. */
  async function backToViewer(): Promise<void> {
    await tick();
    viewer?.focus();
  }

  function goToPage(index: number): void {
    goToOpen = false;
    viewer?.goToPage(index);
    void backToViewer();
  }

  function onBookmark(item: OutlineItem): void {
    const tab = active;
    if (!tab || !item.dest) return; // un marcador sin destino no hace nada
    engine.locate(tab.docId, item.dest).then(
      (place) => {
        if (active === tab) viewer?.goToPlace(place);
      },
      () => {},
    );
  }

  /** Un enlace externo de una página: solo `http`, `https` y `mailto`, y solo tras confirmarlo. */
  function onLink(target: LinkTarget): void {
    if (target.kind !== 'uri') return; // lanzar un programa, JavaScript…: nunca (spec, F-03)
    pendingLink = externalUrl(target.uri);
  }

  function openLink(): void {
    const url = pendingLink;
    pendingLink = null;
    // En el mismo gesto del usuario: el navegador no bloquea la pestaña nueva.
    if (url) platform.openExternal(url).catch(() => {});
    void backToViewer();
  }

  function cancelLink(): void {
    pendingLink = null;
    void backToViewer();
  }

  // --- Buscar (F-04) ---

  /** Página desde la que busca una pestaña: la actual si es la activa; si no, donde se dejó. */
  const pageOf = (tab: Tab) => (tab === active ? currentPage : (tab.place?.page ?? 0));

  function search(query: string): void {
    const tab = active;
    if (!tab || tab.status !== 'open') return;
    void tab.search.start(engine, tab.docId, query, tab.sizes.length, pageOf(tab), (match) => {
      if (active === tab) viewer?.showMatch(match);
    });
  }

  /** Siguiente (`1`) o anterior (`-1`), con vuelta al principio (Enter, F3 y sus Shift). */
  function stepSearch(direction: 1 | -1): void {
    const s = active?.search;
    if (!s || s.matches.length === 0) return;
    s.current = stepMatch(s.current, s.matches.length, direction);
    viewer?.showMatch(s.matches[s.current]);
  }

  /** Esc: se cierra la búsqueda, se quitan los resaltados y el foco vuelve a la lectura. */
  function closeSearch(): void {
    active?.search.reset();
    void backToViewer();
  }

  // --- Modo noche (F-08) ---

  function saveSettings(next: Settings): void {
    settings = next;
    stopTheme();
    stopTheme = applyTheme(next.theme);
    platform.saveSettings($state.snapshot(next)).catch(() => {});
  }

  function setTheme(theme: ThemeSetting): void {
    saveSettings({ ...settings, theme });
  }

  /** T: claro ↔ oscuro; desde Sistema, al contrario del que se ve (tasks.md, tabla de atajos). */
  function toggleTheme(): void {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  }

  function toggleInvert(): void {
    saveSettings({ ...settings, invertPages: !settings.invertPages });
  }

  // --- Caída del motor (F-06, P5) ---

  function replaceTab(uid: number, patch: Partial<Tab>): void {
    tabs = { ...tabs, list: tabs.list.map((t) => (t.uid === uid ? { ...t, ...patch } : t)) };
  }

  /**
   * El Worker murió y ya hay otro. La pestaña cuyo documento estaba en curso muestra el aviso y no
   * se reabre (sin bucles de caídas); las demás se reabren solas en su página, su zum y su giro.
   */
  async function recoverFromCrash(suspects: ReadonlySet<DocumentId>): Promise<void> {
    captureActive();
    saver.flush();
    passwordQueue = [];
    inFlight.clear();
    opening = [];
    const lost = tabs.list.filter((t) => t.status === 'open');
    for (const tab of lost) {
      tab.search.stop();
      tab.annotations.stopList();
    }
    tabs = {
      ...tabs,
      list: tabs.list.map((t) =>
        t.status !== 'open' ? t : { ...t, status: suspects.has(t.docId) ? 'failed' : 'reopening' },
      ),
    };
    for (const tab of lost) {
      if (suspects.has(tab.docId)) continue;
      try {
        const fresh = await platform.reopen(tab.file);
        const { id } = await engine.open(fresh.data, tab.password);
        if (!tabs.list.some((t) => t.uid === tab.uid)) {
          engine.close(id).catch(() => {}); // se cerró mientras se reabría
          continue;
        }
        // CA17: con el fichero como se abrió o se guardó, los cambios de la sesión se aplican otra vez al
        // documento nuevo y el historial sigue. Si cambió fuera, se abre lo que hay y se avisa.
        const current = tabOf(tab.uid)?.file ?? tab.file;
        if (fresh.size === current.size && fresh.modified === current.modified)
          await tab.annotations.restore(id);
        else {
          const lost = tab.annotations.dirty;
          tab.annotations.reopened(id);
          replaceTab(tab.uid, { file: { ...current, size: fresh.size, modified: fresh.modified } });
          if (lost) notice = { key: 'error.reopen_changed', values: { name: tab.name } };
        }
        replaceTab(tab.uid, { docId: id, status: 'open' });
        // La búsqueda que se cortó sigue desde donde estaba la pestaña.
        const s = tab.search;
        if (s.query.trim() !== '' && !s.done) {
          void s.start(engine, id, s.query, tab.sizes.length, tab.place?.page ?? 0, (match) => {
            if (active?.uid === tab.uid) viewer?.showMatch(match);
          });
        }
      } catch {
        replaceTab(tab.uid, { status: 'failed' });
        notice = { key: 'error.reopen', values: { name: tab.name } };
      }
    }
  }

  // --- Anotaciones (spec 002, tramo 1) ---

  const markRgb = (name: MarkColor) => rgbOf(MARK_COLORS[name]);

  /** Un cambio de anotaciones: si el motor lo rechaza, se avisa y la página sigue como estaba. */
  function annotate(work: Promise<unknown>): void {
    work.catch(() => (notice = { key: 'error.annotate' }));
  }

  /** Resaltar, Subrayar o Tachar lo seleccionado, con el color elegido (F-09). */
  function markText(tab: Tab, subtype: MarkSubtype, ranges: MarkRange[]): void {
    annotate(tab.annotations.mark(subtype, ranges, markRgb(settings.markColor)));
  }

  /** El color de la siguiente marca, guardado en los ajustes (CA3). */
  function setMarkColor(name: MarkColor): void {
    if (name !== settings.markColor) saveSettings({ ...settings, markColor: name });
  }

  /** Una entrada de la vista Anotaciones: la anotación a la vista y seleccionada. El foco se queda en
   *  la lista (tasks.md, «Vista Anotaciones»). */
  function showEntry(tab: Tab, entry: AnnotationEntry): void {
    tab.annotations.select({ page: entry.page, key: entry.key, subtype: entry.subtype, color: entry.color });
    viewer?.revealPoint(entry.page, entry.top, entry.left);
  }

  /** Deshacer o rehacer el último paso de la pestaña activa, con su página a la vista (P1). */
  async function undoRedo(direction: 'undo' | 'redo'): Promise<void> {
    const tab = active;
    if (!tab || tab.status !== 'open') return;
    try {
      const page = await (direction === 'undo' ? tab.annotations.undo() : tab.annotations.redo());
      if (page !== null && active?.uid === tab.uid) viewer?.revealPage(page);
    } catch {
      notice = { key: 'error.annotate' };
    }
  }

  /** 1 a 5: con texto seleccionado, el color de la siguiente marca; con una anotación seleccionada,
   *  el suyo. */
  function pickColor(tab: Tab, name: MarkColor, textSelected: boolean): void {
    if (textSelected || !tab.annotations.selected) setMarkColor(name);
    else annotate(tab.annotations.setColor(markRgb(name)));
  }

  // --- Notas (spec 002, tramo 2) ---

  /** «Nota» con texto seleccionado: crea el resaltado con el color elegido y abre su nota enseguida
   *  (F-10). Si la selección cruza páginas, la nota va en el de la primera. */
  function noteSelection(tab: Tab, ranges: MarkRange[]): void {
    const color = markRgb(settings.markColor);
    const creating = tab.annotations.mark('Highlight', ranges, color).then((list) => list[0]);
    tab.annotations.editCreating(ranges[0].page, 'Highlight', color, creating);
    annotate(creating);
  }

  /** «Añadir nota» (menú o Mayús+N): el siguiente clic en una página, o Intro, coloca la nota. */
  function startPlacingNote(): void {
    const tab = active?.status === 'open' ? active : null;
    if (!tab) return;
    tab.annotations.select(null);
    tab.annotations.placing = true;
    viewer?.focus();
  }

  /** Coloca la nota suelta y abre su editor enseguida. */
  function placeNote(tab: Tab, page: number, at: { x: number; y: number }): void {
    const creating = tab.annotations.addNote(page, at);
    tab.annotations.editCreating(page, 'Text', NOTE_RGB, creating);
    annotate(creating);
  }

  /** Un clic fuera del documento, de sus pastillas, del editor de nota y de la vista Anotaciones
   *  deselecciona la anotación (F-10). Los de dentro del documento los resuelve el visor. */
  function onWindowPointerDown(event: PointerEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    if (!active?.annotations.selected || !target) return;
    if (target.closest('.viewer, .pill-bar, .note-editor, [data-annotation-list], .menu-root')) return;
    active.annotations.select(null);
  }

  // --- Guardar (spec 002, F-11) ---

  /** Texto del aviso de cada fallo de escritura; los demás, `save.other` («el fichero no ha cambiado»). */
  const SAVE_KEYS: Partial<Record<string, string>> = {
    read_only: 'save.read_only',
    locked: 'save.locked',
    permission_denied: 'save.permission_denied',
    not_allowed: 'save.permission_denied',
    disk_full: 'save.disk_full',
    encryption: 'save.encryption',
  };

  const tabOf = (uid: number) => tabs.list.find((t) => t.uid === uid) ?? null;

  /**
   * Guardar (Ctrl+S) o Guardar como… (Ctrl+Mayús+S) una pestaña. Se llama sin `await` previo: la web
   * pide el permiso o abre el selector con el gesto del usuario. Corre en la cola de cambios de la
   * pestaña (`TabAnnotations.save`): lo que se pida mientras tanto no se pierde. Da `true` si la
   * pestaña queda sin cambios por guardar.
   */
  async function save(uid: number, as: boolean): Promise<boolean> {
    const tab = tabOf(uid);
    if (!tab || tab.status !== 'open') return false;
    // Lo escrito en el editor de nota, antes: entra en la cola delante del guardado.
    if (tab === active) viewer?.applyNote();
    const out: { result: SaveResult | null; nothing: boolean } = { result: null, nothing: false };
    let saved: boolean;
    try {
      saved = await tab.annotations.save(async (changes) => {
        if (!as && changes.length === 0) {
          out.nothing = true;
          return false;
        }
        const current = tabOf(uid);
        if (!current || current.status !== 'open') return false;
        const test = breakEncryption ? { breakEncryption: true } : {};
        breakEncryption = false;
        const produce = () => engine.saveChanges(current.docId, changes, test);
        const result = as
          ? await platform.saveAs(current.file, produce)
          : await platform.save(current.file, produce);
        if (!result) return false; // Guardar como… cancelado
        out.result = result;
        adoptFile(uid, result.file);
        try {
          await engine.markSaved(current.docId, result.data);
        } catch {
          // El fichero está escrito, pero el motor sigue en lo anterior: los cambios se quedan, y el
          // siguiente Guardar los escribe todos otra vez (nunca un anexo sin los de este).
          return false;
        }
        return true;
      });
    } catch (error) {
      saveFailed(uid, error);
      return false;
    }
    if (out.nothing) return true;
    const result = out.result;
    if (!result) return false;
    if (result.downloaded)
      notice = { key: 'save.downloaded', values: { name: result.downloaded }, info: true };
    else if (notice?.title) notice = null; // el aviso de un guardado anterior que falló
    return saved;
  }

  /** La pestaña pasa al fichero escrito: su marca nueva y, con Guardar como…, su nombre y su reciente. */
  function adoptFile(uid: number, file: SaveTarget): void {
    const tab = tabOf(uid);
    if (!tab) return;
    const moved = file.key !== tab.key;
    replaceTab(uid, { key: file.key, name: file.name, file });
    if (!moved) return;
    const updated = tabOf(uid);
    if (updated) persist(updated);
    void lastSave.then(refreshRecents);
  }

  /** El aviso de un guardado que no escribió: qué pasó y, si se puede, otra salida (spec 002, CA12 y
   *  CA13). El documento sigue abierto con sus cambios. */
  function saveFailed(uid: number, error: unknown): void {
    const name = tabOf(uid)?.name ?? '';
    const code = error instanceof WriteError || error instanceof EngineError ? error.code : 'other';
    const saveAs = { key: 'save.save_as', run: () => void save(uid, true) };
    if (code === 'changed') {
      notice = { title: 'save.changed_title', key: 'save.changed', values: { name }, action: saveAs };
      return;
    }
    // En la web, si escribir en el fichero falla, una copia descargada; en el escritorio, otro destino.
    const action =
      code === 'encryption' || code === 'not_a_pdf'
        ? undefined
        : platform.downloadCopy
          ? { key: 'save.download', run: () => void downloadCopy(uid) }
          : saveAs;
    notice = { title: 'save.failed', key: SAVE_KEYS[code] ?? 'save.other', values: { name }, action };
  }

  /** Descarga una copia con los cambios, sin que cuente como guardado (web, CA13). */
  async function downloadCopy(uid: number): Promise<void> {
    const tab = tabOf(uid);
    if (!tab || tab.status !== 'open' || !platform.downloadCopy) return;
    try {
      await tab.annotations.settled();
      const changes = tab.annotations.saveChanges();
      await platform.downloadCopy(tab.file, () => engine.saveChanges(tab.docId, changes));
      notice = { key: 'save.copy_downloaded', values: { name: tab.name }, info: true };
    } catch (error) {
      saveFailed(uid, error);
    }
  }

  /** La acción del aviso: se quita el aviso y se hace, en el mismo clic (el selector lo necesita). */
  function runNoticeAction(): void {
    const action = notice?.action;
    notice = null;
    action?.run();
  }

  // --- Teclado (tabla de atajos, T-09) ---

  /** Dónde está el foco, para los ámbitos de la tabla de atajos. */
  function whereOf(target: Element | null): Where {
    if (target?.matches('input, textarea, [contenteditable]:not([contenteditable="false"])'))
      return target.closest('[role="search"]') ? 'search' : 'field';
    if (target?.closest('.viewer')) return 'reader';
    if (target?.closest('[data-annotation-list]')) return 'annotations';
    return 'app';
  }

  function onKeyDown(event: KeyboardEvent) {
    // Con un diálogo modal, ningún atajo de la app.
    if (passwordFor || goToOpen || pendingLink || unsavedQuestion || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    const where = whereOf(target);
    const tab = active?.status === 'open' ? active : null;
    // «Añadir nota» activo: Esc lo cancela; Intro coloca la nota en el centro de la zona visible.
    if (tab?.annotations.placing && where !== 'search' && where !== 'field') {
      if (event.key === 'Escape') {
        event.preventDefault();
        tab.annotations.placing = false;
        return;
      }
      if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        viewer?.placeNoteInView();
        return;
      }
    }
    // Esc deselecciona la anotación (F-10); en un campo, el campo manda.
    if (event.key === 'Escape' && tab?.annotations.selected && where !== 'search' && where !== 'field') {
      event.preventDefault();
      tab.annotations.select(null);
      return;
    }
    const textSelected = tab !== null && (viewer?.hasTextSelection() ?? false);
    const state = { text: textSelected, annotation: tab?.annotations.selected != null };
    const action = matchShortcut(event, platform.kind, where, { mac, state });
    const color = MARK_ACTIONS.findIndex((a) => a === action);
    if (color >= 0) {
      if (!tab) return;
      event.preventDefault();
      pickColor(tab, MARK_COLOR_NAMES[color], textSelected);
      return;
    }
    switch (action) {
      case 'open':
        event.preventDefault();
        openDialog();
        break;
      case 'closeTab':
        event.preventDefault();
        if (active) void requestClose(active.uid);
        break;
      case 'nextTab':
        event.preventDefault();
        cycle(1);
        break;
      case 'previousTab':
        event.preventDefault();
        cycle(-1);
        break;
      // Sin el zum propio del navegador, haya o no documento.
      case 'zoomIn':
        event.preventDefault();
        viewer?.zoomStep(1);
        break;
      case 'zoomOut':
        event.preventDefault();
        viewer?.zoomStep(-1);
        break;
      case 'goToPage':
        event.preventDefault();
        openGoTo();
        break;
      case 'togglePanel':
        event.preventDefault();
        togglePanel();
        break;
      case 'rotateRight':
        event.preventDefault();
        rotate(1);
        break;
      case 'rotateLeft':
        event.preventDefault();
        rotate(-1);
        break;
      // La búsqueda de la app sustituye a la del navegador, que no ve el texto pintado (tasks.md).
      case 'find':
        event.preventDefault();
        searchBox?.focus();
        break;
      case 'findNext':
        event.preventDefault();
        stepSearch(1);
        break;
      case 'findPrevious':
        event.preventDefault();
        stepSearch(-1);
        break;
      case 'toggleTheme':
        event.preventDefault();
        toggleTheme();
        break;
      case 'invertPages':
        event.preventDefault();
        toggleInvert();
        break;
      // Guardar y Guardar como… (F-11); nunca el «Guardar página» del navegador.
      case 'save':
      case 'saveAs':
        event.preventDefault();
        if (active) void save(active.uid, action === 'saveAs');
        break;
      case 'undo':
        event.preventDefault();
        void undoRedo('undo');
        break;
      case 'redo':
        event.preventDefault();
        void undoRedo('redo');
        break;
      case 'highlight':
        if (viewer?.markSelection('Highlight')) event.preventDefault();
        break;
      case 'underline':
        if (viewer?.markSelection('Underline')) event.preventDefault();
        break;
      case 'strikeOut':
        if (viewer?.markSelection('StrikeOut')) event.preventDefault();
        break;
      case 'deleteAnnotation':
        if (!tab) break;
        event.preventDefault();
        annotate(tab.annotations.remove());
        break;
      // N: con texto seleccionado, el resaltado y su nota; con una anotación seleccionada, su nota.
      case 'note':
        if (!tab) break;
        event.preventDefault();
        if (!(textSelected && viewer?.noteSelection())) annotate(tab.annotations.editSelected());
        break;
      case 'addNote':
        event.preventDefault();
        startPlacingNote();
        break;
    }
  }

  function onTabMouseDown(event: MouseEvent) {
    if (event.button === 1) event.preventDefault(); // sin el desplazamiento automático del clic central
  }

  function onTabAuxClick(event: MouseEvent, uid: number) {
    if (event.button !== 1) return;
    event.preventDefault();
    void requestClose(uid);
  }

  onMount(() => {
    engine.onCrash = (_, suspects) => void recoverFromCrash(suspects);
    const stopListening = platform.onOpenRequest({
      hover: (value) => (hovering = value),
      file: (file) => void openFile(file),
      error: (error, name) => readFailed(error, name),
    });
    platform.onClose({
      // Con el editor de nota abierto puede haber texto aún sin aplicar: también se pregunta.
      pending: () => anyUnsaved || active?.annotations.editing != null,
      confirm: confirmCloseAll,
      flush: flushPosition,
    });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flushPosition();
    };
    const onPageHide = () => void flushPosition();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pointerdown', onWindowPointerDown, true);
    const stopPageZoom = platform.kind === 'desktop' ? blockPageZoom() : () => {};

    platform.readSettings().then(
      (saved) => {
        settings = saved;
        stopTheme();
        stopTheme = applyTheme(saved.theme);
      },
      () => {},
    );
    void refreshRecents();
    platform.startupFile().then(
      (file) => file && openFile(file),
      (error: unknown) => readFailed(error, null),
    );

    if (harness) {
      // Solo con `?harness` en la URL (tests de extremo a extremo): el motor, la plataforma, las
      // pestañas y la posición guardada de la activa.
      Object.assign(window, {
        __harness: {
          engine,
          platform,
          docId: () => active?.docId ?? null,
          tabs: () =>
            tabs.list.map((t) => ({
              docId: t.docId,
              name: t.name,
              key: t.key,
              status: t.status,
              page: t === active ? currentPage : (t.place?.page ?? 0),
              zoom: $state.snapshot(t.view.zoom),
              rotation: t.view.rotation,
            })),
          search: () => {
            const s = active?.search;
            return s ? { query: s.query, count: s.matches.length, current: s.current, done: s.done } : null;
          },
          // Spec 002: la anotación seleccionada, la vista Anotaciones, el historial y los cambios netos.
          annotations: () => {
            const a = active?.annotations;
            if (!a) return null;
            return {
              selected: $state.snapshot(a.selected),
              entries: $state.snapshot(a.entries),
              listDone: a.baseDone,
            };
          },
          // El historial y la cola, cuando terminan los cambios ya pedidos (cerrar una nota, Ctrl+Z…):
          // lo que se ve al instante depende de lo rápido que conteste el motor.
          history: async () => {
            const a = active?.annotations;
            if (!a) return null;
            await a.settled();
            return { undo: a.done.length, redo: a.undone.length };
          },
          settled: () => active?.annotations.settled() ?? Promise.resolve(),
          dirty: () => active?.annotations.dirty ?? false,
          // Los cambios netos de la pestaña activa como los aplica el motor al guardar (D-02).
          changes: async () => {
            const a = active?.annotations;
            if (!a) return [];
            await a.settled();
            return a.saveChanges();
          },
          // CA21: una petición lenta sobre ese documento y la caída del Worker por el camino de una real.
          killWorker: (docId: DocumentId, afterMs = 300) =>
            engine.crashForTest(docId, afterMs).catch(() => {}),
          // Spec 002, tramo 3 (D-03): guardar en Chromium por el OPFS, fallos simulados y el cifrado.
          useOpfs: async (name: string) => {
            const tab = active;
            if (!tab || !platform.testing) throw new Error('useOpfs: sin pestaña o sin OPFS');
            const opfs = await platform.testing.opfsFile(name, await engine.saveChanges(tab.docId, []));
            // Misma clave: la pestaña y su reciente siguen siendo ese documento.
            replaceTab(tab.uid, { file: { ...opfs, key: tab.key } });
          },
          saveAsTarget: (name: string) => testing().saveAsTarget(name),
          opfsBytes: async (name: string) => {
            const bytes = await testing().opfsBytes(name);
            return bytes && Array.from(bytes);
          },
          writeOpfs: (name: string, bytes: number[]) => testing().writeOpfs(name, new Uint8Array(bytes)),
          failNextWrite: (kind: 'permission' | 'quota') => testing().failNextWrite(kind),
          breakEncryption: () => (breakEncryption = true),
          // Tramo 3 (D-03): montajes del visor, las páginas y la capa de texto, y el motivo de cada
          // montaje de la capa; `traceNote` deja una marca de la prueba entre ellos.
          mounts: () => mountEvents(),
          // Las anotaciones de una página como las usa el clic para seleccionar: un clic justo después
          // de marcar o de abrir llega antes de que estén.
          pageAnnotations: (index: number) => (viewer?.annotationsOn(index) ?? []).map((a) => a.subtype),
          textLayers: () => layerMounts(mountEvents()),
          // La revisión de una página de la pestaña activa: sube con cada cambio de sus anotaciones, y
          // la página se repinta con ella (el pintado la apunta en la traza).
          pageRevision: (index: number) => active?.annotations.revision(index) ?? 0,
          traceNote: (label: string) =>
            noteMount({ what: 'note', mounted: false, doc: active?.docId ?? null, detail: label }),
          savedPosition: async () => {
            const key = active?.key;
            if (!key) return null;
            return (await platform.recentFiles()).find((e) => e.key === key)?.position ?? null;
          },
        },
      });
    }
    return () => {
      stopListening();
      stopTheme();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pointerdown', onWindowPointerDown, true);
      stopPageZoom();
    };
  });

  /**
   * Escritorio: el pellizco de WebView2 está activo para que llegue al visor como Ctrl+rueda (CA4;
   * src-tauri, `enable_pinch`), pero su zum de página nunca amplía la interfaz. Fuera del visor,
   * Ctrl+rueda y el pellizco del touchpad no hacen nada; el táctil no pellizca la interfaz.
   */
  function blockPageZoom(): () => void {
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    const root = document.documentElement;
    root.style.touchAction = 'pan-x pan-y';
    return () => {
      window.removeEventListener('wheel', onWheel);
      root.style.touchAction = '';
    };
  }
</script>

<svelte:window onkeydown={onKeyDown} />

<div class="app">
  <header class="bar">
    <div class="tabs" role="tablist" aria-label={t('tabs.label')}>
      {#each tabs.list as tab (tab.uid)}
        <div
          class="tab"
          class:active={tab.uid === tabs.active}
          role="presentation"
          onmousedown={onTabMouseDown}
          onauxclick={(e) => onTabAuxClick(e, tab.uid)}
        >
          <button
            type="button"
            role="tab"
            class="tab-name"
            aria-selected={tab.uid === tabs.active}
            title={tab.annotations.dirty ? `${tab.name} · ${t('tabs.unsaved')}` : tab.name}
            onclick={() => activate(tab.uid, false)}
          >
            {#if tab.annotations.dirty}
              <!-- Cambios sin guardar (spec 002, «Aspecto»): un punto de acento de 8 px con su ayuda. -->
              <span class="unsaved" title={t('tabs.unsaved')} aria-hidden="true"></span>
            {/if}
            {tab.name}
          </button>
          <button
            type="button"
            class="tab-close"
            aria-label={t('tabs.close', { name: tab.name })}
            title={t('tabs.close', { name: tab.name })}
            onclick={() => void requestClose(tab.uid)}
          >
            <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          </button>
        </div>
      {/each}
    </div>
    {#if active}
      {@const tab = active}
      {#key tab.uid}
        <SearchBox
          bind:this={searchBox}
          query={tab.search.query}
          current={tab.search.current}
          total={tab.search.matches.length}
          done={tab.search.done}
          keys={searchKeys}
          oninput={search}
          onstep={stepSearch}
          onclose={closeSearch}
        />
      {/key}
      <ZoomControl zoom={tab.view.zoom} onchange={(zoom) => setZoom(tab, zoom)} />
    {/if}
    <Menu
      {recents}
      {openKey}
      {closeKey}
      {viewKeys}
      {nightKeys}
      theme={settings.theme}
      invert={settings.invertPages}
      ontheme={setTheme}
      oninvert={toggleInvert}
      canClose={active !== null}
      {saveKeys}
      canSave={active?.status === 'open' && active.annotations.dirty}
      onsave={() => active && void save(active.uid, false)}
      onsaveas={() => active && void save(active.uid, true)}
      {editKeys}
      canUndo={active?.status === 'open' && active.annotations.canUndo}
      canRedo={active?.status === 'open' && active.annotations.canRedo}
      onundo={() => void undoRedo('undo')}
      onredo={() => void undoRedo('redo')}
      onaddnote={startPlacingNote}
      onshow={refreshRecents}
      onopen={openDialog}
      onrecent={openRecent}
      onclosetab={() => active && void requestClose(active.uid)}
      ongotopage={openGoTo}
      ontogglepanel={togglePanel}
      onrotate={rotate}
    />
  </header>

  {#if notice}
    <div class="notice" class:info={notice.info} role={notice.info ? 'status' : 'alert'}>
      <span class="notice-text">
        {#if notice.title}<strong>{t(notice.title, notice.values)}</strong>{/if}
        {t(notice.key, notice.values)}
      </span>
      {#if notice.action}
        <button type="button" class="notice-action" onclick={runNoticeAction}>{t(notice.action.key)}</button>
      {/if}
      <button
        type="button"
        class="notice-close"
        onclick={() => (notice = null)}
        aria-label={t('notice.dismiss')}
      >
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
          <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  {/if}

  <main class="main">
    {#if active && active.status !== 'open'}
      {@const tab = active}
      <!-- Caída del motor (F-06): la pestaña en curso muestra el aviso; las demás, mientras se reabren. -->
      {#if tab.status === 'failed'}
        <div class="tab-failure" role="alert">{t('error.engine_crashed_tab', { name: tab.name })}</div>
      {:else}
        <p class="status" role="status">{t('status.opening', { name: tab.name })}</p>
      {/if}
    {:else if active}
      {@const tab = active}
      {#if panelOpen}
        <SidePanel
          {engine}
          id={tab.docId}
          sizes={tab.sizes}
          rotation={tab.view.rotation}
          invert={settings.invertPages}
          current={currentPage}
          bind:view={panelView}
          annotations={tab.annotations}
          onpage={(index) => viewer?.goToPage(index)}
          onbookmark={onBookmark}
          onannotation={(entry) => showEntry(tab, entry)}
        />
      {/if}
      {#key tab.uid}
        <Viewer
          bind:this={viewer}
          {engine}
          id={tab.docId}
          name={tab.name}
          sizes={tab.sizes}
          zoom={tab.view.zoom}
          rotation={tab.view.rotation}
          initial={tab.place}
          autofocus={takeFocusFlag()}
          invert={settings.invertPages}
          matches={tab.search.matches}
          currentMatch={tab.search.current}
          onpainted={onPainted}
          onposition={(place) => onPosition(tab, place)}
          onzoom={(zoom) => setZoom(tab, zoom)}
          onpage={(index) => (currentPage = index)}
          onlink={onLink}
          revisionOf={(index) => tab.annotations.revision(index)}
          selectedAnnotation={tab.annotations.selected}
          markColor={settings.markColor}
          {markKeys}
          onmark={(subtype, ranges) => markText(tab, subtype, ranges)}
          onmarkcolor={setMarkColor}
          onselectannotation={(annotation) => tab.annotations.select(annotation)}
          onannotationcolor={(name) => annotate(tab.annotations.setColor(markRgb(name)))}
          ondeleteannotation={() => annotate(tab.annotations.remove())}
          noteEditor={tab.annotations.editing}
          {noteKeys}
          {mac}
          placingNote={tab.annotations.placing}
          onnote={(ranges) => noteSelection(tab, ranges)}
          onannotationnote={() => annotate(tab.annotations.editSelected())}
          onnoteclose={(text) => annotate(tab.annotations.closeNote(text))}
          onplacenote={(page, at) => placeNote(tab, page, at)}
        />
      {/key}
    {:else}
      <EmptyScreen {recents} {openKey} onopen={openDialog} onrecent={openRecent} />
    {/if}
    {#if opening.length > 0}
      <p class="status" role="status">{t('status.opening', { name: opening[opening.length - 1] })}</p>
    {/if}
  </main>

  {#if hovering}
    <div class="drop-hint"><p>{t('drop.hint')}</p></div>
  {/if}
</div>

{#if unsavedQuestion}
  {@const question = unsavedQuestion}
  <UnsavedDialog
    name={question.name}
    onsave={() => question.answer('save')}
    ondiscard={() => question.answer('discard')}
    oncancel={() => question.answer('cancel')}
  />
{/if}

{#if passwordFor}
  {#key passwordFor}
    <PasswordDialog name={passwordFor.name} onsubmit={tryPassword} oncancel={cancelPassword} />
  {/key}
{/if}

{#if goToOpen && active}
  <GoToDialog
    count={active.sizes.length}
    current={currentPage + 1}
    ongo={goToPage}
    oncancel={() => {
      goToOpen = false;
      void backToViewer();
    }}
  />
{/if}

{#if pendingLink}
  <LinkDialog
    url={pendingLink}
    desktop={platform.kind === 'desktop'}
    onopen={openLink}
    oncancel={cancelLink}
  />
{/if}

<style>
  :global(html),
  :global(body) {
    margin: 0;
    height: 100%;
    font-family: system-ui, sans-serif;
    font-size: 14px;
    background: var(--surface);
    color: var(--text);
  }
  :global(#app) {
    height: 100%;
  }
  :global(button) {
    font: inherit;
    cursor: default;
  }
  :global(button.primary) {
    padding: 0.4rem 0.9rem;
    border: 1px solid var(--accent);
    border-radius: 6px;
    background: var(--accent);
    color: var(--surface);
  }
  :global(button:not(.primary, [role='tab'], [role='menuitem'], .tab-close, .menu-button)) {
    padding: 0.35rem 0.8rem;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
  }
  :global(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .bar {
    display: flex;
    align-items: stretch;
    gap: 0.5rem;
    box-sizing: border-box;
    height: 40px;
    padding: 0 6px 0 0;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    flex-shrink: 0;
  }
  .tabs {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: stretch;
    overflow: hidden;
  }
  .tab {
    display: flex;
    align-items: center;
    min-width: 4.5rem;
    max-width: 14rem;
    flex: 0 1 14rem;
    box-sizing: border-box;
    border-top: 2px solid transparent;
    border-right: 1px solid var(--border);
    color: var(--text-secondary);
  }
  .tab.active {
    border-top-color: var(--accent);
    background: var(--reading);
    color: var(--text);
  }
  .tab-name {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 0.25rem 0 0.75rem;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .unsaved {
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 6px;
    border-radius: 50%;
    background: var(--accent);
    vertical-align: middle;
  }
  .tab-close {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    margin-right: 6px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
  }
  .tab-close:hover {
    background: var(--border);
  }
  .notice {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    padding: 0.5rem 0.75rem;
    background: var(--error-background);
    color: var(--error-text);
    flex-shrink: 0;
  }
  .notice.info {
    background: var(--surface);
    color: var(--text);
    border-bottom: 1px solid var(--border);
  }
  .notice-text {
    flex: 1;
  }
  .notice-text strong {
    margin-right: 0.4rem;
  }
  .notice-close {
    display: grid;
    place-items: center;
    padding: 0.3rem;
    border: 0;
    background: transparent;
    color: inherit;
  }
  .notice-action {
    flex: none;
    padding: 0.25rem 0.7rem;
    border: 1px solid currentColor;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  .main {
    position: relative;
    display: flex;
    flex-direction: row;
    flex: 1;
    min-height: 0;
  }
  .status {
    position: absolute;
    bottom: 1rem;
    left: 50%;
    transform: translateX(-50%);
    margin: 0;
    padding: 0.35rem 0.8rem;
    border-radius: 999px;
    background: rgb(20 20 20 / 80%);
    color: #fff;
  }
  .tab-failure {
    flex: 1;
    align-self: flex-start;
    margin: 2rem;
    padding: 0.75rem 1rem;
    border-radius: 6px;
    background: var(--error-background);
    color: var(--error-text);
  }
  .drop-hint {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: grid;
    place-items: center;
    pointer-events: none;
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    outline: 3px dashed var(--accent);
    outline-offset: -10px;
  }
  .drop-hint p {
    padding: 0.6rem 1.2rem;
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    font-size: 1.1rem;
  }
</style>
