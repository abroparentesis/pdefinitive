/**
 * Búferes de píxeles que la interfaz devuelve tras pintarlos (ADR-007). Se reutilizan para la
 * siguiente página del mismo tamaño: sin ellos, cada página deja 4–31 MB al recolector y la memoria
 * del renderizador sube en dientes de sierra al recorrer un PDF grande.
 *
 * Guardan como mucho lo que ocupan dos páginas a la escala actual (el tamaño del último pintado a
 * resolución completa, por dos), no un número fijo de búferes: con escala 2, cuatro búferes de una
 * Carta a 150 % son 124 MB.
 *
 * En reposo (la vista lleva REST_MS sin desplazarse, como en la política de resolución) no guardan
 * nada: sueltan los que tienen y los que les devuelvan hasta que la vista vuelva a moverse. Al volver
 * a pintar, cada página tiene su búfer nuevo (decisión del mantenedor, cierre de H1: RNF-03).
 */
export class SpareBuffers {
  private buffers: ArrayBuffer[] = [];
  private limit = 0;
  private resting = false;

  /** Bytes guardados ahora. */
  get bytes(): number {
    return this.buffers.reduce((sum, b) => sum + b.byteLength, 0);
  }

  /**
   * Un búfer de `bytes`: uno devuelto del mismo tamaño o uno nuevo. Un pintado a resolución completa
   * (`full`) fija el límite en dos páginas como esa.
   */
  take(bytes: number, full: boolean): ArrayBuffer {
    if (full) {
      this.limit = 2 * bytes;
      this.trim();
    }
    const i = this.buffers.findIndex((b) => b.byteLength === bytes);
    return i >= 0 ? this.buffers.splice(i, 1)[0] : new ArrayBuffer(bytes);
  }

  /** Guarda un búfer devuelto; si no cabe, suelta los más antiguos. */
  give(buffer: ArrayBuffer): void {
    if (buffer.byteLength === 0) return; // separado: no sirve
    if (this.resting) return release(buffer);
    this.buffers.push(buffer);
    this.trim();
  }

  /** La vista en reposo (true) o desplazándose otra vez (false). En reposo, suelta todos. */
  rest(resting: boolean): void {
    this.resting = resting;
    if (resting) this.buffers.splice(0).forEach(release);
  }

  /**
   * Suelta los que no caben. Ya, no al recolector: al parar la vista puede no pasar ninguno en todo el
   * reposo, y una página de más se quedaba ocupando memoria (RNF-03, medido el 2026-12-16).
   */
  private trim(): void {
    let total = this.bytes;
    while (total > this.limit && this.buffers.length > 0) {
      const oldest = this.buffers.shift()!;
      total -= oldest.byteLength;
      release(oldest);
    }
  }
}

/**
 * Suelta un búfer ya, sin esperar al recolector: separarlo (`transfer(0)`) libera su memoria al
 * momento. Sin `transfer` (navegadores antiguos), queda para el recolector.
 */
function release(buffer: ArrayBuffer): void {
  (buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer }).transfer?.(0);
}
