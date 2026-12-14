// Arranque de la app de escritorio y acceso por CDP a su WebView2 (solo Windows). Lo comparten la
// medida (`measure-desktop.mjs`) y las comprobaciones de escritorio (`desktop-checks.mjs`).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { killTree } from './with-timeout.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const EXE = join(ROOT, 'src-tauri', 'target', 'release', 'pdefinitive.exe');
/** La página de la app: tauri.localhost en el build de release, localhost:1420 con `tauri dev`. */
export const APP_URL = /tauri\.localhost|localhost:1420/;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// La línea de órdenes solo hace falta en WebView2 y Edge (su --type): la de otros procesos del sistema
// puede traer caracteres que rompen el JSON.
const PROCESSES_PS =
  "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,PrivatePageCount,@{n='CommandLine';e={if ($_.Name -in 'msedgewebview2.exe','msedge.exe') { $_.CommandLine } else { $null }}}";

function powershellJson(command) {
  const json = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  // eslint-disable-next-line no-control-regex
  return JSON.parse(json.replace(/[\u0000-\u001f]/g, ' '));
}

/** Procesos del sistema (o el árbol de `root`, si se da), con su memoria privada. */
export function processTree(root) {
  const all = powershellJson(`${PROCESSES_PS} | ConvertTo-Json -Compress`);
  return root === undefined ? all : subtree(all, root);
}

/**
 * El árbol de `root`, como `processTree`, y además la memoria de vídeo dedicada de cada proceso, en
 * bytes (`Dedicated`): el contador «GPU Process Memory → Dedicated Usage» de Windows, sumado en todos
 * los adaptadores. Se lee por WMI, cuyos nombres no van traducidos. Todo en una sola llamada a
 * PowerShell, para no cargar el muestreo de la medida. Sin esos contadores, 0.
 */
export function processTreeWithVideo(root) {
  const { processes, gpu } = powershellJson(
    `$p = ${PROCESSES_PS}; ` +
      '$g = Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUProcessMemory -ErrorAction SilentlyContinue | Select-Object Name,DedicatedUsage; ' +
      'ConvertTo-Json -Compress -Depth 3 -InputObject @{ processes = @($p); gpu = @($g) }',
  );
  const dedicated = new Map();
  for (const g of gpu ?? []) {
    const pid = Number(/^pid_(\d+)_/.exec(g.Name)?.[1]);
    if (pid) dedicated.set(pid, (dedicated.get(pid) ?? 0) + Number(g.DedicatedUsage));
  }
  return subtree(processes, root).map((p) => ({ ...p, Dedicated: dedicated.get(p.ProcessId) ?? 0 }));
}

function subtree(all, root) {
  const chosen = all.filter((p) => p.ProcessId === root);
  const pending = [root];
  while (pending.length) {
    const pid = pending.shift();
    for (const p of all) {
      if (p.ParentProcessId === pid && !chosen.some((e) => e.ProcessId === p.ProcessId)) {
        chosen.push(p);
        pending.push(p.ProcessId);
      }
    }
  }
  return chosen;
}

/** Procesos `pdefinitive.exe` vivos en el sistema. */
export function appProcesses() {
  return processTree().filter((p) => /^pdefinitive\.exe$/i.test(p.Name));
}

/**
 * Cliente CDP mínimo (protocolo «flatten»): una conexión al navegador y mensajes por sesión. Hace
 * falta para vigilar la red del Worker desde que nace, cosa que Playwright no expone.
 */
