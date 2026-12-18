// `pnpm test:memoria` (solo Windows; tasks.md, «Suite y medida»): la fase de rendimiento de
// measure-desktop.mjs sobre el build de release, con las mismas reglas en todas las configuraciones
// (RNF-03 y la resolución de cada página), las dos con la GPU integrada (--gpu low-power): RNF-03 se
// mide con ella (brief.md; decisión del mantenedor, 2026-12-08). Con una GPU dedicada, Windows suma
// a los Private Bytes memoria de la tarjeta y la cifra no es comparable. Si el PC no tiene integrada,
// se mide con la única que haya y el resumen lo dice (la GPU usada tiene memoria de vídeo dedicada).
//   - pc: la pantalla del PC, donde Windows abra la ventana;
//   - alta-densidad: WebView2 a escala 2 y 1.440 × 900 px CSS (2.880 × 1.800 de dispositivo, aunque
//     no quepa en la pantalla). Representa Windows con pantallas 4K o al 200 %, no el Mac (WKWebView),
//     que aquí no se puede medir. Con las páginas invertidas y la búsqueda «que» (resaltados en casi
//     todas): el modo noche y la búsqueda no pueden subir su reposo por encima de 370 MB (decisión del
//     mantenedor, 2026-12-08).
// Cada recorrido llega hasta la página 200 del PDF de 1.005 páginas. Cada configuración con plazo (y su
// salida entera en .arnes/memoria-<nombre>.log), sin pasar entre todas de 10 min.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWithTimeout } from './with-timeout.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_SECONDS = 600;
const PAGES = ['--pages', '200'];
const HIGH_DENSITY = ['--scale', '2', '--window', '2880x1800', ...PAGES, '--night-search', 'que'];

