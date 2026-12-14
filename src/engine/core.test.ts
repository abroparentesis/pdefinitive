import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { init } from '@embedpdf/pdfium';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  ANNOTATED,
  FIXED_IDS,
  FIXTURE_PASSWORD,
  INDEX_XYZ_TOP,
  KNOWN_LINE,
  TEXT_COUNTS,
  SIGNED,
  TEXT_LINES,
  linkRect,
} from '../../tools/generate-fixtures.mjs';
import { appendRevision, verifySignatures } from '../../tools/verify-signature.mjs';
import { netChanges, saveChangesOf, type Created, type Step } from '../ui/annotations/history';
import { Core, subtypeName, type RgbaBitmap } from './core';
import { EngineError, type NewAnnotation, type OutlineItem, type SaveChange } from './protocol';

const ROOT = join(import.meta.dirname, '..', '..');
const readFixture = (name: string) => new Uint8Array(readFileSync(join(ROOT, 'fixtures', name)));
const THOUSAND_PAGES = join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf');
const PDFJS_FONTS = join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';

let core: Core;

beforeAll(async () => {
  const path = createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm');
  const wasmBinary = readFileSync(path).buffer as ArrayBuffer;
  core = new Core(await init({ wasmBinary }));
});

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof EngineError) return error.code;
    throw error;
  }
  throw new Error('no lanzó');
}

