/**
 * Búsqueda de una pestaña (F-04, F-06: cada pestaña conserva la suya) y su recorrido por tramos.
 */
import { EngineError, type DocumentId, type SearchMatch } from '../../engine/engine';
import { chunkOrder, firstFrom, mergeMatches } from './search';

/** Lo que la búsqueda necesita del motor. */
export interface Searcher {
  search(
    id: DocumentId,
    query: string,
    from: number,
    to: number,
    signal?: AbortSignal,
  ): Promise<SearchMatch[]>;
}

export class TabSearch {
  query = $state('');
  /** Coincidencias encontradas hasta ahora, en orden de documento. Sin proxy: pueden ser miles. */
  matches = $state.raw<SearchMatch[]>([]);
  /** La actual (desde 0), o -1. */
  current = $state(-1);
  /** Ya se recorrió todo el documento. */
  done = $state(false);
  private run: AbortController | null = null;

  /** Cancela la búsqueda en curso y empieza otra con `query` (vacía: ninguna). */
  reset(query = ''): void {
    this.run?.abort();
    this.run = null;
    this.query = query;
    this.matches = [];
    this.current = -1;
    this.done = query.trim() === '';
  }

  /** Cancela la búsqueda en curso sin borrar lo encontrado (el motor cayó). */
  stop(): void {
    this.run?.abort();
    this.run = null;
  }

  get running(): boolean {
    return this.run !== null;
  }

  /**
   * Busca `query` por tramos desde la página `start`, con vuelta (tasks.md, «Búsqueda sin acentos»).
   * La primera coincidencia encontrada pasa a ser la actual y se lleva a la vista con `reveal`; las de
   * antes de `start`, que llegan al final, no la cambian.
   */
  async start(
    engine: Searcher,
    id: DocumentId,
    query: string,
    pageCount: number,
    start: number,
    reveal: (match: SearchMatch) => void,
  ): Promise<void> {
    this.reset(query);
    if (this.done) return;
    const controller = new AbortController();
    this.run = controller;
    for (const [from, to] of chunkOrder(start, pageCount)) {
      let found: SearchMatch[];
      try {
        found = await engine.search(id, query, from, to, controller.signal);
      } catch (error) {
        // Cancelada (otro texto, Esc, pestaña cerrada) o el motor cayó: se queda lo que hubiera.
        if (!(error instanceof EngineError)) console.error(error);
        if (this.run === controller) this.run = null;
        return;
      }
      if (controller.signal.aborted) return;
      if (found.length === 0) continue;
      const before = this.current >= 0 ? this.matches[this.current] : null;
      this.matches = mergeMatches(this.matches, found);
      if (!before) {
        this.current = firstFrom(this.matches, start);
        reveal(this.matches[this.current]);
      } else if (found[0].page < before.page) this.current += found.length;
    }
    this.run = null;
    this.done = true;
  }
}
