// Referencia de memoria (RNF-03): el visor de PDF de Edge con el mismo PDF, la misma vista y la misma
// escala que `measure-desktop.mjs`, y el recorrido más parecido. Solo Windows.
//   node tools/measure-edge.mjs [--scale N] [--window ANCHOxALTO] [--zoom PORCENTAJE] [--pages N]
//                               [--pdf RUTA] [--dump] [--output .arnes/edge.json]
// - Edge (msedge.exe) con un --user-data-dir propio en un temporal, en ventana de aplicación (--app:
//   sin pestañas ni barra de direcciones, como la ventana de la app), sin sincronización y sin
//   desplazamiento suave. Con --scale, --force-device-scale-factor.
// - --window: la vista (innerWidth × innerHeight × devicePixelRatio) en píxeles de dispositivo, la
//   misma que la de la app en esa configuración, aunque no quepa en la pantalla; la ventana se
//   agranda lo que ocupe la barra de título de Edge. Se comprueba con una captura de la vista.
// - --zoom: el zum del visor de Edge (`#zoom=` en la URL; 100 % = 4/3 px CSS por punto), el mismo
//   tamaño de página que ajustar al ancho en la app.
// - Recorrido: abierto, tres recorridos (ida, vuelta e ida) con la rueda por CDP, 0,9 pantallas por
//   paso, como measure-desktop, hasta la página --pages (o hasta el final) y de vuelta a la primera;
//   la página actual se lee del campo de número de página del visor. Reposo a 20 s y 60 s del último
//   paso.
// - Memoria: Private Bytes del árbol de procesos de Edge, por tipo de proceso (--type; las extensiones
//   aparte), al abrir, cada 2 s durante los recorridos y en reposo. Con --dump, los asignadores de
//   Chromium a 60 s de reposo.
// Una copia del PDF en un temporal: nunca se abre el de corpus/.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CdpClient, ROOT, memoryDump, sleep } from './cdp.mjs';
import { killTree } from './with-timeout.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const PORT = 9334;
const EDGE = [
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find(existsSync);
const pdfSource = resolve(option('--pdf', join(ROOT, 'corpus', 'derivado', 'pdf-cervantes-mil-paginas.pdf')));
const output = resolve(ROOT, option('--output', '.arnes/edge.json'));
const scale = option('--scale');
const view = option('--window')?.split('x').map(Number);
const zoom = option('--zoom');
const pagesLimit = option('--pages') ? Number(option('--pages')) : null;

if (process.platform !== 'win32') throw new Error('measure-edge solo funciona en Windows');
if (!EDGE) throw new Error('No se encontró msedge.exe');
if (!existsSync(pdfSource)) throw new Error(`No existe el PDF ${pdfSource}`);

/** Árbol de procesos de `root` con su memoria privada, sin bloquear (el recorrido sigue mientras). */
function processTreeAsync(root) {
  const command =
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,PrivatePageCount,@{n='CommandLine';e={if ($_.Name -eq 'msedge.exe') { $_.CommandLine } else { $null }}} | ConvertTo-Json -Compress";
  return new Promise((ok, fail) =>
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return fail(error);
        // eslint-disable-next-line no-control-regex
        const all = JSON.parse(stdout.replace(/[\u0000-\u001f]/g, ' '));
        const chosen = all.filter((p) => p.ProcessId === root);
        for (let i = 0; i < chosen.length; i++) {
          for (const p of all) if (p.ParentProcessId === chosen[i].ProcessId) chosen.push(p);
        }
        ok(chosen);
      },
    ),
  );
}

/**
 * Agranda la ventana visible más grande del proceso `pid` hasta un área de cliente `[ancho, alto]`
 * en píxeles físicos, aunque no quepa en la pantalla (SWP_NOSENDCHANGING | SWP_NOZORDER |
 * SWP_NOACTIVATE). Devuelve el área de cliente que queda.
 */