describe('engine core', () => {
  test('opens the multi-page fixture and returns its page sizes', () => {
    const { id, pageCount } = core.open(readFixture('varias-paginas.pdf'));
    expect(pageCount).toBe(12);
    const sizes = core.pageSizes(id);
    expect(sizes).toHaveLength(12);
    expect(sizes[0].width).toBeCloseTo(595.28, 1);
    expect(sizes[0].height).toBeCloseTo(841.89, 1);
    expect(sizes[6].width).toBeGreaterThan(sizes[6].height); // la 7 es apaisada
    core.close(id);
  });

  test('renders a page to scale as opaque RGBA with content', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    const bitmap = core.render(id, 0, 0.5);
    expect(bitmap.width).toBe(298);
    expect(bitmap.height).toBe(421);
    expect(bitmap.pixels.length).toBe(298 * 421 * 4);
    let dark = 0;
    for (let i = 0; i < bitmap.pixels.length; i += 4) {
      expect(bitmap.pixels[i + 3]).toBe(255);
      if (bitmap.pixels[i] < 128) dark++;
    }
    expect(dark).toBeGreaterThan(500); // hay texto y marco pintados
    core.close(id);
  });

  test('the pixels own their whole ArrayBuffer, outside engine memory (the Worker transfers it, ADR-007)', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    const { pixels } = core.render(id, 1, 0.5);
    expect(pixels.byteOffset).toBe(0);
    expect(pixels.buffer.byteLength).toBe(pixels.length);
    // Con un búfer dado (uno que la interfaz devolvió), lo rellena en lugar de crear otro.
    const reused = new Uint8ClampedArray(pixels.length).fill(7);
    const again = core.render(id, 1, 0.5, (bytes) => {
      expect(bytes).toBe(reused.length);
      return reused;
    });
    expect(again.pixels).toBe(reused);
    expect(again.pixels).toEqual(pixels);
    core.close(id);
  });

  test('a corrupt PDF gives a format error and the engine keeps working', () => {
    expect(codeOf(() => core.open(readFixture('corrupto.pdf')))).toBe('format');
    expect(codeOf(() => core.open(new Uint8Array()))).toBe('format');
    const { id, pageCount } = core.open(readFixture('varias-paginas.pdf'));
    expect(pageCount).toBe(12);
    core.close(id);
  });

  test('password: without it or wrong gives "password"; with it, it opens', () => {
    const bytes = readFixture('contrasena.pdf');
    expect(codeOf(() => core.open(bytes))).toBe('password');
    expect(codeOf(() => core.open(bytes, 'incorrecta'))).toBe('password');
    const { id, pageCount } = core.open(bytes, FIXTURE_PASSWORD);
    expect(pageCount).toBe(2);
    expect(core.render(id, 0, 0.25).width).toBeGreaterThan(0);
    core.close(id);
  });

  test('contrasena.pdf is standard encryption: pdf.js opens it only with the password', async () => {
    const data = () => readFixture('contrasena.pdf');
    await expect(getDocument({ data: data(), standardFontDataUrl: PDFJS_FONTS }).promise).rejects.toThrow();
    const task = getDocument({ data: data(), password: FIXTURE_PASSWORD, standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(2);
    const content = await (await pdf.getPage(1)).getTextContent();
    expect(content.items.map((i) => ('str' in i ? i.str : '')).join(' ')).toContain('protegido');
    await task.destroy();
  });

  test('fileId: first element of /ID, or null without /ID', () => {
    const opened = core.open(readFixture('contrasena.pdf'), FIXTURE_PASSWORD);
    expect(core.fileId(opened.id)).toBe(FIXED_IDS['contrasena.pdf']);
    core.close(opened.id);
    const plain = core.open(readFixture('varias-paginas.pdf'));
    expect(core.fileId(plain.id)).toBeNull();
    core.close(plain.id);
  });

  test('annotation subtypes: PDFium names, and Unknown(n) outside its table', () => {
    expect(subtypeName(9)).toBe('Highlight');
    expect(subtypeName(0)).toBe('Unknown');
    expect(subtypeName(99)).toBe('Unknown(99)');
  });

  test('anotado.pdf: PDFium reads the other reader’s annotations of both pages (T-01)', () => {
    const { id } = core.open(readFixture('anotado.pdf'));
    const subtypes = (page: number) => core.annotations(id, page).map((a) => a.subtype);
    expect(subtypes(0)).toEqual(['Highlight', 'Underline', 'StrikeOut', 'FreeText', 'Link']);
    // El Popup es parte de su nota: no sale aparte.
    expect(subtypes(1)).toEqual(['Text']);
    core.close(id);
  });

  test('page and document errors', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    expect(codeOf(() => core.render(id, 12, 1))).toBe('page');
    expect(codeOf(() => core.render(id, 0, 0))).toBe('operation');
    core.close(id);
    expect(codeOf(() => core.pageSizes(id))).toBe('document');
  });

  test('Highlight saved from a separate document (D-02): original intact, small annex, readable by PDFium and pdf.js', async () => {
    const original = readFixture('varias-paginas.pdf');
    const { id, pageCount } = core.open(original);
    // CA10 con el fixture: todas las páginas pintadas y una búsqueda en el documento de la vista.
    for (let page = 0; page < pageCount; page++) core.render(id, page, 0.25);
    expect(core.search(id, 'página', 0, pageCount).length).toBeGreaterThan(0);
    const rect = { left: 72, bottom: 715, right: 330, top: 770 };
    const mark = { subtype: 'Highlight', name: 'pdefinitive-h0', color: { r: 255, g: 220, b: 0 } } as const;
    const saved = core.saveChanges(id, [{ kind: 'create', page: 0, annotation: { ...mark, quads: [rect] } }]);
    core.close(id);

    // Incremental: los bytes originales, intactos, al principio; el anexo, de menos de 16 KB (CA10).
    expect(saved.length).toBeGreaterThan(original.length);
    expect(Buffer.from(saved.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true);
    expect(saved.length - original.length).toBeLessThan(16 * 1024);
    const appended = new TextDecoder('latin1').decode(saved.subarray(original.length));
    expect(appended).toContain('/Highlight');
    expect(appended).toContain('/QuadPoints');
    expect(appended).toContain('/AP');

    const reopened = core.open(saved);
    expect(core.annotations(reopened.id, 0).map((a) => a.subtype)).toEqual(['Highlight']);
    expect(core.annotations(reopened.id, 1)).toEqual([]);
    // La apariencia generada se pinta: un punto del cuadro sin texto sale amarillo; uno fuera, blanco.
    const bitmap = core.render(reopened.id, 0, 1);
    const pixel = (x: number, yPdf: number) => {
      const i = (Math.round(bitmap.height - yPdf) * bitmap.width + x) * 4;
      return Array.from(bitmap.pixels.subarray(i, i + 3));
    };
    const [r, g, b] = pixel(310, 765);
    expect(r).toBeGreaterThan(240);
    expect(g).toBeGreaterThan(200);
    expect(b).toBeLessThan(200);
    expect(pixel(450, 765)).toEqual([255, 255, 255]);
    core.close(reopened.id);

    // Lector independiente.
    const task = getDocument({
      data: saved.slice(),

      standardFontDataUrl: PDFJS_FONTS,
    });
    const annotations = await (await (await task.promise).getPage(1)).getAnnotations();
    const highlight = annotations.find((a) => a.subtype === 'Highlight');
    expect(highlight).toBeDefined();
    expect(Array.from(highlight!.color)).toEqual([255, 220, 0]);
    expect(highlight!.rect.map(Math.round)).toEqual([72, 715, 330, 770]);
    await task.destroy();
  });

  // --- T-17: giro y regiones ---

  /** Diferencias entre una región de `full` y `part`, que mide lo que la región: píxeles distintos y
   *  la mayor diferencia de un canal. */
  function compare(full: RgbaBitmap, part: RgbaBitmap, x0: number, y0: number) {
    let pixels = 0;
    let max = 0;
    for (let y = 0; y < part.height; y++) {
      for (let x = 0; x < part.width; x++) {
        const a = ((y0 + y) * full.width + x0 + x) * 4;
        const b = (y * part.width + x) * 4;
        let d = 0;
        for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(full.pixels[a + c] - part.pixels[b + c]));
        if (d > 0) pixels++;
        max = Math.max(max, d);
      }
    }
    return { pixels, max };
  }

  // PDFium no es invariante al mover el origen del mapa de bits: el suavizado de los trazos varía en
  // ±1–2 niveles (core.ts, TILE_MARGIN). La tesela de origen (0, 0) sí es idéntica.
  test('a tile matches its crop of the whole page: same size, AA within 2 levels, also rotated (T-17)', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    for (const scale of [1.7, 4]) {
      for (const rotation of [0, 90, 180, 270] as const) {
        const full = core.render(id, 0, scale, undefined, { rotation });
        for (let y0 = 0; y0 < full.height; y0 += 1024) {
          for (let x0 = 0; x0 < full.width; x0 += 1024) {
            const clip = {
              x: x0,
              y: y0,
              width: Math.min(1024, full.width - x0),
              height: Math.min(1024, full.height - y0),
            };
            const tile = core.render(id, 0, scale, undefined, { rotation, clip });
            expect([tile.width, tile.height]).toEqual([clip.width, clip.height]);
            const { pixels, max } = compare(full, tile, x0, y0);
            const label = `${scale} ${rotation}° ${x0},${y0}: ${pixels} px, ${max} niveles`;
            expect(max, label).toBeLessThanOrEqual(2);
            expect(pixels / (clip.width * clip.height), label).toBeLessThan(0.005);
            if (x0 === 0 && y0 === 0) expect(pixels, label).toBe(0);
          }
        }
      }
    }
    core.close(id);
  });

  test('rotated 90°, width and height swap and the top-left corner goes to the top right (T-17)', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    const upright = core.render(id, 0, 0.5);
    const turned = core.render(id, 0, 0.5, undefined, { rotation: 90 });
    expect([turned.width, turned.height]).toEqual([upright.height, upright.width]);
    // «Página 1» va arriba a la izquierda: girada 90° a la derecha, queda arriba a la derecha.
    const darkIn = (b: RgbaBitmap, x0: number, y0: number, w: number, h: number) => {
      let dark = 0;
      for (let y = y0; y < y0 + h; y++)
        for (let x = x0; x < x0 + w; x++) if (b.pixels[(y * b.width + x) * 4] < 128) dark++;
      return dark;
    };
    expect(darkIn(upright, 30, 30, 120, 40)).toBeGreaterThan(100);
    expect(darkIn(turned, turned.width - 70, 30, 40, 120)).toBeGreaterThan(100);
    expect(darkIn(turned, 30, 30, 40, 120)).toBeLessThan(20);
    core.close(id);
  });

  test('a region outside the page or a bad rotation is an operation error (T-17)', () => {
    const { id } = core.open(readFixture('varias-paginas.pdf'));
    const width = core.render(id, 0, 0.5).width;
    expect(
      codeOf(() =>
        core.render(id, 0, 0.5, undefined, { clip: { x: width - 10, y: 0, width: 20, height: 5 } }),
      ),
    ).toBe('operation');
    expect(
      codeOf(() => core.render(id, 0, 0.5, undefined, { clip: { x: 0, y: 0, width: 0, height: 5 } })),
    ).toBe('operation');
    expect(codeOf(() => core.render(id, 0, 0.5, undefined, { rotation: 45 as never }))).toBe('operation');
    core.close(id);
  });

  // --- T-18: índice y enlaces (con los fixtures de T-16) ---

  test('outline: nested tree, destinations with page and position, a bookmark without one (T-18)', () => {
    const { id } = core.open(readFixture('indice.pdf'));
    expect(core.fileId(id)).toBe(FIXED_IDS['indice.pdf']);
    const outline = core.outline(id);
    const shape = (items: OutlineItem[]): unknown[] =>
      items.map((i) => [i.title, i.dest?.page ?? null, shape(i.children)]);
    expect(shape(outline)).toEqual([
      [
        'Capítulo 1',
        0,
        [
          ['1.1', 1, [['1.1.1', 2, []]]],
          ['1.2', 3, []],
        ],
      ],
      ['Capítulo 2', 4, [['2.1', 6, []]]],
      ['Marcador sin destino', null, []],
      ['Capítulo 3', 9, []],
    ]);
    expect(outline[0].dest).toEqual({ page: 0, x: null, y: null }); // /Fit: solo la página
    const xyz = outline[1].children[0].dest!;
    expect(xyz).toEqual({ page: 6, x: 0, y: INDEX_XYZ_TOP });
    // En la página mostrada: arriba a la izquierda es (0, 0) y abajo a la derecha, (1, 1).
    const place = core.locate(id, xyz);
    expect(place.page).toBe(6);
    expect(place.left).toBeCloseTo(0, 3);
    expect(place.top).toBeCloseTo((841.89 - INDEX_XYZ_TOP) / 841.89, 3);
    expect(core.locate(id, outline[0].dest!)).toEqual({ page: 0, left: null, top: null });
    core.close(id);
    const plain = core.open(readFixture('varias-paginas.pdf'));
    expect(core.outline(plain.id)).toEqual([]);
    core.close(plain.id);
  });

  test('links: internal destinations, URIs, and only the type of any other action (T-18)', () => {
    const { id } = core.open(readFixture('enlaces.pdf'));
    const links = core.links(id, 0);
    expect(links.map((l) => l.target)).toEqual([
      { kind: 'internal', dest: { page: 2, x: null, y: null } },
      { kind: 'internal', dest: { page: 3, x: null, y: null } },
      { kind: 'uri', uri: 'https://example.org/ruta?x=1' },
      { kind: 'uri', uri: 'mailto:alguien@example.org' },
      { kind: 'uri', uri: 'file:///C:/Windows/win.ini' },
      { kind: 'uri', uri: 'pdefinitive-prueba:abc' },
      { kind: 'other', action: 'launch' },
      { kind: 'other', action: 'unsupported' },
    ]);
    links.forEach((l, k) => {
      const [left, bottom, right, top] = linkRect(k);
      // En la página mostrada: fracciones desde arriba a la izquierda.
      expect(l.area.left).toBeCloseTo(left / 595.28, 3);
      expect(l.area.right).toBeCloseTo(right / 595.28, 3);
      expect(l.area.top).toBeCloseTo((841.89 - top) / 841.89, 3);
      expect(l.area.bottom).toBeCloseTo((841.89 - bottom) / 841.89, 3);
      expect([l.rect.left, l.rect.bottom, l.rect.right, l.rect.top].map(Math.round)).toEqual([
        left,
        bottom,
        right,
        top,
      ]);
    });
    expect(core.links(id, 1)).toEqual([]);
    core.close(id);
  });

  test('search: «busqueda» finds every form; «año» finds año and AÑO, «ano» none (T-29, CA8)', () => {
    const { id, pageCount } = core.open(readFixture('texto.pdf'));
    const count = (query: string) => core.search(id, query, 0, pageCount).length;
    expect(count('busqueda')).toBe(TEXT_COUNTS.busqueda);
    expect(count('BÚSQUEDA')).toBe(TEXT_COUNTS.busqueda);
    expect(count('año')).toBe(TEXT_COUNTS.año);
    expect(count('AÑO')).toBe(TEXT_COUNTS.año);
    expect(count('ano')).toBe(0);
    expect(count('pinguino')).toBe(TEXT_COUNTS.pinguino);
    expect(count('   ')).toBe(0);
    // Por tramos: la suma de los tramos es el todo, en orden de página.
    const pages = [0, 1, 2].flatMap((p) => core.search(id, 'busqueda', p, p + 1).map((m) => m.page));
    expect(pages).toEqual([0, 0, 0, 0, 0, 0, 1, 2]);
    // Un tramo fuera del documento se recorta.
    expect(core.search(id, 'busqueda', 2, 99)).toHaveLength(1);
    core.close(id);
  });

  test('search: across the end-of-line hyphen and line breaks; boxes fall inside the page (T-29)', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    // «bús-⏎queda» y «sigue en la línea» con el salto entre medias.
    const joined = core.search(id, 'la busqueda sigue', 0, 1);
    expect(joined).toHaveLength(1);
    expect(joined[0].areas.length).toBeGreaterThanOrEqual(2); // dos líneas, dos cajas
    expect(core.search(id, 'detras. en minusculas', 0, 1)).toHaveLength(1);
    for (const match of core.search(id, 'busqueda', 0, 3)) {
      for (const a of match.areas) {
        expect(a.left).toBeGreaterThanOrEqual(0);
        expect(a.right).toBeLessThanOrEqual(1);
        expect(a.top).toBeGreaterThanOrEqual(0);
        expect(a.bottom).toBeLessThanOrEqual(1);
        expect(a.right).toBeGreaterThan(a.left);
        expect(a.bottom).toBeGreaterThan(a.top);
      }
    }
    // La primera «Búsqueda» de la página 1, en la línea de altura 716 (puntos desde abajo).
    const first = core.search(id, 'busqueda', 0, 1)[0].areas[0];
    const y = (841.89 - 716) / 841.89;
    expect(first.top).toBeLessThan(y);
    expect(first.bottom).toBeGreaterThan(y - 0.005);
    core.close(id);
  });

  test('search: a PDF without text gives no matches (T-29)', () => {
    const { id } = core.open(readFixture('sin-texto.pdf'));
    expect(core.search(id, 'a', 0, 1)).toEqual([]);
    expect(core.textRuns(id, 0)).toEqual([]);
    core.close(id);
  });

  test('text runs: the known line comes out whole, in its place, in reading order (T-31, CA9)', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const runs = core.textRuns(id, 0);
    const known = runs.find((r) => r.text === KNOWN_LINE);
    expect(known, runs.map((r) => r.text).join(' | ')).toBeDefined();
    const y = (841.89 - TEXT_LINES[0][1][0]) / 841.89; // línea base, desde arriba
    expect(known!.area.top).toBeLessThan(y);
    expect(known!.area.bottom).toBeGreaterThan(y - 0.01);
    expect(known!.area.left).toBeCloseTo(72 / 595.28, 2);
    // Orden de lectura: las líneas, de arriba abajo, cada una empezando línea.
    const tops = runs.filter((r) => r.newline).map((r) => r.area.top);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(runs[0].text).toBe(TEXT_LINES[0][0][1]);
    expect(runs.at(-1)!.text).toBe(TEXT_LINES[0].at(-1)![1]);
    // La palabra partida conserva su guion al copiar.
    expect(runs.map((r) => r.text)).toContain(TEXT_LINES[0][6][1]);
    core.close(id);
  });

  test('render with invert: white becomes black and the reverse; alpha stays (F-08)', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const plain = core.render(id, 0, 0.5);
    const inverted = core.render(id, 0, 0.5, undefined, { invert: true });
    expect(inverted.width).toBe(plain.width);
    for (let i = 0; i < plain.pixels.length; i += 997 * 4) {
      expect(inverted.pixels[i]).toBe(255 - plain.pixels[i]);
      expect(inverted.pixels[i + 1]).toBe(255 - plain.pixels[i + 1]);
      expect(inverted.pixels[i + 2]).toBe(255 - plain.pixels[i + 2]);
      expect(inverted.pixels[i + 3]).toBe(255);
    }
    expect(Array.from(inverted.pixels.subarray(0, 4))).toEqual([0, 0, 0, 255]); // esquina: blanco → negro
    core.close(id);
  });

  test('verify: valid bytes open and close without leaving a document; others are not_a_pdf (D-04)', () => {
    core.verify(readFixture('texto.pdf'));
    core.verify(readFixture('contrasena.pdf')); // cifrado, pero un PDF
    expect(codeOf(() => core.verify(readFixture('corrupto.pdf')))).toBe('not_a_pdf');
    expect(codeOf(() => core.verify(new Uint8Array()))).toBe('not_a_pdf');
    expect(codeOf(() => core.verify(new TextEncoder().encode('no es un PDF')))).toBe('not_a_pdf');
    // Ningún documento quedó abierto: el siguiente id es el siguiente de verdad.
    const a = core.open(readFixture('texto.pdf')).id;
    const b = core.open(readFixture('texto.pdf')).id;
    expect(b).toBe(a + 1);
    core.close(a);
    core.close(b);
  });

  test.skipIf(!existsSync(THOUSAND_PAGES))('search: the whole 1,000-page PDF in chunks of 25 pages', () => {
    const { id, pageCount } = core.open(new Uint8Array(readFileSync(THOUSAND_PAGES)));
    const t0 = performance.now();
    let found = 0;
    let firstMs = Infinity;
    for (let from = 0; from < pageCount; from += 25) {
      found += core.search(id, 'que', from, from + 25).length;
      if (found > 0 && firstMs === Infinity) firstMs = performance.now() - t0;
    }
    const totalMs = performance.now() - t0;
    expect(found).toBeGreaterThan(1000);
    expect(firstMs).toBeLessThan(500);
    expect(totalMs).toBeLessThan(10_000);
    // La segunda vez, con el texto ya en caché, cuesta mucho menos.
    const t1 = performance.now();
    for (let from = 0; from < pageCount; from += 25) core.search(id, 'molino', from, from + 25);
    expect(performance.now() - t1).toBeLessThan(totalMs);
    core.close(id);
  });

  test('search: an encrypted document opened with its password (the search reopens it)', () => {
    const { id, pageCount } = core.open(readFixture('contrasena.pdf'), FIXTURE_PASSWORD);
    expect(core.search(id, 'contraseña', 0, pageCount)).toHaveLength(2);
    expect(core.search(id, 'contrasena', 0, pageCount)).toHaveLength(0);
    core.close(id);
  });

  test('search reads the pages in a document of its own, closed after each chunk: the one of the view never loads them (memory, tramo 3)', async () => {
    // Lo que PDFium lee de una página se queda en su documento hasta cerrarlo. Leídas las 1.000 en
    // el de la vista, la memoria del motor (que no se devuelve) quedaba troceada y en alta densidad
    // crecía 33 MB para siempre: lo mide test:memoria sobre la app; aquí, el mecanismo.
    const path = createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm');
    const module = await init({ wasmBinary: readFileSync(path).buffer as ArrayBuffer });
    const fns = module as unknown as Record<string, (...args: unknown[]) => number>;
    const opened: number[] = [];
    const closed: number[] = [];
    const loadedIn: number[] = [];
    const spy = (name: string, record: (result: number, args: unknown[]) => void) => {
      const original = fns[name];
      fns[name] = (...args: unknown[]) => {
        const result = original(...args);
        record(result, args);
        return result;
      };
    };
    spy('FPDF_LoadMemDocument', (doc) => opened.push(doc));
    spy('FPDF_CloseDocument', (_, [doc]) => closed.push(doc as number));
    spy('FPDF_LoadPage', (_, [doc]) => loadedIn.push(doc as number));
    const own = new Core(module);
    const { id, pageCount } = own.open(readFixture('texto.pdf'));
    const view = opened[0];
    expect(own.search(id, 'busqueda', 0, pageCount)).toHaveLength(TEXT_COUNTS.busqueda);
    expect(loadedIn.length).toBeGreaterThan(0);
    expect(loadedIn).not.toContain(view);
    const forSearch = opened.slice(1);
    expect(forSearch.length).toBeGreaterThan(0);
    expect(closed).toEqual(forSearch);
    own.render(id, 0, 0.5); // la vista sí carga en el suyo
    expect(loadedIn.at(-1)).toBe(view);
    own.close(id);
  });

  test.skipIf(!existsSync(THOUSAND_PAGES))('opens the 1,000-page PDF from the corpus', () => {
    const t0 = performance.now();
    const { id, pageCount } = core.open(new Uint8Array(readFileSync(THOUSAND_PAGES)));
    const sizes = core.pageSizes(id);
    core.render(id, 0, 1.5);
    const ms = performance.now() - t0;
    expect(pageCount).toBeGreaterThanOrEqual(1000);
    expect(sizes).toHaveLength(pageCount);
    expect(ms).toBeLessThan(2000);
    core.close(id);
  });
});

