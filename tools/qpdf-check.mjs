// Lo que guarda la app, leído por otros: el cifrado que conserva (CA14) y qpdf, un lector independiente
// (Apache-2.0; herramienta de pruebas, no se distribuye ni es dependencia del proyecto).
//
// Como módulo: `encryptionOf` (sin qpdf) y `qpdfCheck`, `qpdfNotes` y `qpdfEncryption` (con qpdf, en el
// PATH o en la variable QPDF). Los usan src/engine/annex.test.ts y los tests de Playwright.
//
// Como orden, en la CI (trabajo `qpdf` de ci.yml), sobre lo que guardaron los tests de Playwright:
//   node tools/qpdf-check.mjs DIRECTORIO --browsers chromium,firefox,webkit
// En DIRECTORIO/<navegador>/ va cada PDF guardado con su `.json` al lado ({ original, password, note }).
// Cada uno tiene que pasar `qpdf --check` sin errores ni avisos; si lleva nota, qpdf la lee descifrada
// tal cual; y si el original estaba cifrado, qpdf da el mismo cifrado (método, R y /P). Si falta qpdf, o
// algún navegador no guardó alguno de los ficheros obligatorios (`required`), falla: no se salta nunca.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const QPDF = process.env.QPDF ?? 'qpdf';
export const hasQpdf = () => spawnSync(QPDF, ['--version']).status === 0;

const latin1 = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');

/**
 * El diccionario de cifrado que vale en unos bytes, sin qpdf: el `/Encrypt` del último trailer y la
 * última definición de su objeto. `null` si no está cifrado.
 */
export function encryptionOf(bytes) {
  const text = latin1(bytes);
  const at = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)?.[1] ?? NaN);
  if (!(at < text.length)) throw new Error('no hay startxref al final');
  const trailer = text.startsWith('xref', at)
    ? text.slice(text.indexOf('trailer', at), text.indexOf('startxref', at))
    : text.slice(at, text.indexOf('stream', at));
  const ref = /\/Encrypt\s+(\d+)\s+(\d+)\s+R/.exec(trailer);
  if (!ref) {
    if (/\/Encrypt\s*<</.test(trailer)) throw new Error('/Encrypt dentro del trailer: no se compara');
    return null;
  }
  const header = new RegExp(`(?:^|[\\r\\n\\s])${ref[1]}\\s+${ref[2]}\\s+obj\\b`, 'g');
  let start = -1;
  for (let m; (m = header.exec(text));) start = m.index + m[0].length;
  if (start < 0) throw new Error(`no está el objeto ${ref[1]} del /Encrypt`);
  const dict = text.slice(start, text.indexOf('endobj', start)).trim();
  return {
    object: `${ref[1]} ${ref[2]} R`,
    dict,
    P: Number(/\/P\s+(-?\d+)/.exec(dict)?.[1] ?? NaN),
    V: Number(/\/V\s+(\d+)/.exec(dict)?.[1] ?? NaN),
    R: Number(/\/R\s+(\d+)/.exec(dict)?.[1] ?? NaN),
  };
}

const passwordArgs = (password) => (password ? [`--password=${password}`] : []);

/** `qpdf --check`: 0 sin errores ni avisos, 2 con errores, 3 con avisos. */
export function qpdfCheck(file, password) {
  const { status, stdout, stderr, error } = spawnSync(QPDF, [...passwordArgs(password), '--check', file], {
    encoding: 'utf8',
  });
  if (error) throw error;
  return { status, output: `${stdout}${stderr}` };
}

/** El cifrado según qpdf (`--show-encryption`): R, P, permisos y métodos, sin la contraseña. */
export function qpdfEncryption(file, password) {
  const { status, stdout, stderr, error } = spawnSync(
    QPDF,
    [...passwordArgs(password), '--show-encryption', file],
    { encoding: 'utf8' },
  );
  if (error) throw error;
  if (status !== 0) throw new Error(`qpdf --show-encryption: ${stdout}${stderr}`);
  return stdout
    .split(/\r?\n/)
    .filter((line) => line.trim() && !/password/i.test(line))
    .join('\n');
}

/** Una cadena del JSON de qpdf (v2): «u:» texto; «b:» bytes en hexadecimal (UTF-16BE si lleva BOM). */
function stringOf(value) {
  if (typeof value !== 'string') return null;
  if (value.startsWith('u:')) return value.slice(2);
  if (!value.startsWith('b:')) return null;
  const bytes = Buffer.from(value.slice(2), 'hex');
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return Buffer.from(bytes.subarray(2)).swap16().toString('utf16le');
  return bytes.toString('latin1');
}

