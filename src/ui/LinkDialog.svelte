<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from './i18n/i18n.svelte';

  let {
    url,
    desktop,
    onopen,
    oncancel,
  }: {
    /** La dirección completa, ya comprobada y normalizada (`externalUrl`). */
    url: string;
    desktop: boolean;
    onopen: () => void;
    oncancel: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let cancelButton: HTMLButtonElement;

  onMount(() => {
    dialog.showModal();
    // El foco empieza en Cancelar: Enter sin mirar no saca de la app.
    cancelButton.focus();
  });

  /** Foco atrapado: el tabulador da la vuelta dentro del diálogo. Esc cancela. */
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      oncancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button'));
    const i = focusable.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey ? (i <= 0 ? focusable.length - 1 : i - 1) : (i + 1) % focusable.length;
    event.preventDefault();
    focusable[next]?.focus();
  }
</script>

<dialog
  bind:this={dialog}
  role="alertdialog"
  aria-labelledby="link-title"
  aria-describedby="link-where link-url"
  onkeydown={onKeyDown}
  oncancel={(e) => {
    e.preventDefault();
    oncancel();
  }}
>
  <h2 id="link-title">{t('link.title')}</h2>
  <p id="link-where">{t(desktop ? 'link.desktop' : 'link.web')}</p>
  <!-- La dirección entera, sin recortar: hay que ver adónde lleva (spec, F-03). -->
  <p id="link-url" class="url">{url}</p>
  <div class="actions">
    <button type="button" bind:this={cancelButton} onclick={oncancel}>{t('link.cancel')}</button>
    <button type="button" class="primary" onclick={onopen}>{t('link.open')}</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(30rem, calc(100vw - 2rem));
    padding: 1.25rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 40%);
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.05rem;
  }
  p {
    margin: 0 0 0.75rem;
  }
  .url {
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--reading);
    font-family: ui-monospace, monospace;
    overflow-wrap: anywhere;
    user-select: all;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }
</style>
