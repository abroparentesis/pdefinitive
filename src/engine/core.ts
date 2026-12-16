/**
 * Operaciones síncronas sobre PDFium (ADR-002). Sin DOM ni mensajes: el Worker las envuelve y los
 * tests las ejercen en Node con el mismo `.wasm`.
 */
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import {
  bitmapSize,
  EngineError,
  rotatedSize,
  ROTATIONS,
  MARK_SUBTYPES,
  type Annotation,
  type AnnotationEntry,
  type AnnotationKey,
  type Area,
  type CharRange,
  type Clip,
  type Destination,
  type DocumentId,
  type EditableSubtype,
  type LinkTarget,
  type AnnotationEdit,
  type NewAnnotation,
  type OpenDocument,
  type OutlineItem,
  type PageLink,
  type Place,
  type Rect,
  type Rgb,
  type Rotation,
  type SaveChange,
  type SearchMatch,
  type Size,
  type TextRun,
} from './protocol';
import { buildAnnex, type AnnexChange } from './annex';
import { findAll, foldPage, foldQuery } from './text';

// Constantes de la API pública de PDFium (fpdfview.h, fpdf_annot.h, fpdf_save.h).
// Al pintar: anotaciones sí, y ninguno de FPDF_RENDER_NO_SMOOTHTEXT, _NO_SMOOTHIMAGE ni
// _NO_SMOOTHPATH (0x1000, 0x2000, 0x4000), que quitan el suavizado.
const FPDF_ANNOT = 0x01;
const FPDF_REVERSE_BYTE_ORDER = 0x10; // pinta en RGBA en vez de BGRA
const FPDF_INCREMENTAL = 1;
const FPDF_REMOVE_SECURITY = 3; // solo el gancho de pruebas de CA14
const FPDF_ANNOT_POPUP = 16;
const FPDF_ANNOT_APPEARANCEMODE_NORMAL = 0;
// Icono de una Text en EPDFAnnot_SetName (0 Comment, 1 Key, 2 Note, 3 Help…): /Name /Comment.
const TEXT_ICON_COMMENT = 0;
const FPDFANNOT_COLORTYPE_COLOR = 0;
const FPDF_ANNOT_FLAG_HIDDEN = 1 << 1;
const FPDF_ANNOT_FLAG_PRINT = 1 << 2;
const FPDF_ANNOT_FLAG_NOVIEW = 1 << 5;
const FILEIDTYPE_PERMANENT = 0;
const OPAQUE_WHITE = 0xffffffff;
// Tipos de acción (fpdf_doc.h). JavaScript y las demás que PDFium no conoce son PDFACTION_UNSUPPORTED.
const PDFACTION_GOTO = 1;
const PDFACTION_REMOTEGOTO = 2;
const PDFACTION_URI = 3;
const PDFACTION_LAUNCH = 4;
const PDFACTION_EMBEDDEDGOTO = 5;

// Topes contra documentos hostiles: un índice o una lista de enlaces sin fin no cuelga el Worker.
const MAX_OUTLINE_ITEMS = 20_000;
const MAX_OUTLINE_DEPTH = 64;
const MAX_LINKS_PER_PAGE = 5_000;
const MAX_RECTS_PER_MATCH = 64;
const MAX_TEXT_RUNS_PER_PAGE = 20_000;
/** Cuadriláteros de una marca: uno por tramo de línea de la selección. */
const MAX_QUADS_PER_MARK = 2_000;
const MAX_ANNOTATIONS_PER_PAGE = 5_000;
const MAX_NAME_LENGTH = 200;
/** Texto marcado y nota de una entrada de la vista Anotaciones: los 200 primeros caracteres. */
const MAX_ENTRY_TEXT = 200;
const cut = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_ENTRY_TEXT);
/** Guion de fin de línea que PDFium une a la palabra (text.ts): al copiar, vuelve a ser un guion. */
// eslint-disable-next-line no-control-regex -- PDFium marca así el guion unido (U+0002 o U+FFFE)
const JOINED_HYPHEN = /[\ufffe\u0002]/g;
const utf16 = new TextDecoder('utf-16le');
/** Lado máximo de la página entera de la que sale una tesela: no se reserva, pero PDFium cuenta en
 *  enteros. */
const MAX_VIRTUAL_SIDE = 1 << 20;
/** Resolución con que `locate` lleva un punto a la página mostrada. */
const LOCATE_UNITS = 100_000;
/**
 * Solape, en píxeles de dispositivo, con que se pinta una tesela por la izquierda y por arriba antes
 * de recortarla. PDFium no da los mismos píxeles al mover el origen del mapa de bits: un glifo que
 * cruza el borde izquierdo o superior sale desplazado (hasta 136 niveles de diferencia en el borde
 * de la tesela) y el suavizado varía en ±1–2 niveles. Con 64 px, medido en los fixtures y en el PDF de
 * 1.005 páginas a escala 1,7–10,7 y con giro, no queda ninguna diferencia mayor de 2 niveles con la
 * página entera, y cuesta un 13 % más pintar cada tesela.
 */
const TILE_MARGIN = 64;

const SUBTYPES = [
  'Unknown', 'Text', 'Link', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine',
  'Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Stamp', 'Caret', 'Ink', 'Popup',
  'FileAttachment', 'Sound', 'Movie', 'Widget', 'Screen', 'PrinterMark', 'TrapNet', 'Watermark',
  'ThreeD', 'RichMedia', 'XFAWidget', 'Redact',
] as const; // prettier-ignore

/** Tipos que se seleccionan, se editan y se listan (spec 002). */
const EDITABLE: ReadonlySet<string> = new Set([...MARK_SUBTYPES, 'Text']);

/** Nota suelta (spec 002, F-10): 20 × 20 pt (unos 26 px a 100 %), amarilla (el amarillo de P2). */
const NOTE_SIZE = 20;
const NOTE_COLOR: Rgb = { r: 255, g: 212, b: 0 };
/** `Popup` de una nota, en pt, y su separación de la anotación. */
const POPUP_SIZE = { width: 180, height: 120 };
const POPUP_GAP = 4;

/** Un rectángulo que llega de fuera (rehacer, D-02): números finitos y no vacío. */
function checkedRect(rect: Rect): Rect {
  const { left, top, right, bottom } = rect ?? ({} as Rect);
  if (![left, top, right, bottom].every((v) => typeof v === 'number' && Number.isFinite(v)))
    throw new EngineError('operation', 'Rectángulo de anotación no válido.');
  if (!(right > left && top > bottom)) throw new EngineError('operation', 'Rectángulo de anotación vacío.');
  return { left, top, right, bottom };
}

/** Flujo de la `/AP` de una nota suelta: un bocadillo amarillo de borde ocre con tres rayas, en las
 *  coordenadas de su rectángulo (la `/BBox` que pone FPDFAnnot_SetAP). */
export function bubbleAppearance(rect: Rect): string {
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  const sx = (rect.right - rect.left) / NOTE_SIZE;
  const sy = (rect.top - rect.bottom) / NOTE_SIZE;
  const p = (x: number, y: number) => `${n(rect.left + x * sx)} ${n(rect.bottom + y * sy)}`;
  const k = 1.66; // curva de las esquinas redondeadas (radio 3)
  const fill = [NOTE_COLOR.r, NOTE_COLOR.g, NOTE_COLOR.b].map((c) => n(c / 255)).join(' ');
  return [
    'q',
    `${fill} rg 0.55 0.42 0 RG 0.8 w 1 j`,
    `${p(4, 19)} m`,
    `${p(16, 19)} l`,
    `${p(16 + k, 19)} ${p(19, 16 + k)} ${p(19, 16)} c`,
    `${p(19, 9)} l`,
    `${p(19, 9 - k)} ${p(16 + k, 6)} ${p(16, 6)} c`,
    `${p(10, 6)} l`,
    `${p(5, 1.5)} l`,
    `${p(6.5, 6)} l`,
    `${p(4, 6)} l`,
    `${p(4 - k, 6)} ${p(1, 9 - k)} ${p(1, 9)} c`,
    `${p(1, 16)} l`,
    `${p(1, 16 + k)} ${p(4 - k, 19)} ${p(4, 19)} c`,
    'h B',
    '0.35 0.27 0 RG 0.9 w 1 J',
    `${p(5.5, 15)} m ${p(14.5, 15)} l S`,
    `${p(5.5, 12.5)} m ${p(14.5, 12.5)} l S`,
    `${p(5.5, 10)} m ${p(11.5, 10)} l S`,
    'Q',
  ].join('\n');
}