function growWindow(pid, [width, height]) {
  const script = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class PdGrow {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
  public static string Grow(uint pid, int cw, int ch) {
    IntPtr best = IntPtr.Zero; long area = 0;
    EnumWindows((h, p) => { uint q; R r; GetWindowThreadProcessId(h, out q);
      if (q == pid && IsWindowVisible(h) && GetWindowRect(h, out r) && (long)(r.Rt - r.L) * (r.B - r.T) > area) {
        area = (long)(r.Rt - r.L) * (r.B - r.T); best = h; }
      return true; }, IntPtr.Zero);
    if (best == IntPtr.Zero) throw new Exception("Edge sin ventana visible");
    R w, c; GetWindowRect(best, out w); GetClientRect(best, out c);
    SetWindowPos(best, IntPtr.Zero, 0, 0, cw + (w.Rt - w.L) - c.Rt, ch + (w.B - w.T) - c.B, 0x414);
    GetClientRect(best, out c);
    return c.Rt + "x" + c.B;
  }
}
'@
[PdGrow]::Grow(${pid}, ${width}, ${height})`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return out.trim().split('x').map(Number);
}

/** Private Bytes del árbol de Edge, en MB, por tipo de proceso. */
async function memory(root) {
  const processes = await processTreeAsync(root);
  const mb = (bytes) => Math.round(bytes / 1048576);
  const breakdown = {};
  for (const p of processes) {
    const line = p.CommandLine ?? '';
    const type = /--extension-process/.test(line)
      ? 'extension'
      : p.Name === 'msedge.exe'
        ? (/--type=([\w-]+)/.exec(line)?.[1] ?? 'browser')
        : p.Name;
    breakdown[type] = (breakdown[type] ?? 0) + mb(Number(p.PrivatePageCount));
  }
  const total = processes.reduce((s, p) => s + Number(p.PrivatePageCount), 0);
  return { mb: mb(total), processes: processes.length, breakdown };
}

const dir = mkdtempSync(join(tmpdir(), 'pdefinitive-edge-'));
const pdf = join(dir, 'documento.pdf');
copyFileSync(pdfSource, pdf);
const edge = spawn(
  EDGE,
  [
    `--user-data-dir=${join(dir, 'perfil')}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--disable-smooth-scrolling',
    `--remote-debugging-port=${PORT}`,
    ...(scale ? [`--force-device-scale-factor=${scale}`] : []),
    `--app=${pathToFileURL(pdf).href}${zoom ? `#zoom=${zoom}` : ''}`,
  ],
  { stdio: 'ignore' },
);

