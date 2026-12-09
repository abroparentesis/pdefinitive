// Puerta de licencias (ADR-005 y ADR-006): lista las licencias de las dependencias de producción,
// npm y cargo, transitivas incluidas, y falla ante una no admitida.
//   node tools/licenses.mjs            resumen y fallos
//   node tools/licenses.mjs --all      además, cada paquete con su licencia
// npm: `pnpm licenses list --prod`. cargo: dependencias normales (no dev ni build) de
// src-tauri para las plataformas de escritorio de RNF-01, con `cargo metadata`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// --- Política: transcripción literal de ADR-005, más ADR-006 -------------------------------------
export const ALLOWED = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'Zlib',
  'CC0-1.0',
  'Unlicense',
  // ADR-006: Unicode License v3 (OSI, permisiva). Su aviso va en los avisos de terceros (H5).
  'Unicode-3.0',
]);
// MPL-2.0 «solo sin modificar»: se admite mientras el proyecto no parchee dependencias.
// OFL-1.1 «solo para fuentes»: se admite en paquetes de fuentes.
export const CARGO_PLATFORMS = [
  'x86_64-pc-windows-msvc',
  'x86_64-apple-darwin',
  'aarch64-apple-darwin',
  'x86_64-unknown-linux-gnu',
];

// --- Expresiones SPDX ------------------------------------------------------------------------------
function tokenize(expression) {
  // Formato antiguo de cargo: «MIT/Apache-2.0» significa «MIT OR Apache-2.0».
  return expression
    .replace(/\//g, ' OR ')
    .replace(/([()])/g, ' $1 ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Árbol de una expresión SPDX: precedencia WITH > AND > OR. */
export function parse(expression) {
  const tokens = tokenize(expression);
  let i = 0;
  const primary = () => {
    const token = tokens[i++];
    if (token === undefined) throw new Error(`expresión incompleta: ${expression}`);
    if (token === '(') {
      const node = or();
      if (tokens[i++] !== ')') throw new Error(`falta «)»: ${expression}`);
      return node;
    }
    if (/^(AND|OR|WITH|\))$/i.test(token)) throw new Error(`ficha inesperada «${token}»: ${expression}`);
    let node = { license: token.replace(/\+$/, '') };
    if (tokens[i]?.toUpperCase() === 'WITH') {
      i++;
      node = { ...node, exception: tokens[i++] };
    }
    return node;
  };
  const and = () => {
    const parts = [primary()];
    while (tokens[i]?.toUpperCase() === 'AND') {
      i++;
      parts.push(primary());
    }
    return parts.length === 1 ? parts[0] : { and: parts };
  };
  const or = () => {
    const parts = [and()];
    while (tokens[i]?.toUpperCase() === 'OR') {
      i++;
      parts.push(and());
    }
    return parts.length === 1 ? parts[0] : { or: parts };
  };
  const tree = or();
  if (i !== tokens.length) throw new Error(`sobra texto en: ${expression}`);
  return tree;
}

/**
 * ¿Admite ADR-005 la expresión para el paquete `name`? Una excepción (WITH) solo amplía permisos:
 * cuenta lo que diga la licencia base.
 */
export function allowed(expression, { name = '', hasPatches = false } = {}) {
  if (!expression || /^(UNKNOWN|UNLICENSED|NOASSERTION|SEE LICENSE)/i.test(expression.trim())) return false;
  const evaluate = (node) => {
    if (node.or) return node.or.some(evaluate);
    if (node.and) return node.and.every(evaluate);
    if (ALLOWED.has(node.license)) return true;
    if (node.license === 'MPL-2.0') return !hasPatches;
    if (node.license === 'OFL-1.1') return /font/i.test(name);
    return false;
  };
  try {
    return evaluate(parse(expression));
  } catch {
    return false;
  }
}

// --- Recogida ----------------------------------------------------------------------------------
function run(command, args) {
  const options = {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  };
  // En Windows pnpm es un .cmd: solo arranca por el shell, y entonces la orden va en una sola cadena.
  if (process.platform === 'win32' && command === 'pnpm') {
    return execFileSync([command, ...args].join(' '), { ...options, shell: true });
  }
  return execFileSync(command, args, options);
}

function hasPatches() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const cargo = readFileSync(join(ROOT, 'src-tauri', 'Cargo.toml'), 'utf8');
  return Boolean(pkg.pnpm?.patchedDependencies) || /^\[patch\b/m.test(cargo);
}

export function npmPackages() {
  const data = JSON.parse(run('pnpm', ['licenses', 'list', '--prod', '--json']));
  const list = [];
  for (const packages of Object.values(data)) {
    for (const p of packages) {
      for (const version of p.versions)
        list.push({ ecosystem: 'npm', name: p.name, version, license: p.license });
    }
  }
  return list;
}

export function cargoPackages() {
  const seen = new Map();
  for (const platform of CARGO_PLATFORMS) {
    const meta = JSON.parse(
      run('cargo', [
        'metadata',
        '--format-version',
        '1',
        '--locked',
        '--manifest-path',
        join(ROOT, 'src-tauri', 'Cargo.toml'),
        '--filter-platform',
        platform,
      ]),
    );
    const byId = new Map(meta.packages.map((p) => [p.id, p]));
    const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
    const root = meta.resolve.root;
    const pending = [root];
    const reached = new Set([root]);
    while (pending.length) {
      for (const dep of nodes.get(pending.shift())?.deps ?? []) {
        const normal = dep.dep_kinds.some((k) => k.kind === null);
        if (normal && !reached.has(dep.pkg)) {
          reached.add(dep.pkg);
          pending.push(dep.pkg);
        }
      }
    }
    reached.delete(root); // el código propio es MIT
    for (const id of reached) {
      const p = byId.get(id);
      const key = `${p.name}@${p.version}`;
      if (!seen.has(key)) {
        seen.set(key, {
          ecosystem: 'cargo',
          name: p.name,
          version: p.version,
          license: p.license ?? (p.license_file ? `fichero: ${p.license_file}` : null),
          platforms: [],
        });
      }
      seen.get(key).platforms.push(platform);
    }
  }
  return [...seen.values()];
}

function main() {
  const patches = hasPatches();
  const packages = [...npmPackages(), ...cargoPackages()];
  const rejected = packages.filter((p) => !allowed(p.license, { name: p.name, hasPatches: patches }));
  const byLicense = new Map();
  for (const p of packages) byLicense.set(p.license, (byLicense.get(p.license) ?? 0) + 1);

  if (process.argv.includes('--all')) {
    for (const p of packages) console.log(`${p.ecosystem}\t${p.name}@${p.version}\t${p.license}`);
  }
  const npm = packages.filter((p) => p.ecosystem === 'npm').length;
  console.log(
    `Licencias (ADR-005, ADR-006): ${npm} paquetes npm y ${packages.length - npm} crates de producción.`,
  );
  for (const [license, n] of [...byLicense].sort((a, b) => b[1] - a[1])) console.log(`  ${n}\t${license}`);
  if (rejected.length === 0) {
    console.log('OK: todas admitidas.');
    return 0;
  }
  console.log(`\nFALLO: ${rejected.length} sin licencia admitida por ADR-005 ni ADR-006:`);
  for (const p of rejected) console.log(`  ${p.ecosystem}\t${p.name}@${p.version}\t${p.license}`);
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
