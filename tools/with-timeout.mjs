// Ejecuta una orden con plazo y, si lo agota, mata su árbol de procesos entero.
//   node tools/with-timeout.mjs SEGUNDOS [--output RUTA] -- ORDEN [ARGUMENTOS...]
// Devuelve el código de la orden, o 124 si agotó el plazo (como `timeout`).
//
// Adaptado de Códex (tools/con_plazo.py). Matar solo el hijo directo no basta: con un shell o pnpm
// por medio, los nietos (vitest, cargo, la app, WebView2) quedan huérfanos y vivos. En Windows se
// toma una foto de todos los descendientes ANTES de matar, para alcanzar también a los que ya
// hayan perdido a su padre; en POSIX, el hijo encabeza su propio grupo de procesos.
// Al agotar el plazo, antes de matar, escribe en la salida (y en la de errores) los procesos que
// siguen vivos en el árbol, con su orden: un cuelgue queda diagnosticado la primera vez.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TIMEOUT_EXIT_CODE = 124;
const WINDOWS = process.platform === 'win32';

/** Todos los procesos del sistema: PID, padre, nombre y orden. Vacío si no se pueden leer. */
export function processTable() {
  try {
    if (WINDOWS) {
      const json = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress',
        ],
        { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
      );
      return JSON.parse(json).map((p) => ({
        pid: p.ProcessId,
        ppid: p.ParentProcessId,
        name: p.Name ?? '',
        command: p.CommandLine ?? '',
      }));
    }
    const text = execFileSync('ps', ['-eo', 'pid=,ppid=,comm=,args='], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    return text
      .split('\n')
      .map((line) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(line))
      .filter(Boolean)
      .map(([, pid, ppid, name, command]) => ({ pid: Number(pid), ppid: Number(ppid), name, command }));
  } catch {
    return [];
  }
}

/** Descendientes de `root` en `table`, hijos antes que nietos. */
function descendantsIn(table, root) {
  const children = new Map();
  for (const p of table) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p);
  }
  const result = [];
  const seen = new Set([root]);
  const pending = [root];
  while (pending.length > 0) {
    for (const child of children.get(pending.shift()) ?? []) {
      if (!seen.has(child.pid)) {
        seen.add(child.pid);
        result.push(child);
        pending.push(child.pid);
      }
    }
  }
  return result;
}

/** PID de todos los descendientes de `root` (Windows), hijos antes que nietos. */
export function windowsDescendants(root) {
  return descendantsIn(processTable(), root).map((p) => p.pid);
}

/** Una línea por proceso vivo del árbol de `root` (él incluido): PID, padre, nombre y orden. */
export function describeTree(root) {
  const table = processTable();
  const self = table.find((p) => p.pid === root);
  return [...(self ? [self] : []), ...descendantsIn(table, root)].map(
    (p) => `  ${p.pid} (padre ${p.ppid}) ${p.name}: ${p.command.replace(/\s+/g, ' ').slice(0, 300)}`,
  );
}

/** Mata `pid` y toda su descendencia. */
export function killTree(pid) {
  if (WINDOWS) {
    const descendants = windowsDescendants(pid);
    for (const target of [pid, ...descendants.reverse()]) {
      try {
        execFileSync('taskkill', ['/F', '/T', '/PID', String(target)], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        // ya había terminado
      }
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ya había terminado
    }
  }
}

const quote = (arg) => (/[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);

/**
 * Lanza `command` con plazo. Resuelve `{ code, timedOut }`; con `timedOut`, el código es 124.
 * Con `output`, la salida estándar y la de errores van enteras a ese fichero.
 *
 * Con `watch`, cada `everyMs` llama a `check(pid)`. Si devuelve `{ code, reason }`, la orden ya no
 * hace falta (terminó su trabajo y no sale): se escriben los procesos vivos del árbol, más los que
 * dé `extra()`, se mata el árbol y se resuelve `{ code, timedOut: false, cutShort: reason }`.
 */
export function runWithTimeout({ seconds, command, output, cwd = process.cwd(), env = process.env, watch }) {
  return new Promise((resolvePromise) => {
    let fd = null;
    if (output) {
      mkdirSync(dirname(resolve(cwd, output)), { recursive: true });
      fd = openSync(resolve(cwd, output), 'w');
    }
    // En Windows, pnpm y los demás `.cmd` solo arrancan a través del shell.
    const child = WINDOWS
      ? spawn(command.map(quote).join(' '), {
          cwd,
          env,
          shell: true,
          windowsHide: true,
          stdio: fd === null ? 'inherit' : ['ignore', fd, fd],
        })
      : spawn(command[0], command.slice(1), {
          cwd,
          env,
          detached: true,
          stdio: fd === null ? 'inherit' : ['ignore', fd, fd],
        });
    let timedOut = false;
    let verdict = null;
    const watcher =
      watch &&
      setInterval(() => {
        if (verdict || timedOut) return;
        const v = watch.check(child.pid);
        if (!v) return;
        verdict = v;
        const report = [
          '',
          `with-timeout: ${v.reason} (${new Date().toISOString()}). Procesos vivos del árbol:`,
          ...describeTree(child.pid),
          ...(watch.extra?.() ?? []),
          '',
        ].join('\n');
        if (fd !== null) writeSync(fd, report);
        process.stderr.write(report);
        killTree(child.pid);
      }, watch.everyMs ?? 1000);
    const timer = setTimeout(() => {
      timedOut = true;
      const report = [
        '',
        `with-timeout: plazo de ${seconds} s agotado (${new Date().toISOString()}). Procesos vivos del árbol:`,
        ...describeTree(child.pid),
        '',
      ].join('\n');
      if (fd !== null) writeSync(fd, report);
      process.stderr.write(report);
      killTree(child.pid);
    }, seconds * 1000);
    const onInterrupt = () => {
      killTree(child.pid);
      process.exit(130);
    };
    process.once('SIGINT', onInterrupt);
    const finish = (code) => {
      clearTimeout(timer);
      clearInterval(watcher);
      process.removeListener('SIGINT', onInterrupt);
      if (fd !== null) closeSync(fd);
      if (verdict && !timedOut)
        resolvePromise({ code: verdict.code, timedOut: false, cutShort: verdict.reason });
      else resolvePromise({ code: timedOut ? TIMEOUT_EXIT_CODE : (code ?? 1), timedOut });
    };
    child.on('error', () => finish(127));
    child.on('exit', (code) => finish(code));
  });
}

function usage() {
  console.error('Uso: node tools/with-timeout.mjs SEGUNDOS [--output RUTA] -- ORDEN [ARGUMENTOS...]');
  return 2;
}

async function main(argv) {
  const cut = argv.indexOf('--');
  if (cut < 0 || cut === argv.length - 1) return usage();
  const options = argv.slice(0, cut);
  const command = argv.slice(cut + 1);
  let output;
  const i = options.indexOf('--output');
  if (i >= 0) {
    output = options[i + 1];
    options.splice(i, 2);
  }
  const seconds = Number(options[0]);
  if (options.length !== 1 || !(seconds > 0)) return usage();
  const { code, timedOut } = await runWithTimeout({ seconds, command, output });
  if (timedOut)
    console.error(`with-timeout: «${command.join(' ')}» agotó ${seconds} s; árbol de procesos terminado.`);
  return code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
