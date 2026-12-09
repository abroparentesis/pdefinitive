/**
 * Cuándo se guarda la posición de un documento (spec 001, F-07): al dejar de desplazarse, con un
 * pequeño retardo. Al cambiar de pestaña, al cerrarla, al ocultarse la página y al cerrar la app se
 * guarda en el acto (`flush`).
 */

export const POSITION_SAVE_DELAY_MS = 500;

export interface DebouncedSaver<T> {
  /** Hay un valor nuevo: se guarda cuando pasen `delay` ms sin otro. */
  schedule(value: T): void;
  /** Guarda ya lo pendiente, si lo hay. */
  flush(): void;
  /** Olvida lo pendiente. */
  cancel(): void;
}

export function createDebouncedSaver<T>(
  save: (value: T) => void,
  delay = POSITION_SAVE_DELAY_MS,
): DebouncedSaver<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { value: T } | null = null;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending = null;
  };
  const flush = () => {
    const current = pending;
    cancel();
    if (current) save(current.value);
  };
  return {
    schedule(value) {
      pending = { value };
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    flush,
    cancel,
  };
}
