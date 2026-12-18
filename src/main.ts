import { mount } from 'svelte';
import { Engine } from './engine/engine';
import type { Platform } from './platform/platform';
import { createWebPlatform } from './platform/web';
import App from './ui/App.svelte';
import { MARK_ENGINE_READY } from './ui/marks';
import { installThemeCss } from './ui/theme/apply';
import { traceMounts } from './ui/viewer/mounts';

// El motor arranca ya: cuando llegue el primer PDF, PDFium está cargado.
const engine = new Engine();
// Guardar comprueba antes con el motor que los bytes abren (D-04).
const verify = (data: Uint8Array) => engine.verify(data);
const inTauri = '__TAURI_INTERNALS__' in window;
// Gancho de pruebas (D-03): solo con `?harness` en la URL.
const harness = new URLSearchParams(location.search).has('harness');
// Con él, los montajes de la capa de texto desde el primero (antes de montar la app).
if (harness) traceMounts();
const platform: Platform = inTauri
  ? (await import('./platform/tauri')).createTauriPlatform({ verify })
  : createWebPlatform({ verify, harness });
engine.ready.then(
  () => performance.mark(MARK_ENGINE_READY),
  () => {},
);

// Las variables de los dos temas; `App` elige cuál se ve antes de pintar nada.
installThemeCss();

mount(App, {
  target: document.getElementById('app')!,
  props: { platform, engine, harness },
});