/** Las notas (`/Contents`) de las anotaciones de un PDF, descifradas por qpdf: [subtipo, texto]. */
export function qpdfNotes(file, password) {
  const { status, stdout, stderr, error } = spawnSync(
    QPDF,
    [...passwordArgs(password), '--json=2', '--json-key=qpdf', file],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  if (error) throw error;
  if (status !== 0 && status !== 3) throw new Error(`qpdf --json: ${stderr}`);
  const [, objects] = JSON.parse(stdout).qpdf;
  const notes = [];
  for (const { value } of Object.values(objects)) {
    if (!value || typeof value !== 'object' || value['/Type'] === '/XRef') continue;
    const contents = stringOf(value['/Contents']);
    if (typeof value['/Subtype'] === 'string' && contents !== null)
      notes.push([value['/Subtype'].slice(1), contents]);
  }
  return notes;
}

/** Lo que cada navegador tiene que haber guardado: los cifrados de CA14 (contrasena.pdf y
 *  cifrado-*.pdf) y texto.pdf; firmado.pdf, solo Chromium (CA11 guarda por OPFS). */
export function required(browser) {
  const encrypted = readdirSync(join(ROOT, 'fixtures')).filter(
    (name) => name === 'contrasena.pdf' || /^cifrado-.*\.pdf$/.test(name),
  );
  return [...encrypted, 'texto.pdf', ...(browser === 'chromium' ? ['firmado.pdf'] : [])].sort();
}

/** Si un texto está en claro en unos bytes, en cualquiera de las codificaciones con que se escribe una
 *  cadena PDF: PDFDocEncoding (para estas letras, latin1), UTF-8 o UTF-16BE. */
export function containsPlain(bytes, text) {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf16be = Buffer.from(text, 'utf16le').swap16();
  return [Buffer.from(text, 'latin1'), Buffer.from(text, 'utf8'), utf16be].some((b) => buffer.includes(b));
}

/** Comprueba un fichero guardado con su `.json`; devuelve los problemas. */
export function checkSaved(file) {
  const meta = JSON.parse(readFileSync(`${file}.json`, 'utf8'));
  const problems = [];
  const check = qpdfCheck(file, meta.password);
  if (check.status !== 0) problems.push(`qpdf --check da ${check.status}: ${check.output.trim()}`);
  if (meta.note) {
    const notes = qpdfNotes(file, meta.password).map(([, text]) => text);
    if (!notes.includes(meta.note))
      problems.push(`qpdf no lee la nota «${meta.note}»: ${JSON.stringify(notes)}`);
  }
  const original = join(ROOT, meta.original);
  if (encryptionOf(readFileSync(original))) {
    const [before, after] = [original, file].map((f) => qpdfEncryption(f, meta.password));
    if (before !== after) problems.push(`otro cifrado:\n${before}\n→\n${after}`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--browsers');
  const browsers = (args[args.indexOf('--browsers') + 1] ?? '').split(',').filter(Boolean);
  if (!dir || !browsers.length) {
    console.error('uso: node tools/qpdf-check.mjs DIRECTORIO --browsers chromium,firefox,webkit');
    process.exit(2);
  }
  if (!hasQpdf()) {
    console.error(`qpdf no está instalado (${QPDF}): la comprobación no se salta`);
    process.exit(1);
  }
  console.log(spawnSync(QPDF, ['--version'], { encoding: 'utf8' }).stdout.split('\n')[0]);
  let failed = 0;
  for (const browser of browsers) {
    const folder = join(dir, browser);
    const saved = existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith('.pdf')) : [];
    for (const name of required(browser).filter((n) => !saved.includes(n))) {
      console.log(`FALTA  ${browser}/${name}`);
      failed++;
    }
    for (const name of saved.sort()) {
      const problems = checkSaved(join(folder, name));
      console.log(`${problems.length ? 'FALLA' : 'OK   '}  ${browser}/${basename(name)}`);
      for (const p of problems) console.log(`       ${p}`);
      if (problems.length) failed++;
    }
  }
  console.log(failed ? `${failed} con problemas` : 'todos bien');
  process.exit(failed ? 1 : 0);
}