/** Fecha PDF (`/M`) en UTC: `D:AAAAMMDDHHmmSSZ`. */
export function pdfDate(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}` +
    `${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`
  );
}

/** Nombre del subtipo de anotación de PDFium. Un dato, no un texto: si llega a la interfaz, pasa por
 *  i18n. Un número fuera de la tabla (una versión de PDFium más nueva) queda como `Unknown(n)`. */
export function subtypeName(subtype: number): string {
  return SUBTYPES[subtype] ?? `Unknown(${subtype})`;
}

/** Límite de píxeles de un mapa de bits pintado (≈ 8.000 × 8.000): evita agotar la memoria del WASM. */
export const MAX_PIXELS = 64_000_000;

export interface RgbaBitmap {
  width: number;
  height: number;
  /** RGBA, `width * height * 4` bytes. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
}

/** Sitio de una anotación en una página: su número de objeto y su índice en `/Annots`. */
interface AnnotPlace {
  object: number;
  index: number;
}

/** Lo que toca un cambio al guardar, sacado del documento de la vista (Core.saveChanges). */
interface SavePlace {
  pageObject: number;
  target: AnnotPlace | null;
  popup: AnnotPlace | null;
}

/** Lo que tocaron los cambios en el documento aparte: lo que lleva el anexo y lo que se comprueba. */
interface Touched {
  /** `null`: no se sabe (una página sin número de objeto), y va todo lo que escriba PDFium. */
  annex: AnnexChange | null;
  /** Números de objeto de las anotaciones de cada página tocada, por el de la página, en orden. */
  annots: Map<number, number[]>;
}

interface OpenEntry {
  doc: number;
  data: number; // memoria del WASM con el fichero: PDFium la lee mientras el documento vive
  size: number;
  password: string; // la búsqueda abre el documento aparte (search)
}

function openError(code: number): EngineError {
  switch (code) {
    case 4:
      return new EngineError('password', 'El documento necesita contraseña.');
    case 5:
      return new EngineError('security', 'El esquema de seguridad del documento no está admitido.');
    case 2:
    case 3:
      return new EngineError('format', 'El fichero no es un PDF legible.');
    default:
      return new EngineError('unknown', `PDFium no pudo abrir el documento (error ${code}).`);
  }
}

/** La región cae entera dentro del mapa de bits, en píxeles enteros. */
function insideBitmap(r: Clip, size: Size): boolean {
  return (
    [r.x, r.y, r.width, r.height].every(Number.isInteger) &&
    r.x >= 0 &&
    r.y >= 0 &&
    r.width >= 1 &&
    r.height >= 1 &&
    r.x + r.width <= size.width &&
    r.y + r.height <= size.height
  );
}

export class Core {
  private readonly docs = new Map<DocumentId, OpenEntry>();
  /** Texto normalizado de cada página ya buscada, por documento (tasks.md, «Búsqueda sin acentos»):
   *  solo el texto, unos 3 MB para 1.000 páginas; se libera al cerrar el documento. */
  private readonly texts = new Map<DocumentId, Map<number, string>>();
  private nextId = 1;

  constructor(private readonly m: WrappedPdfiumModule) {
    m.PDFiumExt_Init();
  }

  private heap(): Uint8Array {
    // La vista se renueva cuando el WASM crece: se pide siempre al módulo, nunca se guarda.
    return (this.m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  }

  private alloc(bytes: number): number {
    const ptr = this.m.pdfium.wasmExports.malloc(bytes);
    if (!ptr) throw new EngineError('operation', 'Sin memoria en el motor.');
    return ptr;
  }

  private free(ptr: number): void {
    this.m.pdfium.wasmExports.free(ptr);
  }

  private entry(id: DocumentId): OpenEntry {
    const entry = this.docs.get(id);
    if (!entry) throw new EngineError('document', `No hay ningún documento abierto con id ${id}.`);
    return entry;
  }

  private withPage<T>(id: DocumentId, page: number, fn: (pagePtr: number) => T): T {
    return this.withDocPage(this.entry(id).doc, page, fn);
  }

  private withDocPage<T>(doc: number, page: number, fn: (pagePtr: number) => T): T {
    const total = this.m.FPDF_GetPageCount(doc);
    if (!Number.isInteger(page) || page < 0 || page >= total) {
      throw new EngineError('page', `Página ${page} fuera de rango (0–${total - 1}).`);
    }
    const pagePtr = this.m.FPDF_LoadPage(doc, page);
    if (!pagePtr) throw new EngineError('page', `PDFium no pudo cargar la página ${page}.`);
    try {
      return fn(pagePtr);
    } finally {
      this.m.FPDF_ClosePage(pagePtr);
    }
  }

  open(bytes: Uint8Array, password = ''): OpenDocument {
    if (bytes.length === 0) throw new EngineError('format', 'El fichero está vacío.');
    const data = this.alloc(bytes.length);
    this.heap().set(bytes, data);
    const doc = this.m.FPDF_LoadMemDocument(data, bytes.length, password);
    if (!doc) {
      const code = this.m.FPDF_GetLastError();
      this.free(data);
      throw openError(code);
    }
    const pageCount = this.m.FPDF_GetPageCount(doc);
    if (pageCount <= 0) {
      this.m.FPDF_CloseDocument(doc);
      this.free(data);
      throw new EngineError('format', 'El documento no tiene páginas.');
    }
    const id = this.nextId++;
    this.docs.set(id, { doc, data, size: bytes.length, password });
    return { id, pageCount };
  }

  /** Primer elemento del /ID del trailer (el permanente, que no cambia al guardar), en hexadecimal;
   *  `null` si el documento no lo tiene. Identifica el documento en recientes (ADR-004). */
  fileId(id: DocumentId): string | null {
    const { doc } = this.entry(id);
    const length = this.m.FPDF_GetFileIdentifier(doc, FILEIDTYPE_PERMANENT, 0, 0);
    if (length <= 1) return null; // solo el NUL final: no hay /ID
    const ptr = this.alloc(length);
    try {
      this.m.FPDF_GetFileIdentifier(doc, FILEIDTYPE_PERMANENT, ptr, length);
      const bytes = this.heap().subarray(ptr, ptr + length - 1);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    } finally {
      this.free(ptr);
    }
  }

  pageSizes(id: DocumentId): Size[] {
    const { doc } = this.entry(id);
    const total = this.m.FPDF_GetPageCount(doc);
    const ptr = this.alloc(8); // FS_SIZEF: dos float
    try {
      const result: Size[] = new Array(total);
      for (let i = 0; i < total; i++) {
        if (!this.m.FPDF_GetPageSizeByIndexF(doc, i, ptr)) {
          throw new EngineError('page', `PDFium no pudo leer el tamaño de la página ${i}.`);
        }
        const f = new Float32Array(this.heap().buffer, ptr, 2);
        result[i] = { width: f[0], height: f[1] };
      }
      return result;
    } finally {
      this.free(ptr);
    }
  }

  /**
   * Pinta una página: los píxeles salen de la memoria del motor a un ArrayBuffer propio, que da
   * `allocate` (el Worker reutiliza los que le devuelve la interfaz, ADR-007).
   *
   * Con `rotation`, girada a la derecha; con `clip`, solo esa región (una tesela). La tesela es la
   * misma transformación que la página entera, movida un número entero de píxeles (el origen del
   * mapa de bits va a `-clip.x, -clip.y`), así que coincide píxel a píxel con su recorte (CA4).
   */
  render(
    id: DocumentId,
    page: number,
    scale: number,
    allocate: (bytes: number) => Uint8ClampedArray<ArrayBuffer> = (bytes) => new Uint8ClampedArray(bytes),
    { rotation = 0, clip, invert = false }: { rotation?: Rotation; clip?: Clip; invert?: boolean } = {},
  ): RgbaBitmap {
    if (!(scale > 0) || !Number.isFinite(scale)) {
      throw new EngineError('operation', `Escala no válida: ${scale}.`);
    }
    if (!ROTATIONS.includes(rotation)) throw new EngineError('operation', `Giro no válido: ${rotation}.`);
    return this.withPage(id, page, (pagePtr) => {
      const full = rotatedSize(
        bitmapSize(
          { width: this.m.FPDF_GetPageWidthF(pagePtr), height: this.m.FPDF_GetPageHeightF(pagePtr) },
          scale,
        ),
        rotation,
      );
      if (Math.max(full.width, full.height) > MAX_VIRTUAL_SIDE) {
        throw new EngineError('operation', `Escala demasiado grande (${full.width} × ${full.height}).`);
      }
      const region = clip ?? { x: 0, y: 0, width: full.width, height: full.height };
      if (!insideBitmap(region, full)) {
        throw new EngineError('operation', `Región fuera de la página: ${JSON.stringify(region)}.`);
      }
      const { width, height } = region;
      // Solape de la tesela a la izquierda y arriba, que luego se descarta (ver TILE_MARGIN).
      const mx = clip ? Math.min(TILE_MARGIN, region.x) : 0;
      const my = clip ? Math.min(TILE_MARGIN, region.y) : 0;
      const drawWidth = width + mx;
      const drawHeight = height + my;
      if (drawWidth * drawHeight > MAX_PIXELS) {
        throw new EngineError('operation', `Mapa de bits demasiado grande (${width} × ${height}).`);
      }
      const bmp = this.m.FPDFBitmap_Create(drawWidth, drawHeight, 1);
      if (!bmp) throw new EngineError('operation', 'Sin memoria para el mapa de bits.');
      try {
        this.m.FPDFBitmap_FillRect(bmp, 0, 0, drawWidth, drawHeight, OPAQUE_WHITE);
        this.m.FPDF_RenderPageBitmap(
          bmp,
          pagePtr,
          -(region.x - mx),
          -(region.y - my),
          full.width,
          full.height,
          rotation / 90,
          FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER,
        );
        const buffer = this.m.FPDFBitmap_GetBuffer(bmp);
        const stride = this.m.FPDFBitmap_GetStride(bmp);
        const heap = this.heap();
        const row = width * 4;
        const pixels = allocate(row * height);
        if (stride === row && mx === 0 && my === 0) {
          pixels.set(heap.subarray(buffer, buffer + row * height));
        } else {
          // Filas con relleno o con solape: se compactan.
          for (let y = 0; y < height; y++) {
            const start = buffer + (y + my) * stride + mx * 4;
            pixels.set(heap.subarray(start, start + row), y * row);
          }
        }
        if (invert) {
          // Modo noche (F-08): RGB invertido, alfa intacto. En little endian (WASM y los navegadores),
          // R es el byte bajo de cada palabra RGBA.
          const words = new Uint32Array(pixels.buffer, pixels.byteOffset, width * height);
          for (let i = 0; i < words.length; i++) words[i] ^= 0x00ffffff;
        }
        return { width, height, pixels };
      } finally {
        this.m.FPDFBitmap_Destroy(bmp);
      }
    });
  }

  // --- Anotaciones de la spec 002 (tasks.md, «Anotaciones en el motor») ---

  /**
   * Anotaciones de una página, en el orden de /Annots, con su identidad, si se editan, su color, sus
   * cajas en la página mostrada y su nota. Ni las ocultas (`Hidden`, `NoView`) ni los `Popup`.
   */
  annotations(id: DocumentId, page: number): Annotation[] {
    return this.withPage(id, page, (pagePtr) => {
      const total = Math.min(MAX_ANNOTATIONS_PER_PAGE, this.m.FPDFPage_GetAnnotCount(pagePtr));
      const names = this.pageNames(pagePtr, total);
      const list: Annotation[] = [];
      const scratch = this.alloc(40);
      try {
        for (let i = 0; i < total; i++) {
          const annot = this.m.FPDFPage_GetAnnot(pagePtr, i);
          if (!annot) continue;
          try {
            const subtype = subtypeName(this.m.FPDFAnnot_GetSubtype(annot));
            const flags = this.m.FPDFAnnot_GetFlags(annot);
            if (subtype === 'Popup' || flags & (FPDF_ANNOT_FLAG_HIDDEN | FPDF_ANNOT_FLAG_NOVIEW)) continue;
            const key = this.keyOf(annot, names[i], names);
            list.push({
              key,
              subtype,
              editable: key !== null && EDITABLE.has(subtype),
              color: this.colorOf(annot, scratch),
              areas: this.annotAreas(pagePtr, annot, scratch),
              contents: this.annotString(annot, 'Contents'),
            });
          } finally {
            this.m.FPDFPage_CloseAnnot(annot);
          }
        }
      } finally {
        this.free(scratch);
      }
      return list;
    });
  }

  /**
   * Crea una marca (spec 002, F-09) o una nota suelta (F-10) con su `/NM`. Una marca va sobre un rango
   * de caracteres (un cuadrilátero por tramo de línea) o sobre cuadriláteros ya calculados; una nota
   * suelta, en un punto de la página mostrada o en un rectángulo ya calculado. Con texto de nota, este
   * va en `/Contents` con un `Popup` enlazado. Marca `Print`, `/M` y su `/AP`. Sin `/T`: la app no sabe
   * ni guarda quién es el usuario. Si algo falla, no queda nada en la página.
   */
  createAnnotation(
    id: DocumentId,
    page: number,
    annotation: NewAnnotation,
  ): { key: AnnotationKey; quads: Rect[] } {
    return this.withPage(id, page, (pagePtr) => this.createOn(pagePtr, annotation, true));
  }

  /**
   * Crea la anotación en una página cargada: la de la vista o, al guardar, la del documento aparte.
   * Con `unique`, comprueba antes que su `/NM` no está ya en la página. Al guardar no: leería todas las
   * anotaciones de la página otra vez por cada una que se crea.
   */
  private createOn(
    pagePtr: number,
    annotation: NewAnnotation,
    unique: boolean,
  ): { key: AnnotationKey; quads: Rect[] } {
    const subtype = annotation?.subtype;
    if (subtype !== 'Text' && !MARK_SUBTYPES.includes(subtype))
      throw new EngineError('operation', `Tipo de anotación desconocido: ${String(subtype)}.`);
    const { name } = annotation;
    if (typeof name !== 'string' || name === '' || name.length > MAX_NAME_LENGTH)
      throw new EngineError('operation', 'Una anotación nueva necesita un /NM.');
    const contents = annotation.contents ?? '';
    if (typeof contents !== 'string') throw new EngineError('operation', 'La nota tiene que ser un texto.');
    if (annotation.subtype !== 'Text') this.checkColor(annotation.color);
    const existing = unique ? this.findAnnot(pagePtr, `nm:${name}`, false) : 0;
    if (existing) {
      this.m.FPDFPage_CloseAnnot(existing);
      throw new EngineError('operation', `Ya hay una anotación con el /NM ${name} en la página.`);
    }
    const scratch = this.alloc(32); // FS_QUADPOINTSF: ocho float; también vale para FS_RECTF
    try {
      const quads =
        annotation.subtype === 'Text'
          ? [annotation.rect ? checkedRect(annotation.rect) : this.noteRect(pagePtr, annotation.at, scratch)]
          : (annotation.quads ?? (annotation.chars ? this.charQuads(pagePtr, annotation.chars) : []));
      if (quads.length === 0 || quads.length > MAX_QUADS_PER_MARK)
        throw new EngineError('operation', 'Una marca necesita al menos un cuadrilátero.');
      const annot = this.m.EPDFPage_CreateAnnot(pagePtr, SUBTYPES.indexOf(annotation.subtype));
      if (!annot) throw new EngineError('operation', 'PDFium no pudo crear la anotación.');
      try {
        if (annotation.subtype === 'Text') {
          const [rect] = quads;
          const { r, g, b } = NOTE_COLOR;
          this.check(this.m.FPDFAnnot_SetColor(annot, FPDFANNOT_COLORTYPE_COLOR, r, g, b, 255));
          this.setRect(annot, rect, scratch);
          this.check(this.m.EPDFAnnot_SetName(annot, TEXT_ICON_COMMENT));
        } else {
          const { r, g, b } = annotation.color;
          this.check(this.m.FPDFAnnot_SetColor(annot, FPDFANNOT_COLORTYPE_COLOR, r, g, b, 255));
          const bounds = { left: Infinity, bottom: Infinity, right: -Infinity, top: -Infinity };
          for (const q of quads) {
            // Orden de /QuadPoints que esperan los lectores: arriba-izq., arriba-der., abajo-izq., abajo-der.
            new Float32Array(this.heap().buffer, scratch, 8).set([
              q.left,
              q.top,
              q.right,
              q.top,
              q.left,
              q.bottom,
              q.right,
              q.bottom,
            ]);
            this.check(this.m.FPDFAnnot_AppendAttachmentPoints(annot, scratch));
            bounds.left = Math.min(bounds.left, q.left);
            bounds.bottom = Math.min(bounds.bottom, q.bottom);
            bounds.right = Math.max(bounds.right, q.right);
            bounds.top = Math.max(bounds.top, q.top);
          }
          this.setRect(annot, bounds, scratch);
        }
        this.check(this.m.FPDFAnnot_SetFlags(annot, FPDF_ANNOT_FLAG_PRINT));
        this.setAnnotString(annot, 'NM', name);
        this.setAnnotString(annot, 'M', pdfDate(new Date()));
        if (contents !== '') this.setAnnotString(annot, 'Contents', contents);
        if (annotation.subtype === 'Text') this.setNoteAppearance(annot, quads[0]);
        else this.check(this.m.EPDFAnnot_GenerateAppearance(annot));
        // Una nota suelta lleva siempre su Popup; una marca, solo si tiene nota.
        if (annotation.subtype === 'Text' || contents !== '') this.addPopup(pagePtr, annot, scratch);
      } catch (error) {
        this.discard(pagePtr, annot);
        throw error;
      } finally {
        this.m.FPDFPage_CloseAnnot(annot);
      }
      return { key: `nm:${name}`, quads };
    } finally {
      this.free(scratch);
    }
  }

  /**
   * Cambia el color de una marca (`/C`) o el texto de una nota (`/Contents`), también de una que traía
   * el fichero, con su `/M`. La nota de una marca lleva un `Popup` mientras tiene texto: vaciarla
   * quita el `Popup` y deja la marca. Una marca genera de nuevo su `/AP`; el icono de una nota suelta
   * no lleva el texto, y se queda como estaba (el de otro lector, también). Una nota suelta no cambia
   * de color (spec 002, F-10).
   */
  updateAnnotation(id: DocumentId, page: number, key: AnnotationKey, edit: AnnotationEdit): void {
    this.checkEdit(edit);
    this.withPage(id, page, (pagePtr) => {
      const annot = this.findAnnot(pagePtr, key, true);
      try {
        this.updateOn(pagePtr, annot, edit);
      } finally {
        this.m.FPDFPage_CloseAnnot(annot);
      }
    });
  }

  private checkEdit(edit: AnnotationEdit): void {
    const { color, contents } = edit ?? {};
    if (color === undefined && contents === undefined)
      throw new EngineError('operation', 'No hay nada que cambiar en la anotación.');
    if (color !== undefined) this.checkColor(color);
    if (contents !== undefined && typeof contents !== 'string')
      throw new EngineError('operation', 'La nota tiene que ser un texto.');
  }

  /** Aplica la edición a una anotación ya encontrada (no la cierra): en la vista o al guardar. Devuelve
   *  si le puso una `/AP` nueva. */
  private updateOn(pagePtr: number, annot: number, edit: AnnotationEdit): boolean {
    const { color, contents } = edit;
    const scratch = this.alloc(32);
    try {
      const subtype = subtypeName(this.m.FPDFAnnot_GetSubtype(annot));
      const mark = (MARK_SUBTYPES as readonly string[]).includes(subtype);
      if (!mark && subtype !== 'Text')
        throw new EngineError('operation', `Una anotación ${subtype} no se edita.`);
      if (color !== undefined && !mark)
        throw new EngineError('operation', `El color de una anotación ${subtype} no se edita.`);
      if (contents !== undefined) {
        const popup = this.popupOf(annot);
        if (!popup) {
          if (contents !== '') this.addPopup(pagePtr, annot, scratch);
        } else {
          try {
            if (contents === '' && mark) {
              const index = this.m.FPDFPage_GetAnnotIndex(pagePtr, popup);
              this.check(this.m.EPDFAnnot_SetLinkedAnnot(annot, 'Popup', 0));
              if (index >= 0) this.check(this.m.FPDFPage_RemoveAnnot(pagePtr, index));
            }
          } finally {
            this.m.FPDFPage_CloseAnnot(popup);
          }
        }
        this.setAnnotString(annot, 'Contents', contents);
      }
      // FPDFAnnot_SetColor no vale con una /AP ya hecha; EPDFAnnot_SetColor sí, y deja /CA como esté.
      if (color !== undefined)
        this.check(this.m.EPDFAnnot_SetColor(annot, FPDFANNOT_COLORTYPE_COLOR, color.r, color.g, color.b));
      this.setAnnotString(annot, 'M', pdfDate(new Date()));
      if (mark) this.check(this.m.EPDFAnnot_GenerateAppearance(annot));
      else if (!this.m.EPDFAnnot_HasAppearanceStream(annot, FPDF_ANNOT_APPEARANCEMODE_NORMAL))
        this.setNoteAppearance(annot, this.rectOf(annot, scratch));
      else return false;
      return true;
    } finally {
      this.free(scratch);
    }
  }

  /** Oculta o muestra una anotación (marca `Hidden`) con su `Popup`: el documento de la vista no borra
   *  nunca, así los números de objeto no cambian y deshacer un borrado no crea nada (tasks.md). */
  setAnnotationHidden(id: DocumentId, page: number, key: AnnotationKey, hidden: boolean): void {
    this.withPage(id, page, (pagePtr) => {
      const annot = this.findAnnot(pagePtr, key, true);
      try {
        this.setHidden(annot, hidden);
        const popup = this.popupOf(annot);
        if (popup) {
          try {
            this.setHidden(popup, hidden);
          } finally {
            this.m.FPDFPage_CloseAnnot(popup);
          }
        }
      } finally {
        this.m.FPDFPage_CloseAnnot(annot);
      }
    });
  }

  private setHidden(annot: number, hidden: boolean): void {
    const flags = this.m.FPDFAnnot_GetFlags(annot);
    const next = hidden ? flags | FPDF_ANNOT_FLAG_HIDDEN : flags & ~FPDF_ANNOT_FLAG_HIDDEN;
    if (next !== flags) this.check(this.m.FPDFAnnot_SetFlags(annot, next));
  }

  /** El `Popup` de una anotación (hay que cerrarlo), o 0. */
  private popupOf(annot: number): number {
    const popup = this.m.FPDFAnnot_GetLinkedAnnot(annot, 'Popup');
    if (popup && this.m.FPDFAnnot_GetSubtype(popup) !== FPDF_ANNOT_POPUP) {
      this.m.FPDFPage_CloseAnnot(popup);
      return 0;
    }
    return popup;
  }

  /**
   * Un `Popup` cerrado para la nota de `annot`, enlazado en los dos sentidos (`/Popup` y `/Parent`): a
   * su derecha y a su altura, lo que deje la página. Sin `/T`, como su anotación. `scratch`: 16 bytes.
   */
  private addPopup(pagePtr: number, annot: number, scratch: number): void {
    const parent = this.rectOf(annot, scratch);
    if (!this.m.FPDF_GetPageBoundingBox(pagePtr, scratch))
      throw new EngineError('operation', 'PDFium no dio la caja de la página.');
    const [l, t, r, b] = new Float32Array(this.heap().buffer, scratch, 4);
    const box = { left: Math.min(l, r), right: Math.max(l, r), bottom: Math.min(t, b), top: Math.max(t, b) };
    const left = Math.max(box.left, Math.min(parent.right + POPUP_GAP, box.right - POPUP_SIZE.width));
    const top = Math.min(box.top, Math.max(parent.top, box.bottom + POPUP_SIZE.height));
    const popup = this.m.EPDFPage_CreateAnnot(pagePtr, FPDF_ANNOT_POPUP);
    if (!popup) throw new EngineError('operation', 'PDFium no pudo crear el Popup de la nota.');
    try {
      this.setRect(
        popup,
        { left, top, right: left + POPUP_SIZE.width, bottom: top - POPUP_SIZE.height },
        scratch,
      );
      this.check(this.m.EPDFAnnot_SetLinkedAnnot(annot, 'Popup', popup));
      this.check(this.m.EPDFAnnot_SetLinkedAnnot(popup, 'Parent', annot));
    } catch (error) {
      this.m.EPDFAnnot_SetLinkedAnnot(annot, 'Popup', 0);
      const index = this.m.FPDFPage_GetAnnotIndex(pagePtr, popup);
      if (index >= 0) this.m.FPDFPage_RemoveAnnot(pagePtr, index);
      throw error;
    } finally {
      this.m.FPDFPage_CloseAnnot(popup);
    }
  }

  /** Quita de la página una anotación que no llegó a crearse entera, con su `Popup` si lo tiene. */
  private discard(pagePtr: number, annot: number): void {
    const popup = this.popupOf(annot);
    if (popup) {
      const index = this.m.FPDFPage_GetAnnotIndex(pagePtr, popup);
      if (index >= 0) this.m.FPDFPage_RemoveAnnot(pagePtr, index);
      this.m.FPDFPage_CloseAnnot(popup);
    }
    const index = this.m.FPDFPage_GetAnnotIndex(pagePtr, annot);
    if (index >= 0) this.m.FPDFPage_RemoveAnnot(pagePtr, index);
  }

  /**
   * Rectángulo de una nota suelta, en el espacio de usuario: 20 × 20 pt con su esquina superior
   * izquierda en `at` (fracciones de la página mostrada, con su /Rotate), metido en la página.
   * `scratch`: 16 bytes.
   */
  private noteRect(pagePtr: number, at: { x: number; y: number } | undefined, scratch: number): Rect {
    const inside = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
    if (!at || !inside(at.x) || !inside(at.y))
      throw new EngineError('operation', 'Una nota suelta necesita un punto de la página.');
    const width = this.m.FPDF_GetPageWidthF(pagePtr);
    const height = this.m.FPDF_GetPageHeightF(pagePtr);
    const x = Math.min(at.x, Math.max(0, 1 - NOTE_SIZE / width));
    const y = Math.min(at.y, Math.max(0, 1 - NOTE_SIZE / height));
    const user = (fx: number, fy: number): [number, number] => {
      const ok = this.m.FPDF_DeviceToPage(
        pagePtr,
        0,
        0,
        LOCATE_UNITS,
        LOCATE_UNITS,
        0,
        Math.round(fx * LOCATE_UNITS),
        Math.round(fy * LOCATE_UNITS),
        scratch,
        scratch + 8,
      );
      if (!ok) throw new EngineError('operation', 'PDFium no pudo llevar el punto a la página.');
      const [px, py] = new Float64Array(this.heap().buffer, scratch, 2);
      return [px, py];
    };
    // Dos esquinas opuestas del icono en la página mostrada; con /Rotate, cualquiera puede quedar a la
    // izquierda o abajo en el espacio de usuario.
    const [ax, ay] = user(x, y);
    const [bx, by] = user(x + NOTE_SIZE / width, y + NOTE_SIZE / height);
    const round = (v: number) => Math.round(v * 100) / 100;
    const left = round(Math.min(ax, bx));
    const bottom = round(Math.min(ay, by));
    return { left, bottom, right: left + NOTE_SIZE, top: bottom + NOTE_SIZE };
  }

  /** `/AP` de una nota suelta: un bocadillo amarillo con tres rayas, en su rectángulo. La que genera
   *  PDFium para una `Text` es un cuadrado. */
  private setNoteAppearance(annot: number, rect: Rect): void {
    const ptr = this.wide(bubbleAppearance(rect));
    try {
      this.check(this.m.FPDFAnnot_SetAP(annot, FPDF_ANNOT_APPEARANCEMODE_NORMAL, ptr));
    } finally {
      this.free(ptr);
    }
  }

  /** `/Rect` de una anotación, ordenado. `scratch`: 16 bytes. */
  private rectOf(annot: number, scratch: number): Rect {
    if (!this.m.FPDFAnnot_GetRect(annot, scratch))
      throw new EngineError('operation', 'PDFium no dio el rectángulo de la anotación.');
    const [l, t, r, b] = new Float32Array(this.heap().buffer, scratch, 4);
    return { left: Math.min(l, r), right: Math.max(l, r), bottom: Math.min(t, b), top: Math.max(t, b) };
  }

  /** `scratch`: 16 bytes. */
  private setRect(annot: number, rect: Rect, scratch: number): void {
    new Float32Array(this.heap().buffer, scratch, 4).set([rect.left, rect.top, rect.right, rect.bottom]);
    this.check(this.m.FPDFAnnot_SetRect(annot, scratch));
  }

  /**
   * Entradas de la vista Anotaciones de las páginas [from, to): las editables, en orden de página y
   * de posición, con el texto marcado y el comienzo de la nota. Como la búsqueda, sobre el fichero tal
   * como está guardado, en un documento aparte cerrado al acabar el tramo: el de la vista no carga
   * esas páginas, y sus cambios (que la interfaz ya conoce) no salen aquí.
   */
  annotationList(id: DocumentId, from: number, to: number): AnnotationEntry[] {
    const entry = this.entry(id);
    const total = this.m.FPDF_GetPageCount(entry.doc);
    const [first, last] = [Math.max(0, from), Math.min(total, to)];
    const list: AnnotationEntry[] = [];
    if (first >= last) return list;
    this.withFileDocument(entry, 'listar las anotaciones', (doc) => {
      const scratch = this.alloc(40);
      try {
        for (let page = first; page < last; page++) {
          this.withDocPage(doc, page, (pagePtr) => {
            const count = Math.min(MAX_ANNOTATIONS_PER_PAGE, this.m.FPDFPage_GetAnnotCount(pagePtr));
            if (count <= 0) return;
            const names = this.pageNames(pagePtr, count);
            const entries: AnnotationEntry[] = [];
            let textPage = 0;
            try {
              for (let i = 0; i < count; i++) {
                const annot = this.m.FPDFPage_GetAnnot(pagePtr, i);
                if (!annot) continue;
                try {
                  const subtype = subtypeName(this.m.FPDFAnnot_GetSubtype(annot));
                  const flags = this.m.FPDFAnnot_GetFlags(annot);
                  if (!EDITABLE.has(subtype) || flags & (FPDF_ANNOT_FLAG_HIDDEN | FPDF_ANNOT_FLAG_NOVIEW))
                    continue;
                  const key = this.keyOf(annot, names[i], names);
                  if (key === null) continue;
                  const areas = this.annotAreas(pagePtr, annot, scratch);
                  let text = '';
                  if (subtype !== 'Text') {
                    textPage ||= this.m.FPDFText_LoadPage(pagePtr);
                    if (textPage) text = this.markedText(textPage, annot, scratch);
                  }
                  entries.push({
                    key,
                    subtype: subtype as EditableSubtype,
                    page,
                    color: this.colorOf(annot, scratch),
                    top: Math.min(...areas.map((a) => a.top), 1),
                    left: Math.min(...areas.map((a) => a.left), 1),
                    text: cut(text),
                    contents: cut(this.annotString(annot, 'Contents')),
                  });
                } finally {
                  this.m.FPDFPage_CloseAnnot(annot);
                }
              }
            } finally {
              if (textPage) this.m.FPDFText_ClosePage(textPage);
            }
            entries.sort((a, b) => a.top - b.top || a.left - b.left);
            list.push(...entries);
          });
        }
      } finally {
        this.free(scratch);
      }
    });
    return list;
  }

  /** El texto bajo los cuadriláteros de una marca, en una línea. `scratch`: 32 bytes. */
  private markedText(textPage: number, annot: number, scratch: number): string {
    const quads = Math.min(MAX_QUADS_PER_MARK, this.m.FPDFAnnot_CountAttachmentPoints(annot));
    const parts: string[] = [];
    for (let k = 0; k < quads && parts.join(' ').length <= MAX_ENTRY_TEXT; k++) {
      if (!this.m.FPDFAnnot_GetAttachmentPoints(annot, k, scratch)) continue;
      const q = new Float32Array(this.heap().buffer, scratch, 8);
      const xs = [q[0], q[2], q[4], q[6]];
      const ys = [q[1], q[3], q[5], q[7]];
      parts.push(
        this.boundedText(
          textPage,
          Math.min(...xs),
          Math.max(...ys),
          Math.max(...xs),
          Math.min(...ys),
        ).replace(JOINED_HYPHEN, '-'),
      );
    }
    return parts.join(' ');
  }

  /**
   * Abre aparte el fichero tal como está guardado (con su contraseña) y lo cierra al acabar: lo que
   * PDFium lee de cada página se queda en su documento hasta cerrarlo. Leído en el de la vista,
   * quedaría repartido por la memoria del motor, que no se devuelve (tasks.md de la 001).
   */
  private withFileDocument<T>(entry: OpenEntry, what: string, fn: (doc: number) => T): T {
    const doc = this.m.FPDF_LoadMemDocument(entry.data, entry.size, entry.password);
    if (!doc) throw new EngineError('operation', `PDFium no pudo abrir el documento para ${what}.`);
    try {
      return fn(doc);
    } finally {
      this.m.FPDF_CloseDocument(doc);
    }
  }

  /** `/NM` de cada anotación de la página, por índice. */
  private pageNames(pagePtr: number, total: number): string[] {
    const names: string[] = [];
    for (let i = 0; i < total; i++) {
      const annot = this.m.FPDFPage_GetAnnot(pagePtr, i);
      if (!annot) {
        names.push('');
        continue;
      }
      names.push(this.annotString(annot, 'NM'));
      this.m.FPDFPage_CloseAnnot(annot);
    }
    return names;
  }

  /** Identidad: el `/NM` si es único en la página; si no, el número de objeto; si tampoco, ninguna. */
  private keyOf(annot: number, name: string, names: readonly string[]): AnnotationKey | null {
    if (name !== '' && names.indexOf(name) === names.lastIndexOf(name)) return `nm:${name}`;
    const object = this.m.EPDFAnnot_GetObjectNumber(annot);
    return object > 0 ? `obj:${object}` : null;
  }

  /** La anotación de esa identidad (hay que cerrarla), o 0 si `required` es falso y no está. */
  private findAnnot(pagePtr: number, key: AnnotationKey, required: boolean): number {
    let annot = 0;
    if (key.startsWith('nm:') && key.length > 3) {
      const name = this.wide(key.slice(3));
      try {
        annot = this.m.EPDFPage_GetAnnotByName(pagePtr, name);
      } finally {
        this.free(name);
      }
    } else if (/^obj:\d+$/.test(key)) {
      annot = this.m.EPDFPage_GetAnnotByObjectNumber(pagePtr, Number(key.slice(4)));
    }
    if (!annot && required)
      throw new EngineError('operation', `No hay ninguna anotación ${key} en la página.`);
    return annot;
  }

  /** Cuadriláteros de un rango de caracteres: uno por tramo de línea, en el espacio de usuario. */
  private charQuads(pagePtr: number, { start, count }: CharRange): Rect[] {
    return this.withTextPage(pagePtr, (textPage) => {
      const total = this.m.FPDFText_CountChars(textPage);
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(count) ||
        start < 0 ||
        count < 1 ||
        start + count > total
      )
        throw new EngineError('operation', `Caracteres fuera de la página: ${start}+${count} de ${total}.`);
      // Cajas holgadas (avance, ascendente y descendente de la fuente), como las de cualquier lector:
      // la ajustada al glifo deja fuera el margen de la letra (la «E» empieza 1,2 pt después de su
      // origen) y cambia de alto con cada letra. Línea nueva: el centro vertical se aparta del del
      // tramo más de media altura, o la letra vuelve atrás.
      const scratch = this.alloc(16);
      try {
        const quads: Rect[] = [];
        let current: Rect | null = null;
        const middle = (r: Rect) => (r.top + r.bottom) / 2;
        const half = (r: Rect) => (r.top - r.bottom) / 2;
        for (let i = start; i < start + count; i++) {
          if (this.m.FPDFText_IsGenerated(textPage, i) === 1) continue;
          if (!this.m.FPDFText_GetLooseCharBox(textPage, i, scratch)) continue;
          const [left, top, right, bottom] = new Float32Array(this.heap().buffer, scratch, 4);
          if (!(right > left && top > bottom)) continue;
          const box: Rect = { left, top, right, bottom };
          const sameLine =
            current !== null &&
            Math.abs(middle(box) - middle(current)) <= Math.min(half(box), half(current)) &&
            box.left >= current.left - 1;
          if (current && sameLine) {
            current.left = Math.min(current.left, box.left);
            current.right = Math.max(current.right, box.right);
            current.bottom = Math.min(current.bottom, box.bottom);
            current.top = Math.max(current.top, box.top);
          } else {
            if (quads.length >= MAX_QUADS_PER_MARK) break;
            current = box;
            quads.push(current);
          }
        }
        return quads;
      } finally {
        this.free(scratch);
      }
    });
  }

  /** Cajas de una anotación en la página mostrada: sus cuadriláteros o su rectángulo. `scratch`: 40
   *  bytes. */
  private annotAreas(pagePtr: number, annot: number, scratch: number): Area[] {
    const areas: Area[] = [];
    const quads = Math.min(MAX_QUADS_PER_MARK, this.m.FPDFAnnot_CountAttachmentPoints(annot));
    for (let k = 0; k < quads; k++) {
      if (!this.m.FPDFAnnot_GetAttachmentPoints(annot, k, scratch)) continue;
      const q = new Float32Array(this.heap().buffer, scratch, 8);
      const xs = [q[0], q[2], q[4], q[6]];
      const ys = [q[1], q[3], q[5], q[7]];
      const r = {
        left: Math.min(...xs),
        right: Math.max(...xs),
        bottom: Math.min(...ys),
        top: Math.max(...ys),
      };
      areas.push(this.areaOf(pagePtr, scratch + 32, r));
    }
    if (areas.length > 0) return areas;
    if (!this.m.FPDFAnnot_GetRect(annot, scratch)) return areas;
    const [left, top, right, bottom] = new Float32Array(this.heap().buffer, scratch, 4);
    areas.push(
      this.areaOf(pagePtr, scratch + 32, {
        left: Math.min(left, right),
        right: Math.max(left, right),
        bottom: Math.min(top, bottom),
        top: Math.max(top, bottom),
      }),
    );
    return areas;
  }

  /** `/C` de una anotación, o `null`. FPDFAnnot_GetColor no lo lee si hay una /AP; EPDFAnnot_GetColor
   *  sí. `scratch`: 12 bytes. */
  private colorOf(annot: number, scratch: number): Rgb | null {
    if (!this.m.EPDFAnnot_GetColor(annot, FPDFANNOT_COLORTYPE_COLOR, scratch, scratch + 4, scratch + 8))
      return null;
    const [r, g, b] = new Uint32Array(this.heap().buffer, scratch, 3);
    return { r, g, b };
  }

  /** Valor de texto de una clave de la anotación (`/NM`, `/Contents`…), o '' si no lo tiene. */
  private annotString(annot: number, key: string): string {
    const bytes = this.m.FPDFAnnot_GetStringValue(annot, key, 0, 0);
    if (bytes <= 2) return '';
    const ptr = this.alloc(bytes);
    try {
      this.m.FPDFAnnot_GetStringValue(annot, key, ptr, bytes);
      return utf16.decode(this.heap().subarray(ptr, ptr + bytes - 2));
    } finally {
      this.free(ptr);
    }
  }

  private setAnnotString(annot: number, key: string, value: string): void {
    const ptr = this.wide(value);
    try {
      this.check(this.m.FPDFAnnot_SetStringValue(annot, key, ptr));
    } finally {
      this.free(ptr);
    }
  }

  /** Cadena UTF-16LE terminada en NUL en la memoria del motor (FPDF_WIDESTRING); hay que liberarla. */
  private wide(text: string): number {
    const ptr = this.alloc((text.length + 1) * 2);
    const view = new Uint16Array(this.heap().buffer, ptr, text.length + 1);
    for (let i = 0; i < text.length; i++) view[i] = text.charCodeAt(i);
    view[text.length] = 0;
    return ptr;
  }

  private checkColor(color: Rgb): void {
    const ok = [color?.r, color?.g, color?.b].every((c) => Number.isInteger(c) && c >= 0 && c <= 255);
    if (!ok) throw new EngineError('operation', 'Color de anotación no válido.');
  }

  /** Árbol de marcadores (/Outlines), con el destino de cada uno si lo tiene. */
  outline(id: DocumentId): OutlineItem[] {
    const { doc } = this.entry(id);
    // Un marcador que ya salió corta el recorrido: un /Next o un /First que vuelve atrás no da vueltas.
    const seen = new Set<number>();
    let budget = MAX_OUTLINE_ITEMS;
    const walk = (parent: number, depth: number): OutlineItem[] => {
      const items: OutlineItem[] = [];
      if (depth >= MAX_OUTLINE_DEPTH) return items;
      let b = this.m.FPDFBookmark_GetFirstChild(doc, parent);
      while (b && !seen.has(b) && budget > 0) {
        seen.add(b);
        budget--;
        items.push({
          title: this.bookmarkTitle(b),
          dest: this.bookmarkDest(doc, b),
          children: walk(b, depth + 1),
        });
        b = this.m.FPDFBookmark_GetNextSibling(doc, b);
      }
      return items;
    };
    return walk(0, 0);
  }

  /** Enlaces de una página, en el orden de /Annots. */
  links(id: DocumentId, page: number): PageLink[] {
    const { doc } = this.entry(id);
    return this.withPage(id, page, (pagePtr) => {
      // int start_pos, FPDF_LINK, FS_RECTF (left, top, right, bottom) y dos int para PageToDevice.
      const ptr = this.alloc(32);
      try {
        new Int32Array(this.heap().buffer, ptr, 1)[0] = 0;
        const list: PageLink[] = [];
        let seen = 0;
        while (seen++ < MAX_LINKS_PER_PAGE && this.m.FPDFLink_Enumerate(pagePtr, ptr, ptr + 4)) {
          const link = new Int32Array(this.heap().buffer, ptr + 4, 1)[0];
          if (!link || !this.m.FPDFLink_GetAnnotRect(link, ptr + 8)) continue;
          const [left, top, right, bottom] = new Float32Array(this.heap().buffer, ptr + 8, 4);
          const target = this.linkTarget(doc, link);
          if (!target) continue;
          const rect = {
            left: Math.min(left, right),
            bottom: Math.min(top, bottom),
            right: Math.max(left, right),
            top: Math.max(top, bottom),
          };
          list.push({ rect, area: this.areaOf(pagePtr, ptr + 24, rect), target });
        }
        return list;
      } finally {
        this.free(ptr);
      }
    });
  }

  /** Lleva un destino a la página mostrada (con su /Rotate y su caja): fracciones desde arriba a la
   *  izquierda. */
  locate(id: DocumentId, dest: Destination): Place {
    if (dest.x === null && dest.y === null) return { page: dest.page, left: null, top: null };
    return this.withPage(id, dest.page, (pagePtr) => {
      const ptr = this.alloc(8);
      try {
        const ok = this.m.FPDF_PageToDevice(
          pagePtr, 0, 0, LOCATE_UNITS, LOCATE_UNITS, 0, dest.x ?? 0, dest.y ?? 0, ptr, ptr + 4,
        ); // prettier-ignore
        if (!ok) return { page: dest.page, left: null, top: null };
        const [x, y] = new Int32Array(this.heap().buffer, ptr, 2);
        const fraction = (v: number) => Math.min(1, Math.max(0, v / LOCATE_UNITS));
        return {
          page: dest.page,
          left: dest.x === null ? null : fraction(x),
          top: dest.y === null ? null : fraction(y),
        };
      } finally {
        this.free(ptr);
      }
    });
  }

  private bookmarkTitle(bookmark: number): string {
    const bytes = this.m.FPDFBookmark_GetTitle(bookmark, 0, 0);
    if (bytes <= 2) return '';
    const ptr = this.alloc(bytes);
    try {
      this.m.FPDFBookmark_GetTitle(bookmark, ptr, bytes);
      return new TextDecoder('utf-16le').decode(this.heap().subarray(ptr, ptr + bytes - 2));
    } finally {
      this.free(ptr);
    }
  }

  private bookmarkDest(doc: number, bookmark: number): Destination | null {
    const dest = this.m.FPDFBookmark_GetDest(doc, bookmark);
    if (dest) return this.destination(doc, dest);
    const action = this.m.FPDFBookmark_GetAction(bookmark);
    if (action && this.m.FPDFAction_GetType(action) === PDFACTION_GOTO) {
      const target = this.m.FPDFAction_GetDest(doc, action);
      if (target) return this.destination(doc, target);
    }
    return null;
  }

  private linkTarget(doc: number, link: number): LinkTarget | null {
    const dest = this.m.FPDFLink_GetDest(doc, link);
    if (dest) {
      const d = this.destination(doc, dest);
      return d && { kind: 'internal', dest: d };
    }
    const action = this.m.FPDFLink_GetAction(link);
    if (!action) return null;
    switch (this.m.FPDFAction_GetType(action)) {
      case PDFACTION_GOTO: {
        const target = this.m.FPDFAction_GetDest(doc, action);
        const d = target ? this.destination(doc, target) : null;
        return d ? { kind: 'internal', dest: d } : { kind: 'other', action: 'unsupported' };
      }
      case PDFACTION_URI:
        return { kind: 'uri', uri: this.actionUri(doc, action) };
      case PDFACTION_LAUNCH:
        return { kind: 'other', action: 'launch' };
      case PDFACTION_REMOTEGOTO:
        return { kind: 'other', action: 'remote' };
      case PDFACTION_EMBEDDEDGOTO:
        return { kind: 'other', action: 'embedded' };
      default:
        return { kind: 'other', action: 'unsupported' };
    }
  }

  /** Página y punto de un destino; `null` si su página no existe. */
  private destination(doc: number, dest: number): Destination | null {
    const page = this.m.FPDFDest_GetDestPageIndex(doc, dest);
    if (page < 0 || page >= this.m.FPDF_GetPageCount(doc)) return null;
    // FPDF_BOOL hasX, hasY, hasZoom y FS_FLOAT x, y, zoom.
    const ptr = this.alloc(24);
    try {
      const ok = this.m.FPDFDest_GetLocationInPage(dest, ptr, ptr + 4, ptr + 8, ptr + 12, ptr + 16, ptr + 20);
      if (!ok) return { page, x: null, y: null };
      const [hasX, hasY] = new Int32Array(this.heap().buffer, ptr, 2);
      const [x, y] = new Float32Array(this.heap().buffer, ptr + 12, 2);
      return { page, x: hasX ? x : null, y: hasY ? y : null };
    } finally {
      this.free(ptr);
    }
  }

  /** URI de una acción: PDFium la da en bytes de 7 bits; se leen tal cual, sin interpretar. */
  private actionUri(doc: number, action: number): string {
    const bytes = this.m.FPDFAction_GetURIPath(doc, action, 0, 0);
    if (bytes <= 1) return '';
    const ptr = this.alloc(bytes);
    try {
      this.m.FPDFAction_GetURIPath(doc, action, ptr, bytes);
      return new TextDecoder('latin1').decode(this.heap().subarray(ptr, ptr + bytes - 1));
    } finally {
      this.free(ptr);
    }
  }

  /** Abre la capa de texto de PDFium de una página cargada. */
  private withTextPage<T>(pagePtr: number, fn: (textPage: number) => T): T {
    const textPage = this.m.FPDFText_LoadPage(pagePtr);
    if (!textPage) throw new EngineError('page', 'PDFium no pudo leer el texto de la página.');
    try {
      return fn(textPage);
    } finally {
      this.m.FPDFText_ClosePage(textPage);
    }
  }

  /** Texto de PDFium de una página: una unidad UTF-16 por carácter, con los saltos de línea y espacios
   *  que genera PDFium. */
  private rawText(textPage: number): string {
    const count = this.m.FPDFText_CountChars(textPage);
    if (count <= 0) return '';
    const ptr = this.alloc((count + 1) * 2);
    try {
      const written = this.m.FPDFText_GetText(textPage, 0, count, ptr) - 1; // sin el NUL final
      if (written === count) return utf16.decode(this.heap().subarray(ptr, ptr + count * 2));
      // Caracteres fuera del plano básico: uno a uno, para que cada posición siga siendo un carácter.
      let text = '';
      for (let i = 0; i < count; i++) {
        const u = this.m.FPDFText_GetUnicode(textPage, i);
        text += u > 0 && u <= 0xffff ? String.fromCharCode(u) : '�';
      }
      return text;
    } finally {
      this.free(ptr);
    }
  }

  /** Lleva un rectángulo del espacio de usuario a la página mostrada (con su /Rotate y su caja), en
   *  fracciones desde arriba a la izquierda. `scratch`: 8 bytes de memoria del motor. */
  private areaOf(pagePtr: number, scratch: number, r: Rect): Area {
    const point = (x: number, y: number): [number, number] => {
      this.m.FPDF_PageToDevice(pagePtr, 0, 0, LOCATE_UNITS, LOCATE_UNITS, 0, x, y, scratch, scratch + 4);
      const [dx, dy] = new Int32Array(this.heap().buffer, scratch, 2);
      return [dx / LOCATE_UNITS, dy / LOCATE_UNITS];
    };
    const [x0, y0] = point(r.left, r.top);
    const [x1, y1] = point(r.right, r.bottom);
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return {
      left: clamp(Math.min(x0, x1)),
      top: clamp(Math.min(y0, y1)),
      right: clamp(Math.max(x0, x1)),
      bottom: clamp(Math.max(y0, y1)),
    };
  }

  /** Cajas, en la página mostrada, de los caracteres de PDFium [start, start + count). `scratch`: 40
   *  bytes (cuatro double y los dos enteros de `areaOf`). */
  private rangeAreas(
    pagePtr: number,
    textPage: number,
    scratch: number,
    start: number,
    count: number,
  ): Area[] {
    const n = Math.min(MAX_RECTS_PER_MATCH, this.m.FPDFText_CountRects(textPage, start, count));
    const areas: Area[] = [];
    for (let k = 0; k < n; k++) {
      if (!this.m.FPDFText_GetRect(textPage, k, scratch, scratch + 8, scratch + 16, scratch + 24)) continue;
      const [left, top, right, bottom] = new Float64Array(this.heap().buffer, scratch, 4);
      areas.push(this.areaOf(pagePtr, scratch + 32, { left, top, right, bottom }));
    }
    return areas;
  }

  /**
   * Coincidencias de `query` en las páginas [from, to), sin mayúsculas ni acentos y con la ñ propia
   * (text.ts). El texto normalizado de cada página se extrae la primera vez y queda en caché; una
   * página sin coincidencias ya en caché ni se carga.
   */
  search(id: DocumentId, query: string, from: number, to: number): SearchMatch[] {
    const entry = this.entry(id);
    const total = this.m.FPDF_GetPageCount(entry.doc);
    const q = foldQuery(query);
    const matches: SearchMatch[] = [];
    if (q.length === 0) return matches;
    let cache = this.texts.get(id);
    if (!cache) this.texts.set(id, (cache = new Map()));
    const pages: number[] = [];
    for (let page = Math.max(0, from); page < Math.min(total, to); page++) {
      const cached = cache.get(page);
      if (cached === undefined || findAll(cached, q).length > 0) pages.push(page);
    }
    if (pages.length === 0) return matches;
    // Sobre el mismo fichero, abierto aparte y cerrado al acabar el tramo: lo que PDFium lee de cada
    // página (diccionarios, flujos, fuentes) se queda en su documento hasta cerrarlo. Leído en el de
    // la vista, quedaría repartido por la memoria del motor, que no se devuelve, y el siguiente mapa
    // de bits grande ya no cabría: en alta densidad, 33 MB más para siempre (tasks.md).
    this.withFileDocument(entry, 'buscar', (doc) => this.searchPages(doc, pages, q, cache, matches));
    return matches;
  }

  private searchPages(
    doc: number,
    pages: number[],
    q: string,
    cache: Map<number, string>,
    matches: SearchMatch[],
  ) {
    const scratch = this.alloc(40);
    try {
      for (const page of pages) {
        this.withDocPage(doc, page, (pagePtr) =>
          this.withTextPage(pagePtr, (textPage) => {
            // La tabla de posiciones solo se guarda mientras dura la página.
            const { text, map } = foldPage(this.rawText(textPage), true);
            cache.set(page, text);
            for (const at of findAll(text, q)) {
              const start = map![at];
              const end = map![at + q.length - 1];
              const areas = this.rangeAreas(pagePtr, textPage, scratch, start, end - start + 1);
              if (areas.length > 0) matches.push({ page, areas });
            }
          }),
        );
      }
    } finally {
      this.free(scratch);
    }
  }

  /** Trozos de texto de una página en orden de lectura, con su caja en la página mostrada, para la
   *  capa de selección (F-05). */
  textRuns(id: DocumentId, page: number): TextRun[] {
    return this.withPage(id, page, (pagePtr) =>
      this.withTextPage(pagePtr, (textPage) => {
        const count = this.m.FPDFText_CountChars(textPage);
        const runs: TextRun[] = [];
        if (count <= 0) return runs;
        const scratch = this.alloc(40);
        try {
          const n = Math.min(MAX_TEXT_RUNS_PER_PAGE, this.m.FPDFText_CountRects(textPage, 0, count));
          const rects: (Rect | null)[] = [];
          for (let k = 0; k < n; k++) {
            if (!this.m.FPDFText_GetRect(textPage, k, scratch, scratch + 8, scratch + 16, scratch + 24)) {
              rects.push(null);
              continue;
            }
            const [left, top, right, bottom] = new Float64Array(this.heap().buffer, scratch, 4);
            rects.push({ left, top, right, bottom });
          }
          const ranges = this.rectChars(textPage, scratch, rects, count);
          let previous: Area | null = null;
          for (let k = 0; k < n; k++) {
            const rect = rects[k];
            const range = ranges[k];
            if (!rect || !range) continue;
            const { left, top, right, bottom } = rect;
            const text = this.boundedText(textPage, left, top, right, bottom)
              .replace(JOINED_HYPHEN, '-')
              .replace(/[\r\n]+/g, ' ')
              .trimEnd();
            if (text.trim() === '') continue;
            const area = this.areaOf(pagePtr, scratch + 32, { left, top, right, bottom });
            // Línea nueva: su centro vertical se aparta del del trozo anterior más de media altura.
            const middle = (a: Area) => (a.top + a.bottom) / 2;
            const half = (a: Area) => (a.bottom - a.top) / 2;
            const newline =
              previous === null ||
              Math.abs(middle(area) - middle(previous)) > Math.min(half(area), half(previous));
            runs.push({ text, area, newline, start: range.start, count: range.count });
            previous = area;
          }
        } finally {
          this.free(scratch);
        }
        return runs;
      }),
    );
  }

  /**
   * Caracteres de cada rectángulo de `FPDFText_CountRects(0, count)` (spec 002: la selección se
   * traduce a caracteres). PDFium arma los rectángulos recorriendo los caracteres en orden, así que se
   * recorren igual: cada carácter cuyo centro cae en el rectángulo actual (o en uno de los tres
   * siguientes) es suyo. Los generados (espacios y saltos sin caja) quedan entre el primero y el
   * último del rectángulo. `scratch`: 32 bytes.
   */
  private rectChars(textPage: number, scratch: number, rects: readonly (Rect | null)[], count: number) {
    const ranges: ({ start: number; count: number } | null)[] = rects.map(() => null);
    const SLACK = 0.5;
    const inside = (r: Rect | null, x: number, y: number) =>
      r !== null &&
      x >= r.left - SLACK &&
      x <= r.right + SLACK &&
      y >= r.bottom - SLACK &&
      y <= r.top + SLACK;
    let k = 0;
    for (let i = 0; i < count && k < rects.length; i++) {
      // FPDFText_GetCharBox: left, right, bottom, top.
      if (!this.m.FPDFText_GetCharBox(textPage, i, scratch, scratch + 8, scratch + 16, scratch + 24))
        continue;
      const [left, right, bottom, top] = new Float64Array(this.heap().buffer, scratch, 4);
      if (right <= left && top <= bottom) continue; // sin caja: generado
      const [x, y] = [(left + right) / 2, (bottom + top) / 2];
      let at = -1;
      for (let j = k; j < Math.min(rects.length, k + 4); j++) {
        if (inside(rects[j], x, y)) {
          at = j;
          break;
        }
      }
      if (at < 0) continue;
      k = at;
      const range = ranges[at];
      if (range) range.count = i - range.start + 1;
      else ranges[at] = { start: i, count: 1 };
    }
    return ranges;
  }

  private boundedText(textPage: number, left: number, top: number, right: number, bottom: number): string {
    const chars = this.m.FPDFText_GetBoundedText(textPage, left, top, right, bottom, 0, 0);
    if (chars <= 0) return '';
    const ptr = this.alloc((chars + 1) * 2);
    try {
      const written = this.m.FPDFText_GetBoundedText(textPage, left, top, right, bottom, ptr, chars + 1);
      return utf16.decode(this.heap().subarray(ptr, ptr + Math.max(0, Math.min(written, chars)) * 2));
    } finally {
      this.free(ptr);
    }
  }

  /** D-04: comprueba que unos bytes abren como PDF y los cierra sin dejar ningún documento. Uno
   *  cifrado cuenta como PDF (sin la contraseña no se abre, pero su estructura sí se leyó). */
  verify(bytes: Uint8Array): void {
    const notPdf = (why: string) => new EngineError('not_a_pdf', `Los bytes no abren como PDF: ${why}.`);
    if (bytes.length === 0) throw notPdf('vacío');
    const data = this.alloc(bytes.length);
    try {
      this.heap().set(bytes, data);
      const doc = this.m.FPDF_LoadMemDocument(data, bytes.length, '');
      if (!doc) {
        const code = this.m.FPDF_GetLastError();
        if (code === 4) return; // necesita contraseña: es un PDF
        throw notPdf(`error ${code}`);
      }
      const pages = this.m.FPDF_GetPageCount(doc);
      this.m.FPDF_CloseDocument(doc);
      if (pages <= 0) throw notPdf('sin páginas');
    } finally {
      this.free(data);
    }
  }

  // --- Guardar (spec 002, D-02; tasks.md, «Lista de cambios, deshacer y D-02») ---

  /**
   * D-02: guarda desde un documento aparte, abierto con los bytes del fichero tal como está guardado
   * (con su contraseña), al que se aplican los cambios netos de verdad: crear, editar y borrar, con su
   * `Popup`. El documento de la vista ni cambia ni se guarda. El resultado es incremental (los bytes
   * guardados, intactos, al principio) y está comprobado: abre y, si el original estaba cifrado, sigue
   * cifrado con la misma contraseña; si no, da `encryption` y ningún byte (CA14).
   *
   * El guardado incremental de PDFium escribe todo objeto que el documento haya leído, haya cambiado o
   * no. El anexo se rehace con solo lo que tocaron los cambios (`annex.ts`): las anotaciones nuevas o
   * editadas, sus apariencias, sus `Popup` y la página cuyo `/Annots` cambia. La página se carga por su
   * número de objeto, para no leer las anteriores (en la página 1.000 eran 169 KB que escribir y
   * descartar), y lo que se edita o se borra se busca por su índice en `/Annots`, comprobado con su
   * número de objeto. Las dos cosas se sacan del documento de la vista, abierto con los mismos bytes.
   */
  saveChanges(
    id: DocumentId,
    changes: readonly SaveChange[],
    test: { breakEncryption?: boolean } = {},
  ): Uint8Array<ArrayBuffer> {
    const entry = this.entry(id);
    if (!Array.isArray(changes)) throw new EngineError('operation', 'Los cambios tienen que ser una lista.');
    // Sin cambios, nada que añadir: el fichero tal como está guardado.
    if (changes.length === 0) return this.heap().slice(entry.data, entry.data + entry.size);
    const places = changes.map((change) => this.placeOf(entry.doc, change));
    const { bytes, touched } = this.withFileDocument(entry, 'guardar', (doc) => {
      const touched = this.applyAll(doc, changes, places);
      // Gancho de pruebas (CA14): un resultado sin el cifrado, para que la comprobación lo rechace.
      if (test.breakEncryption) return { touched, bytes: this.serialize(doc, FPDF_REMOVE_SECURITY) };
      const bytes = this.withSaved(doc, FPDF_INCREMENTAL, (saved) => {
        const original = this.heap().subarray(entry.data, entry.data + entry.size);
        const annex = buildAnnex(saved, original, touched.annex);
        const out = new Uint8Array(original.length + annex.length);
        out.set(original);
        out.set(annex, original.length);
        return out;
      });
      return { touched, bytes };
    });
    this.checkSaved(entry, bytes, touched);
    return bytes;
  }

  /** Aplica los cambios al documento aparte y dice qué objetos tocaron: las páginas, por su lista de
   *  anotaciones antes y después; las anotaciones, las que no estaban y las editadas. */
  private applyAll(doc: number, changes: readonly SaveChange[], places: readonly SavePlace[]): Touched {
    const pageObjects = [...new Set(places.map((place) => place.pageObject))];
    const known = pageObjects.every((object) => object > 0);
    const list = () =>
      new Map(known ? pageObjects.map((object) => [object, this.annotObjects(doc, object)]) : []);
    const before = list();
    const annotations = new Set<number>();
    const sameAppearance = new Set<number>();
    changes.forEach((change, k) => {
      const newAppearance = this.applyToFile(doc, change, places[k]);
      if (change.kind !== 'edit') return;
      annotations.add(places[k].target!.object);
      if (!newAppearance) sameAppearance.add(places[k].target!.object);
    });
    const annots = list();
    const pages = new Set<number>();
    for (const [page, numbers] of annots) {
      const old = before.get(page)!;
      if (numbers.join() !== old.join()) pages.add(page);
      const had = new Set(old);
      for (const num of numbers) if (!had.has(num)) annotations.add(num);
    }
    return { annex: known ? { pages, annotations, sameAppearance } : null, annots };
  }

  /** Números de objeto de las anotaciones de una página, dada por el suyo, en el orden de `/Annots`;
   *  0 si una no lo tiene o no se lee. */
  private annotObjects(doc: number, pageObject: number): number[] {
    const pagePtr = this.m.EPDFDoc_LoadPageByObjectNumber(doc, pageObject);
    if (!pagePtr) throw new EngineError('operation', 'PDFium no pudo cargar una página con cambios.');
    try {
      return Array.from({ length: this.m.FPDFPage_GetAnnotCount(pagePtr) }, (_, index) => {
        const annot = this.m.FPDFPage_GetAnnot(pagePtr, index);
        if (!annot) return 0;
        const object = this.m.EPDFAnnot_GetObjectNumber(annot);
        this.m.FPDFPage_CloseAnnot(annot);
        return Math.max(0, object);
      });
    } finally {
      this.m.FPDF_ClosePage(pagePtr);
    }
  }

  /**
   * Cuando la plataforma confirma la escritura: el documento pasa a los bytes guardados (la vista, la
   * búsqueda, la vista Anotaciones y el siguiente guardado). Se abre con ellos un documento nuevo para
   * la vista, que muestra lo mismo que el anterior, y el anterior se cierra: no quedan dos copias del
   * fichero en la memoria del motor. Si los bytes no abren, todo sigue como estaba.
   */
  markSaved(id: DocumentId, bytes: Uint8Array): void {
    const entry = this.entry(id);
    if (bytes.length === 0) throw new EngineError('format', 'El fichero está vacío.');
    const data = this.alloc(bytes.length);
    this.heap().set(bytes, data);
    const doc = this.m.FPDF_LoadMemDocument(data, bytes.length, entry.password);
    if (!doc) {
      const code = this.m.FPDF_GetLastError();
      this.free(data);
      throw openError(code);
    }
    if (this.m.FPDF_GetPageCount(doc) !== this.m.FPDF_GetPageCount(entry.doc)) {
      this.m.FPDF_CloseDocument(doc);
      this.free(data);
      throw new EngineError('operation', 'Lo guardado no tiene las mismas páginas.');
    }
    this.m.FPDF_CloseDocument(entry.doc);
    this.free(entry.data);
    Object.assign(entry, { doc, data, size: bytes.length });
  }

  /** Dónde está, en el documento de la vista, lo que toca un cambio: el número de objeto de la página
   *  y, si edita o borra, el de la anotación y su `Popup`, con su índice en `/Annots`. */
  private placeOf(viewDoc: number, change: SaveChange): SavePlace {
    const kind = change?.kind;
    if (kind !== 'create' && kind !== 'edit' && kind !== 'delete')
      throw new EngineError('operation', `Cambio desconocido: ${String(kind)}.`);
    return this.withDocPage(viewDoc, change.page, (pagePtr) => {
      const pageObject = this.m.EPDFDoc_GetPageObjectNumberByIndex(viewDoc, change.page);
      if (change.kind === 'create') return { pageObject, target: null, popup: null };
      const annot = this.findAnnot(pagePtr, change.key, true);
      try {
        const popup = this.popupOf(annot);
        let popupPlace: AnnotPlace | null = null;
        if (popup) {
          popupPlace = this.annotPlace(pagePtr, popup);
          this.m.FPDFPage_CloseAnnot(popup);
        }
        return { pageObject, target: this.annotPlace(pagePtr, annot), popup: popupPlace };
      } finally {
        this.m.FPDFPage_CloseAnnot(annot);
      }
    });
  }

  private annotPlace(pagePtr: number, annot: number): AnnotPlace {
    return {
      object: this.m.EPDFAnnot_GetObjectNumber(annot),
      index: this.m.FPDFPage_GetAnnotIndex(pagePtr, annot),
    };
  }

  /** Aplica un cambio al documento aparte, en su página cargada por número de objeto. Devuelve si la
   *  anotación tiene una `/AP` nueva. */
  private applyToFile(doc: number, change: SaveChange, place: SavePlace): boolean {
    const pagePtr = place.pageObject > 0 ? this.m.EPDFDoc_LoadPageByObjectNumber(doc, place.pageObject) : 0;
    const apply = (page: number) => {
      switch (change.kind) {
        case 'create':
          this.createOn(page, change.annotation, false);
          return true;
        case 'edit': {
          this.checkEdit(change.edit);
          const annot = this.annotAt(page, place.target!);
          try {
            return this.updateOn(page, annot, change.edit);
          } finally {
            this.m.FPDFPage_CloseAnnot(annot);
          }
        }
        case 'delete':
          this.removeFromFile(page, place);
          return false;
      }
    };
    // Sin número de objeto (no debería pasar): por su índice, que lee las páginas anteriores.
    if (!pagePtr) return this.withDocPage(doc, change.page, apply);
    try {
      return apply(pagePtr);
    } finally {
      this.m.FPDF_ClosePage(pagePtr);
    }
  }

  /**
   * Índice en `/Annots` de la anotación de ese número de objeto: primero el que tenía en la vista, que
   * solo lee esa anotación; si ahí hay otra, la busca por su número. -1 si no está.
   */
  private indexIn(pagePtr: number, { object, index }: AnnotPlace): number {
    if (object <= 0) return -1;
    if (index >= 0 && index < this.m.FPDFPage_GetAnnotCount(pagePtr)) {
      const annot = this.m.FPDFPage_GetAnnot(pagePtr, index);
      if (annot) {
        const same = this.m.EPDFAnnot_GetObjectNumber(annot) === object;
        this.m.FPDFPage_CloseAnnot(annot);
        if (same) return index;
      }
    }
    const annot = this.m.EPDFPage_GetAnnotByObjectNumber(pagePtr, object);
    if (!annot) return -1;
    try {
      return this.m.FPDFPage_GetAnnotIndex(pagePtr, annot);
    } finally {
      this.m.FPDFPage_CloseAnnot(annot);
    }
  }

  /** La anotación de ese sitio en el documento aparte (hay que cerrarla). */
  private annotAt(pagePtr: number, place: AnnotPlace): number {
    const index = this.indexIn(pagePtr, place);
    const annot = index >= 0 ? this.m.FPDFPage_GetAnnot(pagePtr, index) : 0;
    if (!annot) throw new EngineError('operation', 'La anotación no está en el fichero guardado.');
    return annot;
  }

  /** Borra de verdad una anotación con su `Popup`: el que tenía en la vista o, si allí ya no lo tenía,
   *  el que enlaza en el fichero. Primero el de índice mayor, para que el otro no se mueva. */
  private removeFromFile(pagePtr: number, place: SavePlace): void {
    const index = this.indexIn(pagePtr, place.target!);
    if (index < 0) throw new EngineError('operation', 'La anotación no está en el fichero guardado.');
    let popupIndex = place.popup ? this.indexIn(pagePtr, place.popup) : -1;
    if (popupIndex < 0) {
      const annot = this.m.FPDFPage_GetAnnot(pagePtr, index);
      const popup = annot ? this.popupOf(annot) : 0;
      if (popup) {
        popupIndex = this.m.FPDFPage_GetAnnotIndex(pagePtr, popup);
        this.m.FPDFPage_CloseAnnot(popup);
      }
      if (annot) this.m.FPDFPage_CloseAnnot(annot);
    }
    const indices = (popupIndex >= 0 ? [index, popupIndex] : [index]).sort((a, b) => b - a);
    for (const i of indices) this.check(this.m.FPDFPage_RemoveAnnot(pagePtr, i));
  }

  /**
   * Comprueba lo guardado antes de devolverlo: abre con la contraseña del documento y tiene páginas; si
   * el original estaba cifrado, sigue cifrado, y sin la contraseña no abre si antes la pedía (si no,
   * `encryption`); su tabla de referencias vale sin reconstruirla, si la del original valía; las
   * páginas tocadas tienen sus anotaciones, con su apariencia; y empieza por los bytes guardados,
   * intactos (constitución §3).
   */
  private checkSaved(entry: OpenEntry, bytes: Uint8Array, touched: Touched): void {
    const encrypted = this.m.EPDF_IsEncrypted(entry.doc);
    const validTable = this.m.FPDF_DocumentHasValidCrossReferenceTable(entry.doc);
    const data = this.alloc(bytes.length);
    try {
      this.heap().set(bytes, data);
      const doc = this.m.FPDF_LoadMemDocument(data, bytes.length, entry.password);
      if (!doc)
        throw new EngineError('not_a_pdf', `Lo guardado no abre (error ${this.m.FPDF_GetLastError()}).`);
      const pages = this.m.FPDF_GetPageCount(doc);
      const stillEncrypted = this.m.EPDF_IsEncrypted(doc);
      let complete: boolean;
      try {
        complete =
          (!validTable || this.m.FPDF_DocumentHasValidCrossReferenceTable(doc)) &&
          this.hasAnnots(doc, touched);
      } finally {
        this.m.FPDF_CloseDocument(doc);
      }
      if (pages <= 0) throw new EngineError('not_a_pdf', 'Lo guardado no tiene páginas.');
      if (encrypted) {
        const lost = () =>
          new EngineError('encryption', 'Lo guardado no conserva el cifrado del original: no se guarda.');
        if (!stillEncrypted) throw lost();
        if (entry.password !== '') {
          const open = this.m.FPDF_LoadMemDocument(data, bytes.length, '');
          if (open) {
            this.m.FPDF_CloseDocument(open);
            throw lost();
          }
          if (this.m.FPDF_GetLastError() !== 4) throw lost();
        }
      }
      const heap = this.heap();
      let intact = bytes.length > entry.size;
      for (let i = 0; intact && i < entry.size; i++) intact = heap[entry.data + i] === bytes[i];
      if (!intact)
        throw new EngineError('operation', 'Lo guardado no empieza por el fichero tal como estaba.');
      if (!complete) throw new EngineError('operation', 'A lo guardado le faltan anotaciones o referencias.');
    } finally {
      this.free(data);
    }
  }

  /** Si las páginas tocadas tienen en `doc` las anotaciones que les dejaron los cambios, y las nuevas o
   *  editadas, su apariencia (un `Popup` no la lleva). */
  private hasAnnots(doc: number, { annex, annots }: Touched): boolean {
    for (const [pageObject, expected] of annots) {
      if (this.annotObjects(doc, pageObject).join() !== expected.join()) return false;
      const pagePtr = this.m.EPDFDoc_LoadPageByObjectNumber(doc, pageObject);
      try {
        for (const [index, num] of expected.entries()) {
          if (!annex?.annotations.has(num)) continue;
          const annot = this.m.FPDFPage_GetAnnot(pagePtr, index);
          const ok =
            this.m.FPDFAnnot_GetSubtype(annot) === FPDF_ANNOT_POPUP ||
            this.m.EPDFAnnot_HasAppearanceStream(annot, FPDF_ANNOT_APPEARANCEMODE_NORMAL);
          this.m.FPDFPage_CloseAnnot(annot);
          if (!ok) return false;
        }
      } finally {
        this.m.FPDF_ClosePage(pagePtr);
      }
    }
    return true;
  }

  /** Solo para los tests del motor (core.test.ts): el documento de la vista serializado tal cual, para
   *  ver lo que escriben sus operaciones. La app guarda con `saveChanges` (D-02), y el Worker no lo
   *  expone. */
  snapshot(id: DocumentId): Uint8Array<ArrayBuffer> {
    return this.serialize(this.entry(id).doc, FPDF_INCREMENTAL);
  }

  private serialize(doc: number, flags: number): Uint8Array<ArrayBuffer> {
    return this.withSaved(doc, flags, (saved) => saved.slice());
  }

  /** Lo que guarda PDFium, en la memoria del motor: vale hasta que `fn` vuelve. `fn` no reserva. */
  private withSaved<T>(doc: number, flags: number, fn: (saved: Uint8Array) => T): T {
    const writer = this.m.PDFiumExt_OpenFileWriter();
    if (!writer) throw new EngineError('operation', 'Sin memoria para guardar.');
    try {
      const ok = this.m.FPDF_SaveAsCopy(doc, writer, flags);
      if (!ok) throw new EngineError('operation', 'PDFium no pudo guardar el documento.');
      const size = this.m.PDFiumExt_GetFileWriterSize(writer);
      const ptr = this.alloc(Math.max(1, size));
      try {
        this.m.PDFiumExt_GetFileWriterData(writer, ptr, size);
        return fn(this.heap().subarray(ptr, ptr + size));
      } finally {
        this.free(ptr);
      }
    } finally {
      this.m.PDFiumExt_CloseFileWriter(writer);
    }
  }

  close(id: DocumentId): void {
    const entry = this.docs.get(id);
    if (!entry) return;
    this.docs.delete(id);
    this.texts.delete(id);
    this.m.FPDF_CloseDocument(entry.doc);
    this.free(entry.data);
  }

  private check(ok: boolean): void {
    if (!ok) throw new EngineError('operation', 'PDFium rechazó la operación sobre la anotación.');
  }
}
