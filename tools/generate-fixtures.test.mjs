import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { annotatedCopy, noteOf } from './annotated-copy.mjs';
import {
  ANNOTATED,
  ENCRYPTED,
  FIXED_IDS,
  PROTECTED_LINE,
  INDEX_XYZ_TOP,
  KNOWN_LINE,
  TEXT_COUNTS,
  TEXT_LINES,
  buildFixtures,
  linkRect,
} from './generate-fixtures.mjs';

const LINKS_RECTS = Array.from({ length: 8 }, (_, k) => linkRect(k));

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const PDFJS_FONTS = join(import.meta.dirname, '..', 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';
const latin1 = (bytes) => Buffer.from(bytes).toString('latin1');

describe('fixture generator', () => {
  test('is deterministic, and fixtures/ holds exactly what it generates', async () => {
    const first = await buildFixtures();
    const second = await buildFixtures();
    for (const [name, bytes] of Object.entries(first)) {
      expect(Buffer.from(second[name]).equals(Buffer.from(bytes)), `${name}: dos ejecuciones`).toBe(true);
      const committed = readFileSync(join(FIXTURES, name));
      expect(committed.equals(Buffer.from(bytes)), `${name}: fixtures/ al día`).toBe(true);
    }
  });

  test('fixtures/ holds no private key (T-16): only the test certificate and the signed PDF', () => {
    for (const name of readdirSync(FIXTURES)) {
      const text = readFileSync(join(FIXTURES, name)).toString('latin1');
      expect(text, name).not.toContain('PRIVATE KEY');
    }
    const pem = readFileSync(join(FIXTURES, 'firma-prueba.crt.pem'), 'latin1');
    expect(pem.match(/-----BEGIN [A-Z ]+-----/g)).toEqual(['-----BEGIN CERTIFICATE-----']);
  });

  test('varias-paginas.pdf has no /ID (fallback identity path)', async () => {
    const { 'varias-paginas.pdf': bytes } = await buildFixtures();
    expect(latin1(bytes)).not.toMatch(/\/ID\s*\[/);
  });

  // CA14: cada esquema, leído por otro lector (pdf.js) con la contraseña de usuario y con la de
  // propietario; sin ninguna, solo los que no tienen contraseña de usuario.
  test.each(ENCRYPTED.map((e) => [e.name, e]))(
    '%s: its scheme, and pdf.js reads it with the user and the owner password',
    async (name, { V, R, method, user }) => {
      const { [name]: bytes } = await buildFixtures();
      const text = latin1(bytes);
      expect(text).toMatch(new RegExp(`/V ${V}\\s+/R ${R}\\s`));
      if (method !== 'RC4') expect(text).toContain(`/CFM /${method}`);
      else expect(text).not.toContain('/CFM');
      expect(text).not.toContain('protegido'); // el texto de la página, cifrado
      const read = async (password) => {
        const task = getDocument({ data: new Uint8Array(bytes), password, standardFontDataUrl: PDFJS_FONTS });
        try {
          const page = await (await task.promise).getPage(1);
          return (await page.getTextContent()).items.map((i) => i.str).join(' ');
        } finally {
          await task.destroy();
        }
      };
      for (const password of [user || undefined, 'pdefinitive-propietario'])
        expect(await read(password)).toContain(PROTECTED_LINE);
      if (user) await expect(read(undefined)).rejects.toMatchObject({ name: 'PasswordException' });
    },
  );

  test('contrasena.pdf is encrypted (AESV2, R4) and carries its fixed /ID', async () => {
    const { 'contrasena.pdf': bytes } = await buildFixtures();
    const text = latin1(bytes);
    expect(text).toMatch(/\/Encrypt\s+\d+ 0 R/);
    expect(text).toContain('/AESV2');
    expect(text).toMatch(/\/R 4/);
    const id = FIXED_IDS['contrasena.pdf'].toUpperCase();
    expect(text.toUpperCase()).toContain(`/ID [ <${id}> <${id}> ]`);
    // Que PDFium y pdf.js lo abren solo con la contraseña lo comprueba src/engine/core.test.ts.
  });

  // Lector independiente (pdf.js): la estructura está en el fichero, no solo en lo que lee PDFium
  // (eso lo comprueba src/engine/core.test.ts).
  test('indice.pdf: nested outline, a bookmark without destination, an internal link and its fixed /ID', async () => {
    const { 'indice.pdf': bytes } = await buildFixtures();
    expect(latin1(bytes).toUpperCase()).toContain(`<${FIXED_IDS['indice.pdf'].toUpperCase()}>`);
    const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(12);
    const outline = await pdf.getOutline();
    const titles = (items) => items.map((i) => [i.title, titles(i.items)]);
    expect(titles(outline)).toEqual([
      [
        'Capítulo 1',
        [
          ['1.1', [['1.1.1', []]]],
          ['1.2', []],
        ],
      ],
      ['Capítulo 2', [['2.1', []]]],
      ['Marcador sin destino', []],
      ['Capítulo 3', []],
    ]);
    expect(outline[2].dest).toBeNull();
    expect(outline[1].items[0].dest).toEqual([expect.anything(), { name: 'XYZ' }, 0, INDEX_XYZ_TOP, null]);
    // Un enlace interno en la página 1, a la 12 (recorrido de CA16).
    const links = (await (await pdf.getPage(1)).getAnnotations()).filter((a) => a.subtype === 'Link');
    expect(links).toHaveLength(1);
    expect(await pdf.getPageIndex(links[0].dest[0])).toBe(11);
    await task.destroy();
  });

  test('texto.pdf: three pages with the known text, line by line; sin-texto.pdf has none', async () => {
    const fixtures = await buildFixtures();
    expect(latin1(fixtures['texto.pdf']).toUpperCase()).toContain(
      `<${FIXED_IDS['texto.pdf'].toUpperCase()}>`,
    );
    const read = async (bytes) => {
      const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: PDFJS_FONTS });
      const pdf = await task.promise;
      const pages = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const { items } = await (await pdf.getPage(n)).getTextContent();
        pages.push(items.map((i) => i.str).filter((s) => s.trim() !== ''));
      }
      await task.destroy();
      return pages;
    };
    expect(await read(fixtures['texto.pdf'])).toEqual(
      TEXT_LINES.map((lines) => lines.map(([, text]) => text)),
    );
    expect(TEXT_LINES[0]).toContainEqual([expect.any(Number), KNOWN_LINE]);
    expect(await read(fixtures['sin-texto.pdf'])).toEqual([[]]);
  });

  test('texto.pdf: the expected counts hold in its text (no tildes, case-insensitive, ñ its own letter)', () => {
    // La misma regla que el motor (tasks.md, «Búsqueda sin acentos»), aquí solo para comprobar el
    // propio fixture: la ñ se protege, se quitan las marcas y se pasa a minúsculas.
    const fold = (s) =>
      s
        .replace(/[ñÑ]/g, '\u0000')
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        // eslint-disable-next-line no-control-regex -- el NUL guarda la ñ mientras se normaliza
        .replace(/\u0000/g, 'ñ');
    const pages = TEXT_LINES.map((lines) => {
      const text = lines.map(([, t]) => t).join('\n');
      return fold(text.replace(/-\n/g, '')).replace(/\s+/g, ' ');
    });
    const count = (q) => pages.reduce((n, p) => n + p.split(fold(q)).length - 1, 0);
    expect(count('busqueda')).toBe(TEXT_COUNTS.busqueda);
    expect(count('año')).toBe(TEXT_COUNTS.año);
    expect(count('ano')).toBe(TEXT_COUNTS.ano);
    expect(count('pinguino')).toBe(TEXT_COUNTS.pinguino);
  });

  test('enlaces.pdf: page 1 holds the eight links, of every kind', async () => {
    const { 'enlaces.pdf': bytes } = await buildFixtures();
    const text = latin1(bytes);
    expect(text).toContain('/S /Launch');
    expect(text).toContain('/S /JavaScript');
    const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(4);
    const links = (await (await pdf.getPage(1)).getAnnotations()).filter((a) => a.subtype === 'Link');
    expect(links).toHaveLength(8);
    expect(links.slice(2, 6).map((l) => l.unsafeUrl)).toEqual([
      'https://example.org/ruta?x=1',
      'mailto:alguien@example.org',
      'file:///C:/Windows/win.ini',
      'pdefinitive-prueba:abc',
    ]);
    expect(links[0].dest).toEqual([expect.anything(), { name: 'Fit' }]);
    expect(links[1].dest).toBe('capitulo-4');
    expect(links.map((l) => l.rect.map(Math.round))).toEqual(LINKS_RECTS);
    await task.destroy();
  });

  // Lo que ve otro lector (pdf.js): tipo, color, autor, /AP y nota. Lo que ve PDFium (cuáles son
  // editables y su identidad) lo comprueba src/engine/core.test.ts.
  test('anotado.pdf: the other reader’s markup, note, free text and link, each with its /AP', async () => {
    const { 'anotado.pdf': bytes } = await buildFixtures();
    expect(latin1(bytes).toUpperCase()).toContain(`<${FIXED_IDS['anotado.pdf'].toUpperCase()}>`);
    const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(2);
    const first = await (await pdf.getPage(1)).getAnnotations();
    const second = await (await pdf.getPage(2)).getAnnotations();
    expect(first.map((a) => a.subtype)).toEqual(['Highlight', 'Underline', 'StrikeOut', 'FreeText', 'Link']);
    expect(second.map((a) => a.subtype)).toEqual(['Text', 'Popup']);
    const bytesOf = (rgb) => rgb.map((c) => Math.round(c * 255));
    const [highlight, underline, strikeOut, freeText] = first;
    const [note] = second;
    for (const [annot, color] of [
      [highlight, ANNOTATED.colors.highlight],
      [underline, ANNOTATED.colors.underline],
      [strikeOut, ANNOTATED.colors.strikeOut],
      [note, ANNOTATED.colors.note],
    ]) {
      expect(annot.hasAppearance, annot.subtype).toBe(true);
      expect(annot.titleObj.str).toBe(ANNOTATED.author);
      expect(annot.modificationDate).toBe('D:20260101000000Z');
      expect([...annot.color]).toEqual(bytesOf(color));
    }
    expect(freeText.hasAppearance).toBe(true);
    expect(highlight.id).not.toBe(strikeOut.id);
    // Las que llevan /NM (el tachado no: identidad por número de objeto).
    const text = latin1(bytes);
    expect(text).toContain(`/NM (${ANNOTATED.names.highlight})`);
    expect(text).toContain(`/NM (${ANNOTATED.names.underline})`);
    expect(text.match(/\/NM \(/g)).toHaveLength(3); // resaltado, subrayado y nota
    // Cada marca, sobre su línea: el cuadrilátero va de x = 72 y su centro cae cerca de la base + 4.
    ANNOTATED.lines[0].slice(1, 4).forEach(([y], k) => {
      const quad = first[k].quadPoints;
      expect(quad[0]).toBeCloseTo(72, 3);
      expect((quad[1] + quad[5]) / 2).toBeCloseTo(y + 4, 3);
    });
    expect(note.contentsObj.str).toBe(ANNOTATED.note);
    expect(second[1].parentRect.map(Math.round)).toEqual([...ANNOTATED.noteRect]);
    // El resaltado multiplica en su /AP.
    expect(text).toMatch(/\/BM \/Multiply/);
    await task.destroy();
  });

  test('annotated-copy.mjs: a highlight with its note and Popup on every page of varias-paginas.pdf', async () => {
    const { 'varias-paginas.pdf': original } = await buildFixtures();
    const copy = await annotatedCopy(original);
    expect(Buffer.from(original).equals(Buffer.from(copy))).toBe(false);
    const task = getDocument({ data: new Uint8Array(copy), standardFontDataUrl: PDFJS_FONTS });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(12);
    for (let n = 1; n <= 12; n++) {
      const annots = await (await pdf.getPage(n)).getAnnotations();
      expect(annots.map((a) => a.subtype)).toEqual(['Highlight', 'Popup']);
      expect(annots[0].contentsObj.str).toBe(noteOf(n - 1));
      expect(annots[0].hasAppearance).toBe(true);
      expect([...annots[0].color]).toEqual([255, 212, 0]);
    }
    await task.destroy();
  });
});