export class CdpClient {
  static async connect(port) {
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((ok, fail) => {
      ws.onopen = ok;
      ws.onerror = () => fail(new Error('CDP: no se pudo conectar'));
    });
    return new CdpClient(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.lastId = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id === undefined) {
        for (const listener of this.listeners) listener(m.method, m.params, m.sessionId);
        return;
      }
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) p?.fail(new Error(`${p.method}: ${m.error.message}`));
      else p?.ok(m.result);
    };
  }

  send(method, params = {}, sessionId = undefined) {
    const id = ++this.lastId;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((ok, fail) => this.pending.set(id, { ok, fail, method }));
  }

  listen(listener) {
    this.listeners.push(listener);
  }

  /** Llama a `callback` con los parámetros del primer evento `method` que llegue. */
  once(method, callback) {
    const listener = (m, params) => {
      if (m !== method) return;
      this.listeners.splice(this.listeners.indexOf(listener), 1);
      callback(params);
    };
    this.listen(listener);
  }

  close() {
    this.ws.close();
  }
}

/** Espera a que WebView2 abra el puerto CDP `port` con la página de la app. */
export async function waitForCdp(timeoutMs, port) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await r.json();
      if (targets.some((o) => o.type === 'page' && APP_URL.test(o.url))) return;
    } catch {
      // aún no escucha
    }
    await sleep(500);
  }
  throw new Error(`WebView2 no abrió el puerto CDP ${port} en ${timeoutMs / 1000} s`);
}

/** Un puerto TCP libre de 127.0.0.1, elegido por el sistema. */
export function freePort() {
  return new Promise((ok, fail) => {
    const server = createServer();
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => ok(port));
    });
  });
}

/**
 * Arranca la app con `args` (el PDF, como «Abrir con»). `dataDir` es su carpeta de datos
 * (`PDEFINITIVE_DATA_DIR`): una temporal, para no tocar los recientes ni los ajustes del usuario.
 * `mode` dev usa `pnpm tauri dev`. `exe` permite medir otro build de release (comparaciones A/B).
 * `browserArgs`, argumentos de más para la WebView2 (p. ej. `--force-device-scale-factor=2`).
 * Con `cdp`, cada lanzamiento abre un puerto CDP libre distinto (`app.cdpPort`): la WebView2 de una
 * instancia anterior puede seguir viva, con su puerto, después de que salga la app.
 */
export async function launch({
  args = [],
  dataDir,
  mode = 'release',
  cdp = true,
  exe = EXE,
  browserArgs = [],
  env: extraEnv = {},
}) {
  if (mode === 'release' && !existsSync(exe)) {
    throw new Error(`No existe ${exe}: compila antes (pnpm tauri build --no-bundle, o pnpm test)`);
  }
  const env = { ...process.env, ...extraEnv, PDEFINITIVE_DATA_DIR: dataDir };
  const port = cdp ? await freePort() : null;
  const extra = [...(cdp ? [`--remote-debugging-port=${port}`] : []), ...browserArgs];
  if (extra.length) env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = extra.join(' ');
  const quoted = args.map((a) => `"${a}"`).join(' ');
  const app =
    mode === 'release'
      ? spawn(exe, args, { env, stdio: 'ignore' })
      : spawn(`pnpm tauri dev -- -- ${quoted}`, { env, cwd: ROOT, shell: true, stdio: 'ignore' });
  app.cdpPort = port;
  return app;
}

