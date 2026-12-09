// Reporter de Playwright para diagnosticar cuelgues de la pasada (AGENTS.md, «Suite completa y
// procesos largos»). Anota con hora el inicio, el final (onEnd) y la salida (onExit): si la pasada
// termina pero el proceso no sale, se ve dónde se quedó. Poco antes de agotarse el globalTimeout, y
// otra vez al final si la pasada no termina bien (plazo agotado o interrumpida), lista los tests sin
// terminar: los empezados sin final, con su worker y cuánto llevaban, y cuántos no llegaron a
// empezar. Lo escribe en la salida y en .arnes/playwright-pendientes.txt.
// En cuanto todos los tests tienen su resultado final, lo escribe en .arnes/playwright-resultado.json:
// si Playwright no sale después (un navegador que no se cierra), la suite lo toma de ahí, lista los
// procesos que quedan y mata el árbol (tools/suite.mjs).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.arnes', 'playwright-pendientes.txt');
export const RESULT_FILE = join(ROOT, '.arnes', 'playwright-resultado.json');
const SNAPSHOT_BEFORE_MS = 5000; // antes del globalTimeout

const clock = () => new Date().toISOString().slice(11, 19);
const say = (text) => console.log(`[cuelgues] ${clock()} ${text}`);

export default class HangReporter {
  running = new Map(); // test → { start, worker }
  begun = new Set();
  finished = new Map(); // test → resultado final: 'expected', 'unexpected', 'flaky' o 'skipped'
  total = 0;
  timer = null;
  snapshot = null;

  onBegin(config, suite) {
    this.total = suite.allTests().length;
    rmSync(RESULT_FILE, { force: true });
    const limit = config.globalTimeout;
    say(`inicio: ${this.total} tests, ${config.workers} workers, globalTimeout ${limit / 1000} s`);
    // En GitHub Actions, los tests de cada navegador como anotación del job: se ve sin descargar el
    // log que WebKit corre en la CI (en local solo corren Chromium y Firefox).
    if (process.env.GITHUB_ACTIONS) {
      const perProject = suite.suites.map((p) => `${p.title} ${p.allTests().length}`).join(', ');
      console.log(`::notice title=Playwright::${this.total} tests: ${perProject}`);
    }
    if (limit > SNAPSHOT_BEFORE_MS) {
      this.timer = setTimeout(() => {
        this.snapshot = this.pending(`a ${SNAPSHOT_BEFORE_MS / 1000} s de agotar el globalTimeout`);
        this.write(this.snapshot);
      }, limit - SNAPSHOT_BEFORE_MS);
      this.timer.unref();
    }
  }

  onTestBegin(test, result) {
    this.begun.add(test);
    this.running.set(test, { start: Date.now(), worker: result.workerIndex });
  }

  onTestEnd(test, result) {
    // Un test interrumpido no ha terminado: sigue en la lista.
    if (result.status !== 'interrupted') this.running.delete(test);
    // Final: pasó, se saltó o ya no le quedan reintentos.
    const final =
      result.status !== 'interrupted' &&
      (result.status === 'passed' || result.status === 'skipped' || result.retry >= test.retries);
    if (!final) return;
    this.finished.set(test, test.outcome());
    if (this.finished.size === this.total) this.writeResult('todos los tests terminados');
  }

  /** Recuento de resultados finales y estado de la pasada, en RESULT_FILE. */
  writeResult(when) {
    const counts = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
    for (const outcome of this.finished.values()) counts[outcome] = (counts[outcome] ?? 0) + 1;
    const status = counts.unexpected > 0 ? 'failed' : 'passed';
    const summary = { at: new Date().toISOString(), when, total: this.total, ...counts, status };
    say(
      `${when}: ${counts.expected} bien, ${counts.unexpected} mal, ${counts.flaky} inestables, ` +
        `${counts.skipped} saltados (${status})`,
    );
    mkdirSync(dirname(RESULT_FILE), { recursive: true });
    writeFileSync(RESULT_FILE, JSON.stringify(summary));
  }

  onEnd(result) {
    clearTimeout(this.timer);
    say(`fin de la pasada: ${result.status} en ${Math.round(result.duration / 1000)} s`);
    if (result.status === 'timedout' || result.status === 'interrupted') {
      const now = this.pending(`al terminar (${result.status})`);
      this.write(this.snapshot ? `${this.snapshot}\n${now}` : now);
    }
  }

  onExit() {
    say('salida: workers y webServer cerrados');
  }

  printsToStdio() {
    return false; // solo unas líneas; el reporter `list` sigue con lo suyo
  }

  pending(when) {
    const lines = [`Tests sin terminar ${when}:`];
    for (const [test, { start, worker }] of this.running) {
      const where = `${relative(ROOT, test.location.file)}:${test.location.line}`;
      const project = test.parent.project()?.name ?? '?';
      const seconds = Math.round((Date.now() - start) / 1000);
      lines.push(`  [${project}] ${where} › ${test.title} (worker ${worker}, ${seconds} s)`);
    }
    if (this.running.size === 0) lines.push('  ninguno empezado sin terminar');
    lines.push(`  sin empezar: ${this.total - this.begun.size} de ${this.total}`);
    return lines.join('\n');
  }

  write(text) {
    console.log(`[cuelgues] ${clock()}\n${text}`);
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, `${new Date().toISOString()}\n${text}\n`);
  }
}
