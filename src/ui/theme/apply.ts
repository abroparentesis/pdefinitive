/**
 * Pone en marcha el tema: las variables CSS de `tokens.ts` y el atributo `data-theme` de `<html>`.
 * Con «Sistema» (el de por defecto), el tema sigue a `prefers-color-scheme` mientras dure.
 */
import type { ThemeSetting } from '../../platform/appdata';
import { themeCss } from './tokens';

export function installThemeCss(): void {
  const style = document.createElement('style');
  style.id = 'pdefinitive-theme';
  style.textContent = themeCss();
  document.head.append(style);
}

/** Aplica el tema elegido. Devuelve la función que deja de seguir al sistema. */
export function applyTheme(setting: ThemeSetting): () => void {
  const media = matchMedia('(prefers-color-scheme: dark)');
  const update = () => {
    const dark = setting === 'dark' || (setting === 'system' && media.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };
  update();
  if (setting !== 'system') return () => {};
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}