/** Conecta Playwright a la WebView2 de la app (`launch`) y devuelve su página. */
export async function connect(app, timeoutMs = 60_000) {
  await waitForCdp(timeoutMs, app.cdpPort);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${app.cdpPort}`);
  return { browser, page: await appPage(browser) };
}

/** La página de la app. El puerto de CDP responde antes de que la WebView2 tenga su página o de que
 *  esta llegue a la URL de la app: se espera, con plazo. */
export async function appPage(browser, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => APP_URL.test(p.url()));
    if (page) return page;
    if (Date.now() > end) throw new Error('no se encontró la página de la app');
    await sleep(100);
  }
}

// Pantallas (con su escala) y mover la ventana principal de un proceso, por Win32.
const WIN32 = `Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class PdWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  delegate bool EnumProc(IntPtr h, IntPtr hdc, ref RECT r, IntPtr d);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, EnumProc f, IntPtr d);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr h, ref MONITORINFO i);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr h, int type, out uint x, out uint y);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  // Posición y tamaño en píxeles físicos (sin la virtualización de DPI de PowerShell).
  public static bool Place(IntPtr h, int x, int y, int cx, int cy) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    return SetWindowPos(h, IntPtr.Zero, x, y, cx, cy, 0x14);
  }
  // Lo mismo, pero cw × ch es el área de cliente (la WebView2, sin marco ni barra de título).
  public static bool PlaceClient(IntPtr h, int x, int y, int cw, int ch) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    RECT w, c; GetWindowRect(h, out w); GetClientRect(h, out c);
    return SetWindowPos(h, IntPtr.Zero, x, y, cw + (w.R - w.L) - (c.R - c.L), ch + (w.B - w.T) - (c.B - c.T), 0x14);
  }
  public static string Monitors() {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var list = new List<string>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr h, IntPtr hdc, ref RECT r, IntPtr d) => {
      var i = new MONITORINFO(); i.cbSize = Marshal.SizeOf(i); GetMonitorInfo(h, ref i);
      uint x, y; GetDpiForMonitor(h, 0, out x, out y);
      list.Add(string.Format("{{\\"left\\":{0},\\"top\\":{1},\\"width\\":{2},\\"height\\":{3},\\"scale\\":{4}}}", i.rcWork.L, i.rcWork.T, i.rcWork.R - i.rcWork.L, i.rcWork.B - i.rcWork.T, (x / 96.0).ToString(System.Globalization.CultureInfo.InvariantCulture)));
      return true; }, IntPtr.Zero);
    return "[" + string.Join(",", list) + "]";
  }
}
'@`;

const powershell = (command) =>
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();

/** Pantallas: esquina y tamaño de su zona de trabajo (píxeles físicos) y escala (devicePixelRatio). */
export function monitors() {
  return JSON.parse(powershell(`${WIN32}\n[PdWin]::Monitors()`));
}

/** La pantalla de mayor escala (devicePixelRatio), si hay varias con escalas distintas; si no, null. */
export function sharpestMonitor() {
  const list = monitors();
  const target = list.reduce((a, b) => (b.scale > a.scale ? b : a));
  return target.scale > Math.min(...list.map((m) => m.scale)) ? target : null;
}

// Espera a que el proceso tenga ventana (hasta 30 s) y la lleva a la pantalla. SWP_NOSIZE |
// SWP_NOZORDER | SWP_NOACTIVATE: el sistema ajusta el tamaño físico al cambiar de DPI. Con `size`
// ({ width, height } en píxeles físicos del área de cliente), además la redimensiona (sin
// SWP_NOSIZE).
const moveScript = (pid, target, size) => `${WIN32}
$deadline = (Get-Date).AddSeconds(30)
do {
  $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
  $h = if ($p) { $p.MainWindowHandle } else { [IntPtr]::Zero }
  if ($h -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 20
} while ((Get-Date) -lt $deadline)
if ($h -eq [IntPtr]::Zero) { exit 1 }
${
  size
    ? `[PdWin]::PlaceClient($h, ${target.left}, ${target.top}, ${size.width}, ${size.height}) | Out-Null`
    : `[PdWin]::SetWindowPos($h, [IntPtr]::Zero, ${target.left + 40}, ${target.top + 40}, 0, 0, 0x15) | Out-Null`
}`;

/**
 * Redimensiona la ventana de la app en cuanto aparece, en la esquina de la pantalla principal, para
 * que su área de cliente mida `width` × `height` píxeles físicos (aunque no quepa en la pantalla).
 * Se resuelve con true si pudo.
 */
export function resizeWindow(pid, size) {
  const target = monitors()[0];
  const resizer = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', moveScript(pid, target, size)],
    { stdio: 'ignore', windowsHide: true },
  );
  return new Promise((r) => resizer.on('exit', (code) => r(code === 0)));
}

