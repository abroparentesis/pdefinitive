// El anexo de lo guardado (spec 002, D-02): solo lo que cambió, en su propia línea y con su tabla. Con el
// motor de verdad, y leído por pdf.js, por el verificador (tools/verify-signature.mjs) y por qpdf.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init } from '@embedpdf/pdfium';
import { PDFDocument, PDFName } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { ANNOTATED, ENCRYPTED, FIXTURE_PASSWORD } from '../../tools/generate-fixtures.mjs';
import {
  containsPlain,
  encryptionOf,
  hasQpdf,
  qpdfCheck,
  qpdfEncryption,
  qpdfNotes,
} from '../../tools/qpdf-check.mjs';
import { checkAnnexes, verifySignatures } from '../../tools/verify-signature.mjs';
import { buildAnnex } from './annex';
import { Core } from './core';
import type { SaveChange } from './protocol';

const ROOT = join(import.meta.dirname, '..', '..');
const fixture = (name: string) => new Uint8Array(readFileSync(join(ROOT, 'fixtures', name)));
const PDFJS_FONTS = join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
/** qpdf, en el PATH o en la variable QPDF: herramienta de pruebas, no es una dependencia del proyecto.
 *  Sin él, en local su test se salta; en la CI, que lo instala (ci.yml), falla. */
const HAS_QPDF = hasQpdf();

/** CA14: la nota de los PDF cifrados, con letras fuera de ASCII. */
const NOTE = 'Año ñandú, prueba';
/** Un subrayado con nota sobre la línea de las páginas de los PDF cifrados. */
const underlined: SaveChange = {
  kind: 'create',
  page: 0,
  annotation: {
    subtype: 'Underline',
    name: 'cifrada',
    color: { r: 229, g: 72, b: 77 },
    quads: [{ left: 72, bottom: 668, right: 470, top: 682 }],
    contents: NOTE,
  },
};

const BLUE = { r: 92, g: 172, b: 255 };
const highlight = (name: string, page = 0, contents?: string): SaveChange => ({
  kind: 'create',
  page,
  annotation: {
    subtype: 'Highlight',
    name,
    color: { r: 255, g: 212, b: 0 },
    quads: [{ left: 72, bottom: 736, right: 300, top: 752 }],
    contents,
  },
});
const looseNote = (name: string, page = 0): SaveChange => ({
  kind: 'create',
  page,
  annotation: {
    subtype: 'Text',
    name,
    rect: { left: 400, bottom: 600, right: 420, top: 620 },
    contents: 'Nota suelta',
  },
});

let core: Core;
beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm');
  core = new Core(await init({ wasmBinary: readFileSync(wasm).buffer as ArrayBuffer }));
});

function save(original: Uint8Array, changes: SaveChange[], password?: string): Uint8Array {
  const { id } = core.open(original, password);
  try {
    return core.saveChanges(id, changes);
  } finally {
    core.close(id);
  }
}

/** Anotaciones de una página con pdf.js, y sus avisos: si tiene que reconstruir la tabla o se encuentra
 *  algo mal escrito, lo dice ahí y sigue. */
async function readWithPdfjs(bytes: Uint8Array, pageNumber = 1, password?: string) {
  const warnings: string[] = [];
  const spies = (['log', 'warn'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args) => void warnings.push(args.join(' '))),
  );
  const task = getDocument({
    data: bytes.slice(),
    password,
    standardFontDataUrl: PDFJS_FONTS,
    stopAtErrors: true,
    verbosity: 1,
  });
  try {
    const page = await (await task.promise).getPage(pageNumber);
    const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
    return { subtypes: (await page.getAnnotations()).map((a) => a.subtype), text, warnings };
  } finally {
    await task.destroy();
    spies.forEach((spy) => spy.mockRestore());
  }
}

