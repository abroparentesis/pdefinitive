/**
 * Contrato del motor (ADR-002): tipos compartidos entre el hilo de la interfaz y el Worker.
 * Todo es asíncrono y por identificador de documento.
 */

export type DocumentId = number;

/** Tamaño de una página en puntos PDF (1/72 de pulgada), ya girada según su /Rotate. */
export interface Size {
  width: number;
  height: number;
}

/**
 * Tamaño en píxeles del mapa de bits de `render` para una página de `size` puntos a `scale` píxeles
 * por punto. Es la cuenta del motor: la interfaz la usa para que el lienzo mida exactamente eso.
 */
export function bitmapSize(size: Size, scale: number): Size {
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

/** Giro de la vista, en grados a la derecha (F-02). Solo la vista: el fichero no cambia. */
export type Rotation = 0 | 90 | 180 | 270;

export const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

/** Tamaño de la página tal como se ve con el giro: a 90° y 270°, ancho y alto se intercambian. */
export function rotatedSize(size: Size, rotation: Rotation): Size {
  return rotation % 180 === 0 ? size : { width: size.height, height: size.width };
}

/** Región de una página pintada (una tesela): en píxeles de dispositivo del mapa de bits entero, ya
 *  girado, con origen arriba a la izquierda. */
export interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Página pintada (ADR-007): RGBA, `width * height * 4` bytes, en un ArrayBuffer que el Worker
 * transfiere sin copia. Una vez pintado, la interfaz lo devuelve con `Engine.recycle`.
 */
export interface RenderedPage {
  width: number;
  height: number;
  pixels: ArrayBuffer;
}

/** Rectángulo en el espacio de usuario PDF de la página: puntos, origen abajo a la izquierda. */
export interface Rect {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

export interface OpenDocument {
  id: DocumentId;
  pageCount: number;
}

/** Color RGB 0–255, sin opacidad: el de las anotaciones de la spec 002 (`/CA` 1). */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Marcas de texto que crea y edita la app (spec 002, F-09). */
export const MARK_SUBTYPES = ['Highlight', 'Underline', 'StrikeOut'] as const;
export type MarkSubtype = (typeof MARK_SUBTYPES)[number];
/** Tipos que se seleccionan, se editan y se listan (tasks.md, «Anotaciones en el motor»). */
export type EditableSubtype = MarkSubtype | 'Text';

/**
 * Identidad de una anotación en su página (tasks.md, «Identidad»): `nm:<NM>` si su `/NM` es único en
 * la página; si no, `obj:<número de objeto>`. La misma en el documento de la vista y en cualquier otro
 * abierto con los mismos bytes.
 */
export type AnnotationKey = string;

/** Una anotación de una página del documento de la vista. Las ocultas (marca `Hidden` o `NoView`) y
 *  los `Popup` no salen: un `Popup` es parte de su anotación. */
export interface Annotation {
  /** `null`: sin `/NM` único ni número de objeto; se ve, pero no se edita. */
  key: AnnotationKey | null;
  subtype: string;
  /** Se selecciona, se edita y se lista (los tipos editables, con identidad). */
  editable: boolean;
  /** `/C`, o `null` si no lo tiene. */
  color: Rgb | null;
  /** Cajas en la página mostrada: una por cuadrilátero en las marcas; el rectángulo en las demás. */
  areas: Area[];
  /** `/Contents`: la nota. */
  contents: string;
}

/** Una entrada de la vista Anotaciones (spec 002), leída del fichero tal como está guardado. */
export interface AnnotationEntry {
  key: AnnotationKey;
  subtype: EditableSubtype;
  /** Página, desde 0. */
  page: number;
  color: Rgb | null;
  /** Esquina superior izquierda de su caja en la página mostrada (fracciones), para ordenar. */
  top: number;
  left: number;
  /** Texto marcado (vacío en una nota suelta) y comienzo de la nota, recortados a 200 caracteres. */
  text: string;
  contents: string;
}

/** Caracteres de PDFium de una página: `[start, start + count)`, como en `TextRun`. */
export interface CharRange {
  start: number;
  count: number;
}

/** Una marca nueva (spec 002, F-09): sobre un rango de caracteres de la selección o, para rehacer y
 *  para D-02, sobre los cuadriláteros que ya se calcularon. */
export interface NewMark {
  subtype: MarkSubtype;
  /** `/NM` propio: `pdefinitive-` y un UUID. */
  name: string;
  color: Rgb;
  chars?: CharRange;
  quads?: Rect[];
  /** Su nota: el texto va en `/Contents`, con un `Popup` enlazado (F-10). Vacía o sin dar, ninguna. */
  contents?: string;
}

/** Una nota suelta (spec 002, F-10): una anotación `Text` de 20 × 20 pt con su icono de bocadillo
 *  amarillo y su `Popup`. */
export interface NewNote {
  subtype: 'Text';
  name: string;
  /** Esquina superior izquierda del icono en la página mostrada, en fracciones desde arriba a la
   *  izquierda (el clic, o el centro de la zona visible). */
  at?: { x: number; y: number };
  /** O el rectángulo que dio la operación, en el espacio de usuario (rehacer, D-02). */
  rect?: Rect;
  contents?: string;
}

export type NewAnnotation = NewMark | NewNote;

/**
 * Un cambio neto que se aplica al guardar (D-02; tasks.md, «Lista de cambios, deshacer y D-02»), en
 * un documento aparte abierto con los bytes guardados: crear (con los cuadriláteros o el rectángulo
 * que dio la vista), editar y borrar de verdad, con su `Popup`. Lo que se edita o se borra es siempre
 * una anotación de esos bytes: lo creado y editado en la sesión llega como crear con lo último.
 */
export type SaveChange =
  | { kind: 'create'; page: number; annotation: NewAnnotation }
  | { kind: 'edit'; page: number; key: AnnotationKey; edit: AnnotationEdit }
  | { kind: 'delete'; page: number; key: AnnotationKey };

/** Lo que cambia de una anotación: el color (solo las marcas) y el texto de su nota. */
export interface AnnotationEdit {
  color?: Rgb;
  contents?: string;
}

/** Destino en el documento: página (desde 0) y, si lo trae, el punto que va arriba a la izquierda,
 *  en el espacio de usuario PDF de esa página. `Engine.locate` lo lleva a la página mostrada. */
export interface Destination {
  page: number;
  x: number | null;
  y: number | null;
}

/** Destino en la página mostrada (con su /Rotate y su caja): fracción del ancho y del alto, desde
 *  arriba a la izquierda; `null` donde el destino no da posición. */
export interface Place {
  page: number;
  left: number | null;
  top: number | null;
}

export interface OutlineItem {
  title: string;
  dest: Destination | null;
  children: OutlineItem[];
}

/** Lo que hace un enlace. De las acciones que no son ir a un destino ni una URI, solo el tipo:
 *  la app no las ejecuta nunca (spec, F-03). */
export type LinkTarget =
  | { kind: 'internal'; dest: Destination }
  | { kind: 'uri'; uri: string }
  | { kind: 'other'; action: 'launch' | 'remote' | 'embedded' | 'unsupported' };

/** Caja en la página mostrada (con su /Rotate y su caja): fracciones de su ancho y su alto, desde
 *  arriba a la izquierda. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PageLink {
  /** En puntos, en el espacio de usuario de la página. */
  rect: Rect;
  /** Dónde se ve en la página, sin el giro de la vista. */
  area: Area;
  target: LinkTarget;
}

/** Una coincidencia de la búsqueda (F-04): su página (desde 0) y sus cajas en la página mostrada,
 *  una por tramo de línea. */
export interface SearchMatch {
  page: number;
  areas: Area[];
}

/** Un trozo de texto de una página, en orden de lectura, con su caja en la página mostrada (F-05).
 *  `newline`: empieza una línea nueva respecto al trozo anterior. */
export interface TextRun {
  text: string;
  area: Area;
  newline: boolean;
  /** Caracteres de PDFium del trozo: la selección se traduce a un rango de ellos (spec 002, F-09). */
  start: number;
  count: number;
}

export type ErrorCode =
  | 'format' // el fichero no es un PDF legible
  | 'password' // falta la contraseña o no es correcta
  | 'security' // esquema de seguridad no admitido
  | 'document' // identificador desconocido o ya cerrado
  | 'page' // número de página fuera de rango o página ilegible
  | 'operation' // PDFium rechazó la operación
  | 'cancelled' // la petición quedó obsoleta
  | 'not_a_pdf' // D-04: los bytes que se iban a guardar no abren como PDF
  | 'encryption' // D-02: lo guardado no conserva el cifrado del original; no se escribe (CA14)
  | 'engine_crashed' // el Worker murió; se reinicia solo
  | 'unknown';

export interface SerializedError {
  code: ErrorCode;
  message: string;
}

export class EngineError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

/** Operaciones del Worker: nombre → [argumentos, resultado]. */
export interface Operations {
  open: [{ data: ArrayBuffer; password?: string }, OpenDocument];
  fileId: [{ id: DocumentId }, string | null];
  pageSizes: [{ id: DocumentId }, Size[]];
  // `priority: 'low'`: se atiende cuando no queda ninguna otra petición en la cola (la baja
  // resolución de las páginas que dejan de verse, tasks.md «Pintado a zum alto»).
  // `rotation` y `clip`: el giro de la vista y una tesela (tasks.md «Pintado a zum alto»).
  // `invert`: los colores de la página invertidos (F-08, tasks.md «Invertir páginas»).
  render: [
    {
      id: DocumentId;
      page: number;
      scale: number;
      priority?: 'low';
      rotation?: Rotation;
      clip?: Clip;
      invert?: boolean;
    },
    RenderedPage,
  ];
  // Coincidencias de las páginas [from, to) (F-04): la interfaz pide tramos y cancela al cambiar el
  // texto (tasks.md, «Búsqueda sin acentos»).
  search: [{ id: DocumentId; query: string; from: number; to: number }, SearchMatch[]];
  textRuns: [{ id: DocumentId; page: number }, TextRun[]];
  // Abre y cierra unos bytes sin dejar ningún documento: D-04, antes de mandarlos a guardar.
  verify: [{ data: ArrayBuffer }, void];
  // Solo para el gancho de pruebas (CA21): ocupa el Worker un rato con ese documento y lo hace caer
  // por el mismo camino que un fallo de PDFium.
  crash: [{ id: DocumentId; afterMs: number }, void];
  annotations: [{ id: DocumentId; page: number }, Annotation[]];
  // Spec 002 (tasks.md, «Anotaciones en el motor»): crear, editar y ocultar en el documento de la
  // vista, que nunca borra (borrar oculta) y nunca se guarda.
  // createAnnotation da los cuadriláteros de una marca, o el rectángulo de una nota suelta.
  createAnnotation: [
    { id: DocumentId; page: number; annotation: NewAnnotation },
    { key: AnnotationKey; quads: Rect[] },
  ];
  updateAnnotation: [{ id: DocumentId; page: number; key: AnnotationKey; edit: AnnotationEdit }, void];
  setAnnotationHidden: [{ id: DocumentId; page: number; key: AnnotationKey; hidden: boolean }, void];
  // Entradas de la vista Anotaciones de las páginas [from, to), por tramos como la búsqueda.
  annotationList: [{ id: DocumentId; from: number; to: number }, AnnotationEntry[]];
  outline: [{ id: DocumentId }, OutlineItem[]];
  links: [{ id: DocumentId; page: number }, PageLink[]];
  locate: [{ id: DocumentId; dest: Destination }, Place];
  // D-02: los bytes guardados con los cambios netos, en un anexo incremental, ya comprobados (abren,
  // y conservan el cifrado). `breakEncryption`, solo para el gancho de pruebas (CA14).
  saveChanges: [{ id: DocumentId; changes: SaveChange[]; breakEncryption?: boolean }, ArrayBuffer];
  // Cuando la plataforma confirma la escritura: el documento pasa a esos bytes.
  markSaved: [{ id: DocumentId; data: ArrayBuffer }, void];
  close: [{ id: DocumentId }, void];
}

export type OperationName = keyof Operations;

export type WorkerRequest =
  | { type: 'request'; num: number; op: OperationName; args: Operations[OperationName][0] }
  | { type: 'cancel'; num: number }
  // Píxeles de una página ya pintada, de vuelta al Worker para reutilizarlos (ADR-007).
  | { type: 'recycle'; buffer: ArrayBuffer }
  // La vista en reposo o desplazándose otra vez: en reposo, el Worker no guarda búferes (spare.ts).
  | { type: 'rest'; resting: boolean };

/** Posición en la cola del Worker de la petición que se atiende ahora: la primera sin prioridad baja. */
export function nextInQueue(queue: readonly { args: unknown }[]): number {
  const i = queue.findIndex((q) => (q.args as { priority?: string } | undefined)?.priority !== 'low');
  return i >= 0 ? i : 0;
}

export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'ok'; num: number; result: unknown }
  | { type: 'error'; num: number; error: SerializedError }
  // `num`: la petición que se estaba atendiendo al caer, si se sabe (F-06: su documento no se reabre).
  | { type: 'crashed'; error: SerializedError; num?: number };