// --- Spec 002: marcas en el motor (T-04) ---

describe('marks in the engine (spec 002, T-04)', () => {
  const MARK = { yellow: '#FFD400', green: '#8EDE6B', blue: '#5CACFF', pink: '#FF8FCA', red: '#E5484D' };
  const rgb = (hex: string) => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  });
  const bytesOf = (hex: string) => Object.values(rgb(hex));
  let names = 0;
  const newName = () => `pdefinitive-prueba-${++names}`;
  const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

  async function readWithPdfjs(bytes: Uint8Array, pageNumber: number) {
    const task = getDocument({ data: bytes.slice(), standardFontDataUrl: PDFJS_FONTS });
    try {
      return await (await (await task.promise).getPage(pageNumber)).getAnnotations();
    } finally {
      await task.destroy();
    }
  }

  /** Ancho de la línea conocida según pdf.js: el lector independiente da las cajas del texto. */
  async function knownLineBox() {
    const task = getDocument({ data: readFixture('texto.pdf'), standardFontDataUrl: PDFJS_FONTS });
    try {
      const { items } = await (await (await task.promise).getPage(1)).getTextContent();
      const item = items.find((i) => 'str' in i && i.str === KNOWN_LINE) as {
        transform: number[];
        width: number;
      };
      return { left: item.transform[4], right: item.transform[4] + item.width, baseline: item.transform[5] };
    } finally {
      await task.destroy();
    }
  }

  /** Color de un píxel de la página 1 pintada a escala 1, en un punto del espacio de usuario. */
  function pixelAt(id: number, x: number, y: number): number[] {
    const bitmap = core.render(id, 0, 1);
    const i = (Math.round(bitmap.height - y) * bitmap.width + Math.round(x)) * 4;
    return Array.from(bitmap.pixels.subarray(i, i + 3));
  }

  test('text runs carry their PDFium characters, in order and without overlapping', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const runs = core.textRuns(id, 0);
    const known = runs.find((r) => r.text === KNOWN_LINE)!;
    expect(known.count).toBe(KNOWN_LINE.length);
    for (let k = 1; k < runs.length; k++)
      expect(runs[k].start, runs[k].text).toBeGreaterThanOrEqual(runs[k - 1].start + runs[k - 1].count);
    core.close(id);
  });

  test('each mark on the known line: one quad on its boxes (±1 pt), exact /C, /CA 1, /NM, /M, /AP, no /T; the highlight multiplies', async () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    const known = core.textRuns(id, 0).find((r) => r.text === KNOWN_LINE)!;
    const chars = { start: known.start, count: known.count };
    const marks = [
      { subtype: 'Highlight', hex: MARK.yellow },
      { subtype: 'Underline', hex: MARK.blue },
      { subtype: 'StrikeOut', hex: MARK.red },
    ] as const;
    const created = marks.map(({ subtype, hex }) =>
      core.createAnnotation(id, 0, { subtype, name: newName(), color: rgb(hex), chars }),
    );
    for (const c of created) expect(c.quads).toHaveLength(1);
    expect(new Set(created.map((c) => c.key)).size).toBe(3);
    const saved = core.snapshot(id);
    core.close(id);

    const box = await knownLineBox();
    const annots = await readWithPdfjs(saved, 1);
    expect(annots.map((a) => a.subtype)).toEqual(['Highlight', 'Underline', 'StrikeOut']);
    annots.forEach((a, k) => {
      const q = Array.from(a.quadPoints as Float32Array);
      expect(q, a.subtype).toHaveLength(8); // un cuadrilátero: una línea
      const [left, right] = [Math.min(q[0], q[4]), Math.max(q[2], q[6])];
      const [bottom, top] = [Math.min(q[5], q[7]), Math.max(q[1], q[3])];
      expect(Math.abs(left - box.left), `${a.subtype} izquierda`).toBeLessThanOrEqual(1);
      expect(Math.abs(right - box.right), `${a.subtype} derecha`).toBeLessThanOrEqual(1);
      // Helvetica 14: de los descendentes (≈ −3 pt) a lo alto de las tildes (≈ +13 pt).
      expect(bottom).toBeGreaterThanOrEqual(box.baseline - 4);
      expect(bottom).toBeLessThan(box.baseline);
      expect(top).toBeGreaterThan(box.baseline + 9);
      expect(top).toBeLessThanOrEqual(box.baseline + 14);
      expect([...a.color], a.subtype).toEqual(bytesOf(marks[k].hex));
      expect(a.hasAppearance).toBe(true);
      expect(a.titleObj.str).toBe('');
      expect(a.modificationDate).toMatch(/^D:\d{14}Z$/);
    });
    const appended = latin1(saved.subarray(original.length));
    expect(appended).not.toMatch(/\/T[\s(<]/); // sin autor (spec 002, F-10)
    for (const c of created) expect(appended).toContain(`/NM(${c.key.slice(3)})`);
    expect(appended.match(/\/BM\/Multiply/g)).toHaveLength(1); // solo el resaltado
    expect(appended.match(/\/CA 1/g)!.length).toBeGreaterThanOrEqual(3);
  });

  test('every mark color gives its exact /C bytes', async () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    const known = core.textRuns(id, 0).find((r) => r.text === KNOWN_LINE)!;
    for (const hex of Object.values(MARK))
      core.createAnnotation(id, 0, {
        subtype: 'Highlight',
        name: newName(),
        color: rgb(hex),
        chars: { start: known.start, count: known.count },
      });
    const saved = core.snapshot(id);
    core.close(id);
    const annots = await readWithPdfjs(saved, 1);
    expect(annots.map((a) => [...a.color])).toEqual(Object.values(MARK).map(bytesOf));
  });

  test('a range over two lines gives one quad per line', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const runs = core.textRuns(id, 0);
    const k = runs.findIndex((r) => r.text === KNOWN_LINE);
    const [a, b] = [runs[k], runs[k + 1]];
    const { quads } = core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: newName(),
      color: rgb(MARK.green),
      chars: { start: a.start, count: b.start + b.count - a.start },
    });
    expect(quads).toHaveLength(2);
    expect(quads[0].bottom).toBeGreaterThan(quads[1].top - 1); // la primera, encima
    // Lo que da la operación vale para crearla otra vez igual (rehacer, D-02).
    const again = core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: newName(),
      color: rgb(MARK.green),
      quads,
    });
    expect(again.quads).toEqual(quads);
    core.close(id);
  });

  test('changing the color changes /C and the appearance on the page', async () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    const known = core.textRuns(id, 0).find((r) => r.text === KNOWN_LINE)!;
    const { key, quads } = core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: newName(),
      color: rgb(MARK.yellow),
      chars: { start: known.start, count: known.count },
    });
    // Debajo de la «E» inicial, sin glifo: el color de la marca, tal cual (multiplicar sobre blanco).
    const [x, y] = [quads[0].left + 2, quads[0].bottom + 1];
    expect(pixelAt(id, x, y)).toEqual(bytesOf(MARK.yellow));
    core.updateAnnotation(id, 0, key, { color: rgb(MARK.blue) });
    expect(pixelAt(id, x, y)).toEqual(bytesOf(MARK.blue));
    expect(core.annotations(id, 0).find((a) => a.key === key)!.color).toEqual(rgb(MARK.blue));
    const saved = core.snapshot(id);
    core.close(id);
    const [annot] = await readWithPdfjs(saved, 1);
    expect([...annot.color]).toEqual(bytesOf(MARK.blue));
  });

  test('hiding takes it off the page (the pixel turns white again) and showing brings it back, same key', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const known = core.textRuns(id, 0).find((r) => r.text === KNOWN_LINE)!;
    const { key, quads } = core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: newName(),
      color: rgb(MARK.pink),
      chars: { start: known.start, count: known.count },
    });
    const [x, y] = [quads[0].left + 2, quads[0].bottom + 1];
    expect(pixelAt(id, x, y)).toEqual(bytesOf(MARK.pink));
    core.setAnnotationHidden(id, 0, key, true);
    expect(pixelAt(id, x, y)).toEqual([255, 255, 255]);
    expect(core.annotations(id, 0)).toEqual([]);
    core.setAnnotationHidden(id, 0, key, false);
    expect(pixelAt(id, x, y)).toEqual(bytesOf(MARK.pink));
    expect(core.annotations(id, 0).map((a) => a.key)).toEqual([key]);
    expect(codeOf(() => core.setAnnotationHidden(id, 0, 'nm:no-existe', true))).toBe('operation');
    core.close(id);
  });

  test('anotado.pdf: identity by /NM, and by object number where it has none, the same opening the same bytes twice', () => {
    const bytes = readFixture('anotado.pdf');
    const first = core.open(bytes);
    const second = core.open(bytes);
    const view = (id: number, page: number) =>
      core.annotations(id, page).map((a) => ({ key: a.key, subtype: a.subtype, editable: a.editable }));
    const page1 = view(first.id, 0);
    expect(page1).toEqual([
      { key: `nm:${ANNOTATED.names.highlight}`, subtype: 'Highlight', editable: true },
      { key: `nm:${ANNOTATED.names.underline}`, subtype: 'Underline', editable: true },
      { key: expect.stringMatching(/^obj:\d+$/), subtype: 'StrikeOut', editable: true },
      { key: expect.any(String), subtype: 'FreeText', editable: false },
      { key: expect.any(String), subtype: 'Link', editable: false },
    ]);
    expect(view(first.id, 1)).toEqual([{ key: 'nm:otro-lector-nota', subtype: 'Text', editable: true }]);
    expect(view(second.id, 0)).toEqual(page1);
    const [highlight, , strikeOut] = core.annotations(first.id, 0);
    expect(highlight.color).toEqual({ r: 255, g: 255, b: 0 });
    expect(highlight.areas).toHaveLength(1);
    expect(core.annotations(first.id, 1)[0].contents).toBe(ANNOTATED.note);
    // La del número de objeto se edita y se oculta igual.
    core.updateAnnotation(first.id, 0, strikeOut.key!, { color: rgb(MARK.green) });
    expect(core.annotations(first.id, 0)[2].color).toEqual(rgb(MARK.green));
    core.setAnnotationHidden(first.id, 0, strikeOut.key!, true);
    expect(core.annotations(first.id, 0).map((a) => a.subtype)).toEqual([
      'Highlight',
      'Underline',
      'FreeText',
      'Link',
    ]);
    core.close(first.id);
    core.close(second.id);
  });

  test('bad marks are operation errors and leave nothing on the page', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const color = rgb(MARK.yellow);
    expect(codeOf(() => core.createAnnotation(id, 0, { subtype: 'Highlight', name: newName(), color }))).toBe(
      'operation',
    );
    expect(
      codeOf(() =>
        core.createAnnotation(id, 0, {
          subtype: 'Highlight',
          name: '',
          color,
          chars: { start: 0, count: 5 },
        }),
      ),
    ).toBe('operation');
    expect(
      codeOf(() =>
        core.createAnnotation(id, 0, {
          subtype: 'Highlight',
          name: newName(),
          color,
          chars: { start: 99999, count: 5 },
        }),
      ),
    ).toBe('operation');
    expect(core.annotations(id, 0)).toEqual([]);
    core.close(id);
  });

  // --- Notas (T-11) ---

  const NOTE = 'Nota del resaltado: ñ, € y 😀';
  const PAGE = { width: 595.28, height: 841.89 };
  /** Lo que añade un guardado incremental a los bytes originales. */
  const appended = (saved: Uint8Array, original: Uint8Array) => latin1(saved.subarray(original.length));
  /** Las que se ven: pdf.js da también las ocultas, con la marca Hidden (2). */
  const visible = async (bytes: Uint8Array, pageNumber: number) =>
    (await readWithPdfjs(bytes, pageNumber)).filter((a) => (a.annotationFlags & 2) === 0);
  /** Una clave /T (autor) con su cadena. */
  const AUTHOR = /\/T\s*[(<]/;
  /** El último objeto de ese tipo de anotación en los bytes: su /AP normal y su /M. */
  function lastAnnotObject(bytes: Uint8Array, subtype: string) {
    const objects = [...latin1(bytes).matchAll(/\d+ 0 obj\s*(<<[\s\S]*?)endobj/g)].map((m) => m[1]);
    const dict = objects.filter((o) => new RegExp(`/Subtype\\s*/${subtype}\\b`).test(o)).at(-1) ?? '';
    return { ap: /\/AP\s*<<\s*\/N\s+(\d+ \d+) R/.exec(dict)?.[1], date: /\/M\s*\(([^)]*)\)/.exec(dict)?.[1] };
  }
  function knownChars(id: number) {
    const known = core.textRuns(id, 0).find((r) => r.text === KNOWN_LINE)!;
    return { start: known.start, count: known.count };
  }

  test('a highlight with a note: /Contents and a closed Popup linked both ways, inside the page; no /T in either', async () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    const { key } = core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: newName(),
      color: rgb(MARK.yellow),
      chars: knownChars(id),
      contents: NOTE,
    });
    // El Popup es parte de su anotación: la vista no lo da aparte.
    expect(core.annotations(id, 0).map((a) => [a.key, a.subtype, a.contents])).toEqual([
      [key, 'Highlight', NOTE],
    ]);
    const saved = core.snapshot(id);
    core.close(id);
    const [highlight, popup, ...rest] = await readWithPdfjs(saved, 1);
    expect(rest).toEqual([]);
    expect([highlight.subtype, popup.subtype]).toEqual(['Highlight', 'Popup']);
    expect(highlight.contentsObj.str).toBe(NOTE);
    expect(highlight.popupRef).toBe(popup.id); // /Popup
    expect(popup.parentRect).toEqual(highlight.rect); // /Parent
    expect(popup.open).toBe(false);
    const [left, bottom, right, top] = popup.rect;
    const edge = 0.01; // la caja de la página, en float
    expect(left >= -edge && bottom >= -edge && right <= PAGE.width + edge && top <= PAGE.height + edge).toBe(
      true,
    );
    expect(left).toBeGreaterThan(highlight.rect[0]); // a su derecha, lo que deje la página
    for (const a of [highlight, popup]) expect(a.titleObj.str, a.subtype).toBe('');
    expect(appended(saved, original)).not.toMatch(AUTHOR);
  });

  test('deleting the note leaves the highlight without /Contents or Popup; hiding the highlight hides its Popup too', async () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const { key } = core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: newName(),
      color: rgb(MARK.green),
      chars: knownChars(id),
      contents: NOTE,
    });
    core.updateAnnotation(id, 0, key, { contents: '' });
    expect(core.annotations(id, 0).map((a) => a.contents)).toEqual(['']);
    const [annot, ...others] = await visible(core.snapshot(id), 1);
    expect(others).toEqual([]);
    expect(annot.subtype).toBe('Highlight');
    expect(annot.contentsObj.str).toBe('');
    expect(annot.popupRef ?? null).toBeNull();
    expect([...annot.color]).toEqual(bytesOf(MARK.green));
    // Con nota otra vez, borrar el resaltado (ocultarlo) oculta también su Popup, y mostrarlo lo trae.
    core.updateAnnotation(id, 0, key, { contents: 'Otra' });
    expect((await visible(core.snapshot(id), 1)).map((a) => a.subtype)).toEqual(['Highlight', 'Popup']);
    core.setAnnotationHidden(id, 0, key, true);
    expect(await visible(core.snapshot(id), 1)).toEqual([]);
    core.setAnnotationHidden(id, 0, key, false);
    expect((await visible(core.snapshot(id), 1)).map((a) => a.subtype)).toEqual(['Highlight', 'Popup']);
    core.close(id);
  });

  test('a loose note: Text at the point (±2 pt), /Name /Comment, yellow /C, a bubble /AP that paints, its Popup; no /T', async () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    const [x, y] = [450, 300]; // esquina superior izquierda, donde no hay texto
    // Dentro del cuerpo del bocadillo, lejos de su borde y de sus rayas.
    const inside: [number, number] = [x + 3, y - 12];
    expect(pixelAt(id, ...inside)).toEqual([255, 255, 255]);
    const at = { x: x / PAGE.width, y: 1 - y / PAGE.height };
    const { key, quads } = core.createAnnotation(id, 0, {
      subtype: 'Text',
      name: newName(),
      at,
      contents: NOTE,
    });
    expect(quads).toHaveLength(1);
    const [note] = core.annotations(id, 0);
    expect(note).toMatchObject({
      key,
      subtype: 'Text',
      editable: true,
      contents: NOTE,
      color: rgb(MARK.yellow),
    });
    expect(Math.abs(note.areas[0].left - at.x) * PAGE.width).toBeLessThanOrEqual(2);
    expect(Math.abs(note.areas[0].top - at.y) * PAGE.height).toBeLessThanOrEqual(2);
    expect(pixelAt(id, ...inside)).toEqual(bytesOf(MARK.yellow));
    // Lo que dio la operación vale para crearla otra vez igual (rehacer, D-02).
    const again = core.createAnnotation(id, 0, { subtype: 'Text', name: newName(), rect: quads[0] });
    expect(again.quads).toEqual(quads);
    core.setAnnotationHidden(id, 0, again.key, true);
    const saved = core.snapshot(id);
    core.close(id);

    const [text, popup, ...rest] = await visible(saved, 1);
    expect(rest).toEqual([]);
    expect([text.subtype, popup.subtype]).toEqual(['Text', 'Popup']);
    const [left, bottom, right, top] = text.rect;
    expect(Math.abs(left - x)).toBeLessThanOrEqual(2);
    expect(Math.abs(top - y)).toBeLessThanOrEqual(2);
    expect(right - left).toBeCloseTo(20, 3);
    expect(top - bottom).toBeCloseTo(20, 3);
    expect([...text.color]).toEqual(bytesOf(MARK.yellow));
    expect(text.hasAppearance).toBe(true);
    expect(text.contentsObj.str).toBe(NOTE);
    expect(text.popupRef).toBe(popup.id);
    expect(popup.parentRect).toEqual(text.rect);
    expect(popup.open).toBe(false);
    for (const a of [text, popup]) expect(a.titleObj.str, a.subtype).toBe('');
    const added = appended(saved, original);
    expect(added).toMatch(/\/Name\s*\/Comment/);
    expect(added).not.toMatch(AUTHOR);
  });

  test('editing the text changes /Contents and /M and generates the highlight /AP again; the loose note keeps its bubble', async () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const mark = core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: newName(),
      color: rgb(MARK.pink),
      chars: knownChars(id),
      contents: 'Primera',
    });
    const [x, y] = [450, 300];
    const note = core.createAnnotation(id, 0, {
      subtype: 'Text',
      name: newName(),
      at: { x: x / PAGE.width, y: 1 - y / PAGE.height },
      contents: 'Suelta',
    });
    const before = core.snapshot(id);
    core.updateAnnotation(id, 0, mark.key, { contents: 'Segunda' });
    core.updateAnnotation(id, 0, note.key, { contents: 'Suelta, editada' });
    expect(core.annotations(id, 0).map((a) => a.contents)).toEqual(['Segunda', 'Suelta, editada']);
    expect(pixelAt(id, x + 3, y - 12)).toEqual(bytesOf(MARK.yellow));
    expect(pixelAt(id, mark.quads[0].left + 2, mark.quads[0].bottom + 1)).toEqual(bytesOf(MARK.pink));
    const after = core.snapshot(id);
    core.close(id);
    const [first, second] = [lastAnnotObject(before, 'Highlight'), lastAnnotObject(after, 'Highlight')];
    expect(first.ap).toBeDefined();
    expect(second.ap).toBeDefined();
    expect(second.ap).not.toBe(first.ap);
    expect(second.date).toMatch(/^D:\d{14}/);
    const annots = await readWithPdfjs(after, 1);
    expect(annots.map((a) => [a.subtype, a.contentsObj.str])).toEqual([
      // pdf.js pone los Popup al final.
      ['Highlight', 'Segunda'],
      ['Text', 'Suelta, editada'],
      ['Popup', 'Segunda'],
      ['Popup', 'Suelta, editada'],
    ]);
  });

  test('anotado.pdf: the other reader’s note is edited keeping its icon and Popup; its highlight gets a note; a note has no color to edit', async () => {
    const original = readFixture('anotado.pdf');
    const { id } = core.open(original);
    const [highlight] = core.annotations(id, 0);
    const [note] = core.annotations(id, 1);
    const icon = core.render(id, 1, 1).pixels.slice();
    core.updateAnnotation(id, 1, note.key!, { contents: 'Respuesta' });
    expect(core.render(id, 1, 1).pixels).toEqual(icon);
    core.updateAnnotation(id, 0, highlight.key!, { contents: 'Nota nueva' });
    expect(codeOf(() => core.updateAnnotation(id, 1, note.key!, { color: rgb(MARK.red) }))).toBe('operation');
    const saved = core.snapshot(id);
    core.close(id);

    const [text, textPopup, ...rest] = await readWithPdfjs(saved, 2);
    expect(rest).toEqual([]);
    expect(text.contentsObj.str).toBe('Respuesta');
    expect(text.popupRef).toBe(textPopup.id);
    expect(textPopup.parentRect).toEqual(text.rect);
    const page1 = await readWithPdfjs(saved, 1);
    const marked = page1.find((a) => a.subtype === 'Highlight')!;
    const popup = page1.find((a) => a.subtype === 'Popup')!;
    expect(marked.contentsObj.str).toBe('Nota nueva');
    expect(marked.popupRef).toBe(popup.id);
    expect(popup.parentRect).toEqual(marked.rect);
    // El Popup nuevo no lleva autor. Las del otro lector, que se reescriben, siguen con el suyo.
    const objects = [...appended(saved, original).matchAll(/\d+ 0 obj\s*(<<[\s\S]*?)endobj/g)].map(
      (m) => m[1],
    );
    const popups = objects.filter((o) => /\/Subtype\s*\/Popup\b/.test(o));
    // El nuevo y el de la nota del otro lector (que PDFium reescribe al leer su enlace).
    expect(popups.length).toBeGreaterThanOrEqual(1);
    for (const p of popups) expect(p).not.toMatch(AUTHOR);
    expect(marked.titleObj.str).toBe(text.titleObj.str);
    expect(text.titleObj.str).not.toBe('');
  });

  test('bad notes are operation errors and leave nothing on the page', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const bad: unknown[] = [
      { subtype: 'Text', name: newName() },
      { subtype: 'Text', name: newName(), at: { x: 1.5, y: 0.5 } },
      { subtype: 'Text', name: newName(), at: { x: Number.NaN, y: 0.5 } },
      { subtype: 'Text', name: '', at: { x: 0.5, y: 0.5 } },
      { subtype: 'Text', name: newName(), at: { x: 0.5, y: 0.5 }, contents: 42 },
      { subtype: 'Highlight', name: newName(), color: rgb(MARK.yellow), chars: knownChars(id), contents: 42 },
    ];
    for (const annotation of bad)
      expect(
        codeOf(() => core.createAnnotation(id, 0, annotation as never)),
        JSON.stringify(annotation),
      ).toBe('operation');
    expect(core.annotations(id, 0)).toEqual([]);
    expect(latin1(core.snapshot(id))).not.toMatch(/\/Subtype\s*\/(Popup|Text)\b/);
    const { key } = core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: newName(),
      color: rgb(MARK.yellow),
      chars: knownChars(id),
    });
    expect(codeOf(() => core.updateAnnotation(id, 0, key, { contents: 42 as never }))).toBe('operation');
    expect(codeOf(() => core.updateAnnotation(id, 0, key, {}))).toBe('operation');
    core.close(id);
  });
});

