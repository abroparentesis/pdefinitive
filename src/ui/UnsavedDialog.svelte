<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from './i18n/i18n.svelte';

  /**
   * Cerrar con cambios sin guardar (spec 002, F-11 y «Aspecto»): «¿Guardar los cambios de <nombre>?»,
   * con Guardar (principal), No guardar y Cancelar. Esc cancela.
   */
  let {
    name,
    onsave,
    ondiscard,
    oncancel,
  }: {
    name: string;
    onsave: () => void;
    ondiscard: () => void;
    oncancel: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let saveButton: HTMLButtonElement;

  onMount(() => {
    dialog.showModal();
    saveButton.focus();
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
  aria-labelledby="unsaved-title"
  aria-describedby="unsaved-text"
  onkeydown={onKeyDown}
  oncancel={(e) => {
    e.preventDefault();
    oncancel();
  }}
>
  <h2 id="unsaved-title">{t('unsaved.title', { name })}</h2>
  <p id="unsaved-text">{t('unsaved.text')}</p>
  <div class="actions">
    <button type="button" class="primary" bind:this={saveButton} onclick={onsave}>{t('unsaved.save')}</button>
    <button type="button" onclick={ondiscard}>{t('unsaved.discard')}</button>
    <button type="button" onclick={oncancel}>{t('unsaved.cancel')}</button>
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
    overflow-wrap: anywhere;
  }
  p {
    margin: 0 0 0.75rem;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }
</style>