/** Las GPU físicas del PC (adaptadores PCI: deja fuera el adaptador básico y los de escritorio remoto). */
function physicalGpus() {
  const out = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "Get-CimInstance Win32_VideoController | Where-Object { $_.PNPDeviceID -like 'PCI\\*' } | " +
        'Select-Object -ExpandProperty Name',
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

if (process.platform !== 'win32') throw new Error('test:memoria solo funciona en Windows (WebView2)');
const gpus = physicalGpus();
// Con una sola GPU, --gpu low-power deja la que hay.
const INTEGRATED = ['--gpu', 'low-power'];
const CONFIGS = [
  { name: 'pc', seconds: 240, args: [...PAGES, ...INTEGRATED] },
  { name: 'alta-densidad', seconds: 240, args: [...HIGH_DENSITY, ...INTEGRATED], maxRestMb: 370 },
];

console.log(
  `GPU del PC: ${gpus.join(', ') || '(ninguna PCI)'}; ` +
    (gpus.length > 1 ? 'se mide con la integrada (--gpu low-power)' : 'se mide con la única que hay'),
);
const start = Date.now();
const rows = [];
let failed = false;
for (const config of CONFIGS) {
  const json = join('.arnes', `memoria-${config.name}.json`);
  const log = join('.arnes', `memoria-${config.name}.log`);
  // Plazo propio, sin pasar del total de 10 min.
  const left = Math.floor((start + MAX_SECONDS * 1000 - Date.now()) / 1000);
  const seconds = Math.max(30, Math.min(config.seconds, left));
  console.log(`▶ ${config.name} (plazo ${seconds} s) → ${log}`);
  const t0 = Date.now();
  const { code, timedOut } = await runWithTimeout({
    seconds,
    command: [
      'node',
      'tools/measure-desktop.mjs',
      '--phase',
      'performance',
      '--output',
      json,
      ...config.args,
    ],
    output: log,
    cwd: ROOT,
  });
  const s = Math.round((Date.now() - t0) / 1000);
  // La salida de measure-desktop es solo su resumen (o el error).
  console.log(readFileSync(join(ROOT, log), 'utf8').trimEnd().replace(/^/gm, '  '));
  const verdict =
    code === 0
      ? 'OK'
      : timedOut
        ? 'PLAZO AGOTADO'
        : code === 3
          ? 'NO VÁLIDA (cambió la pantalla: hay que repetirla)'
          : `FALLO (${code})`;
  console.log(`  ${verdict} en ${s} s`);
  failed ||= code !== 0;
  const perf = existsSync(join(ROOT, json))
    ? JSON.parse(readFileSync(join(ROOT, json), 'utf8')).performance
    : null;
  rows.push({ name: config.name, s, perf: perf?.rnf03 ? perf : null, maxRestMb: config.maxRestMb });
}

// Una tabla para el reporte: memoria en MB; cuadros de más de 50 ms y tiempo hasta verse nítido al
// parar, por recorrido.
const total = Math.round((Date.now() - start) / 1000);
console.log(`\nResumen (${total} s):`);
for (const { name, s, perf } of rows) {
  if (!perf) {
    console.log(`  ${name}: sin medida (${s} s)`);
    continue;
  }
  const r = perf.rnf03;
  const atRest = perf.resolution_at_rest;
  console.log(
    `  ${name} (${s} s; GPU ${perf.gpu.adapter} (${perf.gpu.skia}), devicePixelRatio ${perf.dpr}, ` +
      `vista ${perf.view}): abierto ${perf.memory_open.mb} · ` +
      `pico 1 ${r.peak_pass_mb[0]} · reposo 1 a 20 s ${perf.memory_rest1_20s.mb} y 60 s ${r.rest1_60s_mb} · ` +
      `picos 2 y 3 ${r.peak_pass_mb.slice(1).join(' / ')} · reposo final a 20 s ${perf.memory_rest_20s.mb} y ` +
      `60 s ${r.rest_60s_mb} (${r.rest_growth >= 0 ? '+' : ''}${Math.round(r.rest_growth * 100)} %) · ` +
      `GPU en el pico ${perf.memory_peak.breakdown['gpu-process'] ?? '-'} · ` +
      `páginas en el DOM ≤ ${Math.max(...perf.scroll.map((p) => p.max))} · ` +
      `a resolución completa en reposo ${atRest.full} (visibles ${atRest.visible}) · ` +
      `cuadros > 50 ms ${perf.scroll.map((p) => p.frames_over_50ms).join(' / ')} · ` +
      `nítido al parar ${perf.resolution.sharp_after_stop_ms.join(' / ')} ms`,
  );
  // Diagnóstico: Private Bytes / vídeo dedicada / diferencia (measure-desktop, `memory`).
  const c = (m) => m.join(' / ');
  console.log(
    `    diagnóstico (Private Bytes / vídeo dedicada / diferencia): picos ${r.columns.peak_pass.map(c).join(' · ')} · ` +
      `reposo 1 ${c(r.columns.rest1_60s[0])} · reposo final ${c(r.columns.rest_60s[0])}`,
  );
  // Una GPU con memoria de vídeo dedicada no es la integrada: el PC no tiene (o Windows no la dio).
  if (perf.memory_rest_60s.video_mb > 0) {
    console.log(
      `    AVISO: medido con una GPU dedicada (${perf.gpu.adapter}, ${perf.memory_rest_60s.video_mb} MB de vídeo ` +
        'dedicada en reposo): Windows suma memoria de la tarjeta y la cifra de RNF-03 no es comparable',
    );
  }
}
for (const { name, perf, maxRestMb } of rows) {
  const rest = perf?.rnf03?.rest_60s_mb;
  if (maxRestMb && rest > maxRestMb) {
    console.error(`FALLO: ${name}, reposo final a 60 s de ${rest} MB (máximo ${maxRestMb})`);
    failed = true;
  }
}
if (total > MAX_SECONDS) {
  console.error(`FALLO: test:memoria tardó ${total} s (máximo ${MAX_SECONDS})`);
  failed = true;
}
process.exitCode = failed ? 1 : 0;