// --- Spec 002: lista de la vista Anotaciones (T-05) ---

describe('annotation list (spec 002, T-05)', () => {
  test('anotado.pdf: the four entries in page and position order, with their marked text and note', () => {
    const { id, pageCount } = core.open(readFixture('anotado.pdf'));
    const list = core.annotationList(id, 0, pageCount);
    expect(list.map((e) => [e.page, e.subtype, e.key])).toEqual([
      [0, 'Highlight', `nm:${ANNOTATED.names.highlight}`],
      [0, 'Underline', `nm:${ANNOTATED.names.underline}`],
      [0, 'StrikeOut', expect.stringMatching(/^obj:\d+$/)],
      [1, 'Text', 'nm:otro-lector-nota'],
    ]);
    expect(list.slice(0, 3).map((e) => e.text)).toEqual(ANNOTATED.lines[0].slice(1, 4).map(([, t]) => t));
    expect(list[3].text).toBe('');
    expect(list[3].contents).toBe(ANNOTATED.note);
    expect(list[0].color).toEqual({ r: 255, g: 255, b: 0 });
    expect(list[0].top).toBeLessThan(list[1].top);
    // Los mismos identificadores que da el documento de la vista.
    expect(list.filter((e) => e.page === 0).map((e) => e.key)).toEqual(
      core
        .annotations(id, 0)
        .filter((a) => a.editable)
        .map((a) => a.key),
    );
    // Por tramos: [from, to).
    expect(core.annotationList(id, 1, 2).map((e) => e.subtype)).toEqual(['Text']);
    expect(core.annotationList(id, 2, 9)).toEqual([]);
    core.close(id);
  });

  test('marked text and notes are cut to 200 characters', () => {
    const { id } = core.open(readFixture('texto.pdf'));
    const runs = core.textRuns(id, 0);
    const first = runs[0];
    const last = runs.at(-1)!;
    // Toda la página 1, de la primera letra a la última: más de 200 caracteres.
    core.createAnnotation(id, 0, {
      subtype: 'Highlight',
      name: 'pdefinitive-larga',
      color: { r: 255, g: 212, b: 0 },
      chars: { start: first.start, count: last.start + last.count - first.start },
    });
    const saved = core.snapshot(id);
    core.close(id);
    const reopened = core.open(saved);
    const [entry] = core.annotationList(reopened.id, 0, 1);
    expect(entry.text.length).toBe(200);
    expect(entry.text.startsWith(TEXT_LINES[0][0][1])).toBe(true);
    core.close(reopened.id);
  });

  test('the list reads the file as saved, in a document of its own closed after each chunk; the view never loads those pages', async () => {
    const path = createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm');
    const module = await init({ wasmBinary: readFileSync(path).buffer as ArrayBuffer });
    const fns = module as unknown as Record<string, (...args: unknown[]) => number>;
    const opened: number[] = [];
    const closed: number[] = [];
    const loadedIn: number[] = [];
    const spy = (name: string, record: (result: number, args: unknown[]) => void) => {
      const original = fns[name];
      fns[name] = (...args: unknown[]) => {
        const result = original(...args);
        record(result, args);
        return result;
      };
    };
    spy('FPDF_LoadMemDocument', (doc) => opened.push(doc));
    spy('FPDF_CloseDocument', (_, [doc]) => closed.push(doc as number));
    spy('FPDF_LoadPage', (_, [doc]) => loadedIn.push(doc as number));
    const own = new Core(module);
    const { id, pageCount } = own.open(readFixture('anotado.pdf'));
    const view = opened[0];
    // Un cambio en el documento de la vista no sale en la lista: la lista es del fichero guardado.
    own.setAnnotationHidden(id, 0, `nm:${ANNOTATED.names.highlight}`, true);
    loadedIn.length = 0;
    expect(own.annotationList(id, 0, pageCount)).toHaveLength(4);
    expect(loadedIn.length).toBe(pageCount);
    expect(loadedIn).not.toContain(view);
    const forList = opened.slice(1);
    expect(forList).toHaveLength(1);
    expect(closed).toEqual(forList);
    own.close(id);
  });

  test('an encrypted document is listed with its password', () => {
    const { id, pageCount } = core.open(readFixture('contrasena.pdf'), FIXTURE_PASSWORD);
    expect(core.annotationList(id, 0, pageCount)).toEqual([]);
    core.close(id);
  });
});