const result = { edge: EDGE, pdf: pdfSource, scale: scale ? Number(scale) : null, zoom, pages: pagesLimit };
let cdp;
try {
  for (let i = 0; i < 120 && !cdp; i++) {
    try {
      cdp = await CdpClient.connect(PORT);
    } catch {
      await sleep(500);
    }
  }
  if (!cdp) throw new Error(`Edge no abrió el puerto CDP ${PORT}`);
  // La página del PDF (la vista) y el visor (el webview de la extensión de PDF, con su campo de página).
  const sessions = {};
  for (let i = 0; i < 60 && !(sessions.page && sessions.viewer); i++) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    for (const [name, type] of [
      ['page', 'page'],
      ['viewer', 'webview'],
    ]) {
      const t = targetInfos.find((x) => x.type === type && /\.pdf|edge_pdf/.test(x.url));
      if (t && !sessions[name])
        sessions[name] = (
          await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true })
        ).sessionId;
    }
    if (!(sessions.page && sessions.viewer)) await sleep(500);
  }
  if (!sessions.viewer) throw new Error('no apareció el visor de PDF de Edge');
  // Cada llamada CDP con plazo: si el visor deja de responder, el error dice dónde.
  const send = (method, params, session) =>
    Promise.race([
      cdp.send(method, params, session),
      sleep(20_000).then(() => {
        throw new Error(`${method} sin respuesta en 20 s`);
      }),
    ]);
  const evaluate = async (session, expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true }, session)).result.value;
  const state = () =>
    evaluate(
      sessions.viewer,
      `(() => {
        const texts = [...document.querySelectorAll('*')].filter((e) => e.childElementCount === 0).map((e) => e.textContent.trim());
        return { page: Number(document.querySelector('#pageselector')?.value ?? 0), total: Number(/\\d+/.exec(texts.find((t) => /^(\\/|de|of)\\s*\\d+$/.test(t)) ?? '')?.[0] ?? 0) };
      })()`,
    );
  for (let i = 0; i < 120 && !(await state())?.total; i++) await sleep(500);
  const viewNow = () => evaluate(sessions.page, '({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })');

  // La vista, del tamaño pedido: primero el área de cliente, y luego lo que ocupe la barra de título.
  // Por CDP, en la ventana de la página (en píxeles de pantalla independientes, los CSS de la vista),
  // aunque no quepa en la pantalla; dos pasadas, por lo que redondee Edge.
  if (view) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const pageTarget = targetInfos.find((x) => x.type === 'page' && /\.pdf/.test(x.url));
    const { windowId } = await cdp.send('Browser.getWindowForTarget', { targetId: pageTarget.targetId });
    for (let i = 0; i < 2; i++) {
      const { bounds } = await cdp.send('Browser.getWindowBounds', { windowId });
      const v = await viewNow();
      const width = bounds.width + Math.round(view[0] / v.dpr) - v.w;
      const height = bounds.height + Math.round(view[1] / v.dpr) - v.h;
      if (width === bounds.width && height === bounds.height) break;
      await cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: { left: 0, top: 0, width, height, windowState: 'normal' },
      });
      await sleep(1000);
    }
  }
  await sleep(3000);
  // Edge (Chromium) recorta su ventana a la pantalla, también por CDP. Si la vista no cabe, la
  // ventana se agranda con SetWindowPos y SWP_NOSENDCHANGING (sin WM_WINDOWPOSCHANGING ni
  // WM_GETMINMAXINFO, donde se recorta), corrigiendo el área de cliente hasta que la vista mida lo
  // pedido. Con --force-device-scale-factor distinto del de la pantalla, Edge no reparte el área de
  // cliente por esa escala: se ajusta midiendo la vista, no calculando.
  const fits = (x) => Math.round(x.w * x.dpr) === view[0] && Math.round(x.h * x.dpr) === view[1];
  if (view && !fits(await viewNow())) {
    let client = [view[0], view[1]];
    for (let i = 0; i < 3; i++) {
      const got = growWindow(edge.pid, client);
      await sleep(2500);
      const x = await viewNow();
      if (fits(x)) break;
      const k = got[0] / x.w; // píxeles de cliente por px CSS
      client = [Math.round((view[0] / x.dpr) * k), got[1] + Math.round((view[1] / x.dpr - x.h) * k)];
    }
    result.window_client = client.join('x');
  }
  const v = await viewNow();
  Object.assign(result, { dpr: v.dpr, view: `${v.w}x${v.h}`, total_pages: (await state()).total });
  // Lo que pinta de verdad: la captura de la vista, en píxeles (cabecera del PNG).
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessions.page);
  const png = Buffer.from(data, 'base64');
  result.view_device = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
  if (view && result.view_device !== `${view[0]}x${view[1]}`) {
    result.view_requested = `${view[0]}x${view[1]}`;
    console.log(
      `Aviso: vista de ${result.view_device} px de dispositivo en lugar de ${result.view_requested}.`,
    );
  }

  let segment = 'open';
  const samples = [];
  const start = Date.now();
  const sample = async () => {
    const s = { segment, s: Math.round((Date.now() - start) / 1000), ...(await memory(edge.pid)) };
    samples.push(s);
    return s;
  };
  result.memory_open = await sample();
  let sampling = false;
  const sampler = setInterval(() => {
    if (sampling) return;
    sampling = true;
    sample().finally(() => (sampling = false));
  }, 2000);

  // Un recorrido: pasos de rueda de 0,9 pantallas en el centro de la vista hasta la página límite (ida)
  // o hasta la primera y el principio (vuelta).
  const step = Math.round(0.9 * v.h);
  const wheel = (dy) =>
    send(
      'Input.dispatchMouseEvent',
      { type: 'mouseWheel', x: Math.round(v.w / 2), y: Math.round(v.h / 2), deltaX: 0, deltaY: dy },
      sessions.page,
    );
  const passes = [];
  for (const direction of ['down', 'up', 'down']) {
    segment = `pass${passes.length + 1}`;
    const t0 = Date.now();
    let steps = 0;
    let current = await state();
    const target = direction === 'down' ? Math.min(pagesLimit ?? current.total, current.total) : 1;
    let lastPage = current.page;
    let stalled = 0;
    while (direction === 'down' ? current.page < target : current.page > target) {
      await wheel(direction === 'down' ? step : -step);
      steps++;
      if (steps % 4 !== 0) continue;
      current = await state();
      if (steps % 200 === 0) console.log(`  paso ${steps}: página ${current.page}`);
      // Atascado: la página no cambia en 400 pasos (unas 100 pantallas).
      stalled = current.page === lastPage ? stalled + 4 : 0;
      lastPage = current.page;
      if (stalled >= 400) throw new Error(`el recorrido no avanza: página ${current.page}, ${steps} pasos`);
    }
    if (direction === 'up') for (let i = 0; i < 5; i++) await wheel(-step); // hasta el principio
    const seconds = (Date.now() - t0) / 1000;
    passes.push({ direction, steps, last_page: (await state()).page, seconds, end: Date.now() });
    console.log(
      `recorrido ${passes.length}: hasta la ${passes.at(-1).last_page}, ${steps} pasos en ${seconds} s`,
    );
    await sleep(1500);
    result[`memory_after_pass${passes.length}`] = await sample();
  }
  segment = 'rest';
  const lastEnd = passes.at(-1).end;
  const waitUntil = (s) => sleep(Math.max(0, lastEnd + s * 1000 - Date.now()));
  await waitUntil(20);
  result.memory_rest_20s = await sample();
  await waitUntil(60);
  result.memory_rest_60s = await sample();
  clearInterval(sampler);
  if (args.includes('--dump')) result.dump_rest_60s = await memoryDump(cdp);

  const peak = (...segments) =>
    samples.filter((m) => segments.includes(m.segment)).reduce((a, b) => (b.mb > a.mb ? b : a));
  result.scroll = passes.map(({ end: _end, ...rest }) => rest);
  result.memory_peak_pass = passes.map((_, i) => peak(`pass${i + 1}`));
  result.memory_peak = peak('open', 'pass1', 'pass2', 'pass3', 'rest');
  result.curve_s_segment_total_gpu = samples.map((m) => [
    m.s,
    m.segment,
    m.mb,
    m.breakdown['gpu-process'] ?? 0,
  ]);
} finally {
  cdp?.close();
  killTree(edge.pid);
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2));
  console.log(`Detalle: ${output}`);
}
if (result.memory_peak) {
  const r = result;
  const fmt = (m) =>
    Object.entries(m.breakdown)
      .sort((a, b) => b[1] - a[1])
      .map(([k, mb]) => `${k} ${mb}`)
      .join(', ');
  console.log(
    `Edge (MB; devicePixelRatio ${r.dpr}, vista ${r.view}, zum ${zoom ?? 'por defecto'}): abierto ${r.memory_open.mb} · ` +
      `picos ${r.memory_peak_pass.map((m) => m.mb).join(' / ')} · reposo 20 s ${r.memory_rest_20s.mb} · ` +
      `reposo 60 s ${r.memory_rest_60s.mb} · GPU en el pico ${r.memory_peak.breakdown['gpu-process'] ?? '-'}`,
  );
  console.log(`  en el pico: ${fmt(r.memory_peak)}`);
  console.log(`  en reposo a 60 s: ${fmt(r.memory_rest_60s)}`);
  for (const [i, p] of r.scroll.entries()) {
    console.log(
      `  recorrido ${i + 1} (${p.direction === 'down' ? 'ida' : 'vuelta'}): hasta la ${p.last_page} de ${r.total_pages}, ${p.steps} pasos, ${p.seconds} s`,
    );
  }
}