/** El anexo de la app con su tabla en un flujo, con la tabla como la escribe PDFium: `/W [0 4 1]`. */
function withPdfiumTable(saved: Uint8Array): Uint8Array {
  const text = latin1(saved);
  const at = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)![1]);
  const data = text.indexOf('stream\n', at) + 'stream\n'.length;
  const rows = Buffer.from(saved.subarray(data, text.indexOf('\nendstream', data)));
  const table = Buffer.concat(
    Array.from({ length: rows.length / 7 }, (_, k) =>
      Buffer.concat([rows.subarray(k * 7 + 1, k * 7 + 5), Buffer.alloc(1)]),
    ),
  );
  const dict = text.slice(at, data).replace('/W [1 4 2]', '/W[0 4 1]');
  return new Uint8Array(
    Buffer.concat([
      saved.subarray(0, at),
      Buffer.from(dict, 'latin1'),
      table,
      Buffer.from(`\nendstream\nstartxref\n${at}\n%%EOF\n`),
    ]),
  );
}

/** Tipo de cada objeto del anexo, comprobado que todos están permitidos. */
async function annexKinds(saved: Uint8Array, original: Uint8Array) {
  expect(latin1(saved.subarray(0, original.length)) === latin1(original), 'el original, intacto').toBe(true);
  const { objects, problems } = await checkAnnexes(saved, original.length);
  expect(problems).toEqual([]);
  return objects.map((o) => o.kind);
}