describe('saving from a separate document (spec 002, D-02, T-17)', () => {
  const YELLOW = { r: 255, g: 212, b: 0 };
  const BLUE = { r: 92, g: 172, b: 255 };
  const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
  /** Números de los objetos que escribe un anexo. */
  const annexObjects = (file: Uint8Array, saved: Uint8Array) =>
    new Set([...latin1(saved.subarray(file.length)).matchAll(/(\d+) 0 obj\b/g)].map((m) => Number(m[1])));
  const prefixIntact = (file: Uint8Array, saved: Uint8Array) =>
    saved.length > file.length && Buffer.from(saved.subarray(0, file.length)).equals(Buffer.from(file));

  async function pdfjsAnnotations(bytes: Uint8Array, pageNumber: number, password?: string) {
    const task = getDocument({ data: bytes.slice(), password, standardFontDataUrl: PDFJS_FONTS });
    try {
      return await (await (await task.promise).getPage(pageNumber)).getAnnotations();
    } finally {
      await task.destroy();
    }
  }

  /** Una marca sobre una línea de la página, creada en el documento de la vista como lo hace la
   *  interfaz: la operación da sus cuadriláteros, que son los que se guardan (D-02). */
  function markOnLine(id: number, page: number, line: string, subtype: Created['subtype'], name: string) {
    const run = core.textRuns(id, page).find((r) => r.text === line)!;
    const color = subtype === 'Text' ? YELLOW : BLUE;
    const annotation = {
      subtype,
      name,
      color,
      chars: { start: run.start, count: run.count },
    } as NewAnnotation;
    const { key, quads } = core.createAnnotation(id, page, annotation);
    return { key, quads, color };
  }

  test('an annotation created in the session: pdf.js reads it, without /T, and the view is untouched', async () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    const { quads } = markOnLine(id, 0, KNOWN_LINE, 'Underline', 'pdefinitive-subrayado');
    const changes: SaveChange[] = [
      {
        kind: 'create',
        page: 0,
        annotation: {
          subtype: 'Underline',
          name: 'pdefinitive-subrayado',
          color: BLUE,
          quads,
          contents: 'Una nota',
        },
      },
      {
        kind: 'create',
        page: 1,
        annotation: {
          subtype: 'Text',
          name: 'pdefinitive-suelta',
          rect: { left: 300, bottom: 600, right: 320, top: 620 },
          contents: 'Nota suelta',
        },
      },
    ];
    const saved = core.saveChanges(id, changes);
    expect(prefixIntact(original, saved)).toBe(true);
    // El documento de la vista no cambia: en la página 2 no hay nada.
    expect(core.annotations(id, 1)).toEqual([]);
    core.close(id);

    const first = await pdfjsAnnotations(saved, 1);
    expect(first.map((a) => a.subtype)).toEqual(['Underline', 'Popup']);
    expect(first[0].contentsObj.str).toBe('Una nota');
    expect(first[0].titleObj.str).toBe('');
    const second = await pdfjsAnnotations(saved, 2);
    expect(second.map((a) => a.subtype)).toEqual(['Text', 'Popup']);
    expect(second[0].contentsObj.str).toBe('Nota suelta');
    expect(latin1(saved)).not.toMatch(/\/T\s*[(<]/);
  });

  test.skipIf(!existsSync(THOUSAND_PAGES))(
    'CA10: the 1,000-page PDF painted and searched entirely; a highlight on its last page adds < 64 KB',
    () => {
      const original = new Uint8Array(readFileSync(THOUSAND_PAGES));
      const { id, pageCount } = core.open(original);
      for (let page = 0; page < pageCount; page++) core.render(id, page, 0.1);
      for (let from = 0; from < pageCount; from += 100) core.search(id, 'Quijote', from, from + 100);
      const last = pageCount - 1;
      const saved = core.saveChanges(id, [
        {
          kind: 'create',
          page: last,
          annotation: {
            subtype: 'Highlight',
            name: 'pdefinitive-mil',
            color: YELLOW,
            quads: [{ left: 72, bottom: 680, right: 300, top: 700 }],
          },
        },
      ]);
      core.close(id);
      expect(prefixIntact(original, saved)).toBe(true);
      expect(saved.length - original.length).toBeLessThan(64 * 1024);
      const reopened = core.open(saved);
      expect(core.annotations(reopened.id, last).map((a) => a.subtype)).toEqual(['Highlight']);
      core.close(reopened.id);
    },
  );

  test('CA11: firmado.pdf with a highlight and a note keeps its signature valid; pdf.js reads both', async () => {
    const original = readFixture('firmado.pdf');
    const { id } = core.open(original);
    const line = SIGNED.lines[1][1];
    const { quads } = markOnLine(id, 0, line, 'Highlight', 'pdefinitive-firma-1');
    const note = core.createAnnotation(id, 0, {
      subtype: 'Text',
      name: 'pdefinitive-firma-2',
      at: { x: 0.7, y: 0.2 },
    });
    const saved = core.saveChanges(id, [
      {
        kind: 'create',
        page: 0,
        annotation: { subtype: 'Highlight', name: 'pdefinitive-firma-1', color: YELLOW, quads },
      },
      {
        kind: 'create',
        page: 0,
        annotation: {
          subtype: 'Text',
          name: 'pdefinitive-firma-2',
          rect: note.quads[0],
          contents: 'Nota en el firmado',
        },
      },
    ]);
    core.close(id);
    expect(prefixIntact(original, saved)).toBe(true);
    const [signature, ...others] = verifySignatures(saved, {
      certificate: readFileSync(join(ROOT, 'fixtures', 'firma-prueba.crt.pem')),
    });
    expect(others).toEqual([]);
    expect(signature.problems).toEqual([]);
    expect(signature.valid).toBe(true);
    expect(signature.signedRevisionLength).toBe(original.length);
    expect(signature.appendedBytes).toBe(saved.length - original.length);
    const subtypes = (await pdfjsAnnotations(saved, 1)).map((a) => a.subtype).sort();
    expect(subtypes).toEqual(['Highlight', 'Popup', 'Text', 'Widget']);
  });

  test('CA14: an encrypted PDF is saved encrypted with the same password; otherwise `encryption` and no bytes', async () => {
    const original = readFixture('contrasena.pdf');
    const { id } = core.open(original, FIXTURE_PASSWORD);
    const changes: SaveChange[] = [
      {
        kind: 'create',
        page: 0,
        annotation: {
          subtype: 'Highlight',
          name: 'pdefinitive-cifrado',
          color: YELLOW,
          quads: [{ left: 72, bottom: 700, right: 300, top: 720 }],
        },
      },
    ];
    const saved = core.saveChanges(id, changes);
    expect(prefixIntact(original, saved)).toBe(true);
    expect(codeOf(() => core.open(saved))).toBe('password');
    const reopened = core.open(saved, FIXTURE_PASSWORD);
    expect(core.annotations(reopened.id, 0).map((a) => a.subtype)).toEqual(['Highlight']);
    core.close(reopened.id);
    expect((await pdfjsAnnotations(saved, 1, FIXTURE_PASSWORD)).map((a) => a.subtype)).toEqual(['Highlight']);
    // Nada descifrado en los bytes: el /NM nuevo va cifrado.
    expect(latin1(saved)).not.toContain('pdefinitive-cifrado');

    // Con el cifrado quitado a propósito (gancho de pruebas): `encryption`, y el documento sigue.
    expect(codeOf(() => core.saveChanges(id, changes, { breakEncryption: true }))).toBe('encryption');
    expect(core.pageSizes(id)).toHaveLength(2);
    core.close(id);
  });

  test('anotado.pdf: a color change and a deletion are saved; the other annotations are not rewritten', async () => {
    const original = readFixture('anotado.pdf');
    const before = await pdfjsAnnotations(original, 1);
    const objectOf = (subtype: string) =>
      Number(before.find((a) => a.subtype === subtype)!.id.replace('R', ''));
    const { id } = core.open(original);
    const list = core.annotations(id, 0);
    const highlight = list.find((a) => a.subtype === 'Highlight')!.key!;
    const underline = list.find((a) => a.subtype === 'Underline')!.key!;
    // Como la interfaz: en la vista, cambiar el color y ocultar.
    core.updateAnnotation(id, 0, highlight, { color: BLUE });
    core.setAnnotationHidden(id, 0, underline, true);
    const saved = core.saveChanges(id, [
      { kind: 'edit', page: 0, key: highlight, edit: { color: BLUE } },
      { kind: 'delete', page: 0, key: underline },
    ]);
    core.close(id);
    expect(prefixIntact(original, saved)).toBe(true);

    const after = await pdfjsAnnotations(saved, 1);
    expect(after.map((a) => a.subtype)).toEqual(['Highlight', 'StrikeOut', 'FreeText', 'Link']);
    expect(Array.from(after[0].color)).toEqual([BLUE.r, BLUE.g, BLUE.b]);
    const written = annexObjects(original, saved);
    expect(written.has(objectOf('Highlight'))).toBe(true);
    for (const untouched of ['StrikeOut', 'FreeText', 'Link'])
      expect(written.has(objectOf(untouched)), untouched).toBe(false);
    const secondPage = await pdfjsAnnotations(original, 2);
    for (const a of secondPage) expect(written.has(Number(a.id.replace('R', ''))), a.subtype).toBe(false);
  });

  test('anotado.pdf: deleting the note of another reader removes its Popup too', async () => {
    const original = readFixture('anotado.pdf');
    const { id } = core.open(original);
    const note = core.annotations(id, 1).find((a) => a.subtype === 'Text')!.key!;
    core.setAnnotationHidden(id, 1, note, true);
    const saved = core.saveChanges(id, [{ kind: 'delete', page: 1, key: note }]);
    core.close(id);
    expect((await pdfjsAnnotations(saved, 2)).map((a) => a.subtype)).toEqual([]);
  });

  test('CA8: what is created and deleted without saving in between never reaches the file, not even hidden', async () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    const lines = TEXT_LINES[0].map(([, text]) => text);
    const gone = 'Nota que no se guarda, ñandú';
    const goneLoose = 'Otra nota borrada: pingüino';
    const created = (
      page: number,
      mark: ReturnType<typeof markOnLine>,
      extra: Partial<Created>,
    ): Created => ({
      page,
      key: mark.key,
      subtype: 'Highlight',
      name: mark.key.slice(3),
      color: mark.color,
      quads: mark.quads,
      text: '',
      contents: '',
      top: 0,
      left: 0,
      ...extra,
    });
    // Como la interfaz: crear en la vista y borrar (ocultar), sin guardar entre medias.
    const first = markOnLine(id, 0, lines[1], 'Highlight', 'pdefinitive-borrada-1');
    core.updateAnnotation(id, 0, first.key, { contents: gone });
    core.setAnnotationHidden(id, 0, first.key, true);
    const loose = core.createAnnotation(id, 0, {
      subtype: 'Text',
      name: 'pdefinitive-borrada-2',
      at: { x: 0.8, y: 0.1 },
      contents: goneLoose,
    });
    core.setAnnotationHidden(id, 0, loose.key, true);
    const kept = markOnLine(id, 0, lines[2], 'Underline', 'pdefinitive-se-queda');
    const steps: Step[] = [
      [{ kind: 'create', mark: created(0, first, { contents: gone }) }],
      [{ kind: 'delete', page: 0, key: first.key }],
      [
        {
          kind: 'create',
          mark: created(0, { ...loose, color: YELLOW }, { subtype: 'Text', contents: goneLoose }),
        },
      ],
      [{ kind: 'delete', page: 0, key: loose.key }],
      [{ kind: 'create', mark: created(0, kept, { subtype: 'Underline' }) }],
    ];
    const changes = saveChangesOf(netChanges(steps));
    expect(changes.map((c) => c.kind)).toEqual(['create']);
    const saved = core.saveChanges(id, changes);
    core.close(id);

    expect((await pdfjsAnnotations(saved, 1)).map((a) => a.subtype)).toEqual(['Underline']);
    const text = latin1(saved);
    for (const name of ['pdefinitive-borrada-1', 'pdefinitive-borrada-2']) expect(text).not.toContain(name);
    for (const contents of [gone, goneLoose]) {
      const utf16be = Buffer.from(contents, 'utf16le').swap16();
      const forms = [
        Buffer.from(contents, 'latin1').toString('latin1'),
        Buffer.from(contents, 'utf8').toString('latin1'),
        utf16be.toString('latin1'),
        Buffer.from(contents, 'latin1').toString('hex'),
        utf16be.toString('hex'),
      ];
      for (const form of forms) {
        expect(text.includes(form), `${contents}: ${form}`).toBe(false);
        expect(text.toLowerCase().includes(form.toLowerCase()), `${contents}: ${form}`).toBe(false);
      }
    }
  });

  test('markSaved: the view moves to the saved bytes, and the next save appends another annex', () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    const mark = markOnLine(id, 0, KNOWN_LINE, 'Highlight', 'pdefinitive-primera');
    const first = core.saveChanges(id, [
      {
        kind: 'create',
        page: 0,
        annotation: { subtype: 'Highlight', name: 'pdefinitive-primera', color: YELLOW, quads: mark.quads },
      },
    ]);
    // Bytes que no abren: error, y la vista sigue con lo que tenía.
    expect(codeOf(() => core.markSaved(id, new TextEncoder().encode('no es un PDF')))).toBe('format');
    expect(core.annotations(id, 0).map((a) => a.key)).toEqual([mark.key]);
    core.markSaved(id, first);
    expect(core.annotations(id, 0).map((a) => a.key)).toEqual([mark.key]);
    expect(core.annotationList(id, 0, 1).map((e) => e.key)).toEqual([mark.key]);

    const second = core.saveChanges(id, [{ kind: 'edit', page: 0, key: mark.key, edit: { color: BLUE } }]);
    expect(prefixIntact(first, second)).toBe(true);
    expect(prefixIntact(original, second)).toBe(true);
    core.markSaved(id, second);
    expect(core.annotations(id, 0)[0].color).toEqual(BLUE);
    core.close(id);
  });

  test('without changes, saveChanges gives the file as saved; on a closed document, an error', () => {
    const original = readFixture('texto.pdf');
    const { id } = core.open(original);
    expect(Buffer.from(core.saveChanges(id, [])).equals(Buffer.from(original))).toBe(true);
    expect(codeOf(() => core.saveChanges(id, [{ kind: 'delete', page: 0, key: 'nm:no-existe' }]))).toBe(
      'operation',
    );
    core.close(id);
    expect(codeOf(() => core.saveChanges(id, [{ kind: 'delete', page: 0, key: 'nm:x' }]))).toBe('document');
  });

  test('a signed file stays verifiable after two saves (two appended revisions)', () => {
    // Verificador y anexo escrito a mano, como lo añadiría otro lector: la firma sigue válida.
    const signed = appendRevision(readFixture('firmado.pdf'), 'Otra revisión');
    expect(verifySignatures(signed)[0].valid).toBe(true);
    const { id } = core.open(new Uint8Array(signed));
    const saved = core.saveChanges(id, [
      {
        kind: 'create',
        page: 0,
        annotation: {
          subtype: 'Text',
          name: 'pdefinitive-tercera',
          rect: { left: 400, bottom: 700, right: 420, top: 720 },
        },
      },
    ]);
    core.close(id);
    expect(verifySignatures(saved)[0].valid).toBe(true);
  });
});
