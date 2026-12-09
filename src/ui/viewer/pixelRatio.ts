/**
 * devicePixelRatio y sus cambios (CA4): cambia al llevar la ventana a otra pantalla, al cambiar la
 * escala de Windows o con el zum del navegador. Las páginas se vuelven a pintar a la nueva escala.
 */

export function currentPixelRatio(): number {
  const ratio = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/** Llama a `onChange` con el nuevo valor cada vez que cambia. Devuelve la función que deja de vigilar. */
export function watchPixelRatio(onChange: (ratio: number) => void): () => void {
  let query: MediaQueryList | undefined;
  // La consulta solo avisa al dejar de cumplirse su valor: tras cada cambio se vigila el nuevo.
  const listen = () => {
    query = matchMedia(`(resolution: ${currentPixelRatio()}dppx)`);
    query.addEventListener('change', changed, { once: true });
  };
  const changed = () => {
    listen();
    onChange(currentPixelRatio());
  };
  listen();
  return () => query?.removeEventListener('change', changed);
}