describe('the annex of a save (spec 002, D-02)', () => {
  test('texto.pdf ends in «%%EOF» without a line break: the annex starts with one, and no original byte changes', async () => {
    const original = fixture('texto.pdf');
    expect(latin1(original.slice(-6))).toBe('\n%%EOF');
    const first = save(original, [highlight('uno')]);
    expect(Buffer.from(first.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true);
    expect(latin1(first.slice(original.length - 5, original.length + 10))).toMatch(/^%%EOF\n\d+ 0 obj/);
    // Lo guardado sí termina en salto: el siguiente anexo no añade otro.
    const second = save(first, [looseNote('dos')]);
    expect(latin1(second.slice(first.length - 6, first.length + 9))).toMatch(/^%%EOF\n\d+ 0 obj/);
    expect(latin1(second).match(/%%EOF/g)).toHaveLength(3);
    expect(latin1(second).match(/^%%EOF$/gm)).toHaveLength(3);

    const { subtypes, warnings } = await readWithPdfjs(second);
    expect(subtypes).toEqual(['Highlight', 'Text', 'Popup']);
    expect(warnings).toEqual([]);
  });

  // Los guardados con el motor de la app, leídos por qpdf: texto.pdf y firmado.pdf anotados (con nota
  // y nota suelta), los dos con la tabla en un flujo y objetos comprimidos, uno de 1.000 páginas, y
  // cada PDF cifrado con un subrayado y su nota (CA14), que qpdf descifra.
  test.skipIf(!HAS_QPDF && !process.env.CI)(
    'qpdf --check reads what is saved without errors or warnings; encrypted, it decrypts the note and keeps the same encryption',
    { timeout: 120_000 },
    async () => {
      expect(HAS_QPDF, 'qpdf no está instalado: en la CI no se salta').toBe(true);
      const packed = await (await PDFDocument.load(fixture('texto.pdf'), { updateMetadata: false })).save();
      const thousand = await PDFDocument.create({ updateMetadata: false });
      const source = await PDFDocument.load(fixture('texto.pdf'), { updateMetadata: false });
      for (const page of await thousand.copyPages(source, Array<number>(1000).fill(0)))
        thousand.addPage(page);
      const dir = mkdtempSync(join(tmpdir(), 'pdefinitive-qpdf-'));
      const file = join(dir, 'guardado.pdf');
      const checked = (bytes: Uint8Array, password?: string) => {
        writeFileSync(file, bytes);
        const { status, output } = qpdfCheck(file, password);
        expect(status, output).toBe(0); // 2, errores; 3, avisos
      };
      try {
        for (const original of [fixture('texto.pdf'), fixture('firmado.pdf'), packed])
          checked(save(save(original, [highlight('uno', 0, 'Con nota')]), [looseNote('dos')]));
        checked(save(await thousand.save(), [highlight('mil', 999, 'Con nota')]));
        for (const { name, user } of ENCRYPTED) {
          checked(save(fixture(name), [underlined], user), user);
          expect(qpdfNotes(file, user), name).toContainEqual(['Underline', NOTE]);
          expect(qpdfEncryption(file, user), name).toBe(qpdfEncryption(join(ROOT, 'fixtures', name), user));
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  test.each(['texto.pdf', 'firmado.pdf'])(
    '%s: the annex holds only the new annotations, their appearances and Popups, and the page whose /Annots changes',
    async (name) => {
      const original = fixture(name);
      const one = save(original, [highlight('uno')]);
      expect((await annexKinds(one, original)).sort()).toEqual(['Highlight', 'apariencia', 'página']);
      const all = save(original, [highlight('uno', 0, 'Con nota'), looseNote('dos')]);
      expect((await annexKinds(all, original)).sort()).toEqual(
        ['Highlight', 'Popup', 'Popup', 'Text', 'apariencia', 'apariencia', 'página'].sort(),
      );
      const annex = latin1(all.subarray(original.length));
      for (const key of ['/Catalog', '/AcroForm', '/Pages', '/Font/', '/Type/Font', '/Sig', '/Widget'])
        expect(annex, key).not.toContain(key);
      // La página, con sus números: PDFium los redondea a float (841.89001).
      expect(annex).toContain('/MediaBox [ 0 0 595.28 841.89 ]');
    },
  );

  test('firmado.pdf: the signature is valid after two saves, the second one editing the first', async () => {
    const original = fixture('firmado.pdf');
    const first = save(original, [highlight('uno', 0, 'Con nota')]);
    const second = save(first, [
      { kind: 'edit', page: 0, key: 'nm:uno', edit: { color: BLUE, contents: 'Otra nota' } },
      looseNote('dos'),
    ]);
    const certificate = readFileSync(join(ROOT, 'fixtures', 'firma-prueba.crt.pem'));
    for (const saved of [first, second]) {
      const [signature, ...more] = await verifySignatures(saved, { certificate });
      expect(more).toEqual([]);
      expect(signature.problems).toEqual([]);
      expect(signature.signedRevisionLength).toBe(original.length);
    }
    const { subtypes, warnings } = await readWithPdfjs(second);
    expect(subtypes.sort()).toEqual(['Highlight', 'Popup', 'Popup', 'Text', 'Widget']);
    expect(warnings).toEqual([]);
  });

  test('anotado.pdf: a new color writes the mark and its appearance, not the page; a new text in a note, only the note; a deletion, only the page', async () => {
    const original = fixture('anotado.pdf');
    const mark = `nm:${ANNOTATED.names.highlight}`;
    const recolored = save(original, [{ kind: 'edit', page: 0, key: mark, edit: { color: BLUE } }]);
    expect((await annexKinds(recolored, original)).sort()).toEqual(['Highlight', 'apariencia']);
    const { id } = core.open(original);
    const note = core.annotations(id, 1).find((a) => a.subtype === 'Text')!.key!;
    core.close(id);
    const edited = save(original, [{ kind: 'edit', page: 1, key: note, edit: { contents: 'Otro texto' } }]);
    expect(await annexKinds(edited, original)).toEqual(['Text']);
    const deleted = save(original, [{ kind: 'delete', page: 1, key: note }]);
    expect(await annexKinds(deleted, original)).toEqual(['página']);
    expect((await readWithPdfjs(deleted, 2)).subtypes).toEqual([]);
    for (const saved of [recolored, edited, deleted])
      expect((await readWithPdfjs(saved, 1)).warnings).toEqual([]);
  });

  test('a PDF with object streams and its table in a stream: a well-formed table, nothing but the changes, twice', async () => {
    const pdf = await PDFDocument.load(fixture('texto.pdf'), { updateMetadata: false });
    const original = await pdf.save({ useObjectStreams: true });
    expect(latin1(original)).not.toMatch(/\d+ 0 obj\s*<<\s*\/Type \/Page\b/); // las páginas, comprimidas
    const first = save(original, [highlight('uno', 1)]);
    const second = save(first, [looseNote('dos', 1)]);
    const annex = latin1(first.subarray(original.length));
    expect(annex).toMatch(
      /\d+ 0 obj\n<<\/Type \/XRef [^\n]*>>\nstream\n[\s\S]*\nendstream\nendobj\nstartxref/,
    );
    expect(annex).toContain('/MediaBox[ 0 0 595.28 841.89]');
    const kinds = ['Highlight', 'apariencia', 'página', 'tabla xref'];
    expect((await annexKinds(first, original)).sort()).toEqual(kinds);
    await annexKinds(second, original);
    const { subtypes, text, warnings } = await readWithPdfjs(second, 2);
    expect(subtypes).toEqual(['Highlight', 'Text', 'Popup']);
    expect(text).toContain('Búsqueda en la página dos.');
    expect(warnings).toEqual([]);
  });

  test('a page whose /Annots is an object of its own: that list is written, not the page', async () => {
    const pdf = await PDFDocument.load(fixture('anotado.pdf'), { updateMetadata: false });
    const { node } = pdf.getPage(0);
    node.set(PDFName.of('Annots'), pdf.context.register(node.Annots()!));
    for (const useObjectStreams of [false, true]) {
      const original = await pdf.save({ useObjectStreams });
      const saved = save(original, [highlight('uno')]);
      const numbers = latin1(saved.subarray(original.length)).match(/\d+ 0 obj/g);
      expect(numbers).toHaveLength(useObjectStreams ? 4 : 3); // la marca, su apariencia, la lista (y la tabla)
      expect(latin1(saved.subarray(original.length))).not.toMatch(/\/Type ?\/Page\b/);
      if (!useObjectStreams)
        expect((await annexKinds(saved, original)).sort()).toEqual([
          'Highlight',
          'apariencia',
          'lista /Annots',
        ]);
      const { subtypes, warnings } = await readWithPdfjs(saved);
      expect(subtypes).toEqual(['Highlight', 'Underline', 'StrikeOut', 'FreeText', 'Link', 'Highlight']);
      expect(warnings).toEqual([]);
    }
  });

  // CA14 con cada cifrado habitual: RC4 de 40 y 128 bits, AES-128 y AES-256, con contraseña de usuario
  // y solo con la de propietario.
  test.each(ENCRYPTED.map((e) => [`${e.name} (${e.method}, R${e.R})`, e]))(
    'CA14, %s: saved with a note, the original intact, the same /Encrypt and /P, and the note read again by PDFium and pdf.js',
    async (_, { name, user }) => {
      const original = fixture(name);
      const saved = save(original, [underlined], user);
      expect(Buffer.from(saved.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true);
      expect(await annexKinds(saved, original)).toEqual(expect.arrayContaining(['Underline', 'Popup']));
      expect(encryptionOf(saved)).toEqual(encryptionOf(original));
      expect(containsPlain(saved.subarray(original.length), 'ñandú')).toBe(false);
      // Un documento de PDFium nuevo: sin la contraseña de usuario no abre; con ella, lee la nota.
      if (user) expect(() => core.open(saved)).toThrow(expect.objectContaining({ code: 'password' }));
      const { id } = core.open(saved, user);
      try {
        const notes = core.annotations(id, 0).map((a) => [a.subtype, a.contents]);
        expect(notes).toContainEqual(['Underline', NOTE]);
      } finally {
        core.close(id);
      }
      const { subtypes, warnings } = await readWithPdfjs(saved, 1, user || undefined);
      expect(subtypes).toEqual(['Underline', 'Popup']);
      expect(warnings).toEqual([]);
    },
  );

  test('contrasena.pdf, also with its /Encrypt inside the trailer: encrypted, readable with the password, only the changes', async () => {
    const plain = fixture('contrasena.pdf');
    const encrypt = /8 0 obj\s*(<<[\s\S]*?>>)\s*endobj/.exec(latin1(plain))![1];
    const inline = new Uint8Array(
      Buffer.from(latin1(plain).replace('/Encrypt 8 0 R', `/Encrypt ${encrypt}`), 'latin1'),
    );
    expect(inline.length).toBeGreaterThan(plain.length);
    for (const original of [plain, inline]) {
      const saved = save(original, [highlight('cifrada', 0, 'Nota cifrada')], FIXTURE_PASSWORD);
      const annex = latin1(saved.subarray(original.length));
      expect(annex).not.toContain('cifrada');
      expect(annex.match(/\d+ 0 obj/g)).toHaveLength(original === plain ? 4 : 5); // y su /Encrypt nuevo
      const { subtypes, text, warnings } = await readWithPdfjs(saved, 1, FIXTURE_PASSWORD);
      expect(subtypes).toEqual(['Highlight', 'Popup']);
      expect(text).toContain('protegido');
      expect(warnings).toEqual([]);
    }
  });

  test.each([false, true])(
    'a new object that something written points to and is not among the changes: an error, not a file without it (table in a stream: %s)',
    async (useObjectStreams) => {
      const pdf = await PDFDocument.load(fixture('texto.pdf'), { updateMetadata: false });
      const original = await pdf.save({ useObjectStreams });
      const saved = save(original, [highlight('uno', 0, 'Con nota')]);
      const { objects } = await checkAnnexes(saved, original.length);
      const numbers = (...kinds: string[]) =>
        new Set(objects.filter((o) => kinds.includes(o.kind!)).map((o) => o.number));
      // Lo guardado hace de salida de PDFium: con la tabla en un flujo, con su formato (/W [0 4 1]).
      const raw = useObjectStreams ? withPdfiumTable(saved) : saved;
      const change = { pages: numbers('página'), sameAppearance: new Set<number>() };
      expect(() =>
        buildAnnex(raw, original, { ...change, annotations: numbers('Highlight', 'Popup') }),
      ).not.toThrow();
      // La marca apunta a su Popup, que aquí no se da por tocado.
      expect(() => buildAnnex(raw, original, { ...change, annotations: numbers('Highlight') })).toThrow(
        expect.objectContaining({ code: 'operation' }),
      );
    },
  );

  test('a file whose table is damaged keeps everything PDFium wrote, and opens with the annotation', async () => {
    const original = new Uint8Array(
      Buffer.from(latin1(fixture('texto.pdf')).replace(/startxref\s+\d+/, 'startxref\n99'), 'latin1'),
    );
    const saved = save(original, [highlight('uno')]);
    expect(latin1(saved.slice(original.length - 5, original.length + 10))).toMatch(/^%%EOF\n\d+ 0 obj/);
    const { subtypes, text, warnings } = await readWithPdfjs(saved);
    expect(subtypes).toEqual(['Highlight']);
    expect(text).toContain('Texto de prueba');
    expect(warnings).toEqual([]);
  });

  test('a file whose table is damaged, with compressed objects, is not saved: other readers could not open it', async () => {
    const packed = await (await PDFDocument.load(fixture('texto.pdf'), { updateMetadata: false })).save();
    const original = new Uint8Array(
      Buffer.from(latin1(packed).replace(/startxref\s+\d+/, 'startxref\n99'), 'latin1'),
    );
    expect(() => save(original, [highlight('uno')])).toThrow(expect.objectContaining({ code: 'not_a_pdf' }));
  });
});