/**
 * Lleva la ventana de la app a la pantalla de mayor escala en cuanto aparece, antes de que cargue el
 * documento: Windows la abre en la principal, y sin esto la medida dependería de cuál sea. Se resuelve
 * con la escala de destino (null si no hay pantallas con escalas distintas o no se pudo mover).
 */
export function placeOnSharpestMonitor(pid) {
  const target = sharpestMonitor();
  if (!target) return Promise.resolve(null);
  const mover = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', moveScript(pid, target)],
    {
      stdio: 'ignore',
      windowsHide: true,
    },
  );
  return new Promise((r) => mover.on('exit', (code) => r(code === 0 ? target.scale : null)));
}

/** Lleva ya la ventana a esa pantalla (de `monitors()`), como si el usuario la arrastrara. */
export function moveToMonitor(pid, target) {
  powershell(moveScript(pid, target));
}

/** Lleva ya la ventana a la pantalla de mayor escala; devuelve su escala, o null si no hay. */
export function moveToSharpestMonitor(pid) {
  const target = sharpestMonitor();
  if (!target) return null;
  moveToMonitor(pid, target);
  return target.scale;
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0); // solo comprueba que existe
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

/** Espera a que salgan todos los procesos `pids` (un árbol capturado antes), hasta `ms`. */
export async function waitForExit(pids, ms) {
  const deadline = Date.now() + ms;
  while (pids.some(isAlive)) {
    if (Date.now() > deadline) return false;
    await sleep(100);
  }
  return true;
}

/**
 * Mata el árbol de la app, espera a que salga entero (su WebView2 sale después que la app) y devuelve
 * lo que quede vivo (debe quedar nada).
 */
export async function shutdown(app) {
  const pids = processTree(app.pid).map((p) => p.ProcessId);
  killTree(app.pid);
  await waitForExit(pids, 15_000);
  return processTree(app.pid).map((p) => p.Name);
}

/**
 * Volcado `memory-infra` de Chromium por CDP: por proceso (GPU, renderer…), los asignadores de
 * primer y segundo nivel que más ocupan, en MB. Sirve para saber qué retiene la memoria. `cdp` es
 * una sesión del navegador con `send` y `once` (la de Playwright o `CdpClient`); no se cierra.
 */
export async function memoryDump(cdp) {
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    traceConfig: {
      includedCategories: ['disabled-by-default-memory-infra'],
      excludedCategories: ['*'],
      memoryDumpConfig: { triggers: [] },
    },
  });
  const { success } = await cdp.send('Tracing.requestMemoryDump', {
    deterministic: true,
    levelOfDetail: 'detailed',
  });
  await cdp.send('Tracing.end');
  const { stream } = await done;
  let text = '';
  for (;;) {
    const chunk = await cdp.send('IO.read', { handle: stream, size: 4 * 1048576 });
    text += chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString('utf8') : chunk.data;
    if (chunk.eof) break;
  }
  await cdp.send('IO.close', { handle: stream });
  const data = JSON.parse(text);
  const events = Array.isArray(data) ? data : data.traceEvents;
  const names = new Map();
  for (const e of events) {
    if (e.ph === 'M' && e.name === 'process_name') names.set(e.pid, e.args.name);
  }
  const mb = (hex) => Math.round(parseInt(hex, 16) / 1048576);
  const byProcess = {};
  for (const e of events) {
    const allocators = e.ph === 'v' ? e.args?.dumps?.allocators : null;
    if (!allocators) continue;
    const summary = {};
    for (const [path, a] of Object.entries(allocators)) {
      const parts = path.split('/');
      if (parts.length > 2 || /^global\//.test(path)) continue;
      const size = a.attrs?.size?.value;
      if (size && mb(size) > 0) summary[path] = mb(size);
    }
    const name = `${names.get(e.pid) ?? 'process'} (${e.pid})`;
    byProcess[name] = Object.fromEntries(
      Object.entries(summary)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 14),
    );
  }
  return { ok: success, by_process: byProcess };
}
