<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { t } from './i18n/i18n.svelte';

  let {
    count,
    current,
    ongo,
    oncancel,
  }: {
    /** Páginas del documento: se admite de 1 a `count` (spec, F-02). */
    count: number;
    /** Página actual (desde 1): el valor de partida, seleccionado. */
    current: number;
    /** Página elegida, desde 0. */
    ongo: (index: number) => void;
    oncancel: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let field: HTMLInputElement;
  // Solo el valor de partida: no sigue a la página actual mientras el diálogo está abierto.
  let value = $state(untrack(() => String(current)));
  let wrong = $state(false);

  onMount(() => {
    dialog.showModal();
    field.focus();
    field.select();
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const text = value.trim();
    const n = /^\d+$/.test(text) ? Number(text) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > count) {
      // Fuera de rango: lo dice y la vista no se mueve.
      wrong = true;
      field.focus();
      field.select();
      return;
    }
    ongo(n - 1);
  }

  /** Foco atrapado: el tabulador da la vuelta dentro del diálogo. Esc cancela. */
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      oncancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('input, button:not([disabled])'));
    const i = focusable.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey ? (i <= 0 ? focusable.length - 1 : i - 1) : (i + 1) % focusable.length;
    event.preventDefault();
    focusable[next]?.focus();
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="goto-title"
  onkeydown={onKeyDown}
  oncancel={(e) => {
    e.preventDefault();
    oncancel();
  }}
>
  <form onsubmit={submit}>
    <h2 id="goto-title">{t('goto.title')}</h2>
    <label for="goto-field">{t('goto.label')}</label>
    <div class="row">
      <input
        id="goto-field"
        type="text"
        inputmode="numeric"
        autocomplete="off"
        bind:this={field}
        bind:value
        aria-invalid={wrong}
        aria-describedby={wrong ? 'goto-wrong' : 'goto-of'}
        oninput={() => (wrong = false)}
      />
      <span id="goto-of">{t('goto.of', { count })}</span>
    </div>
    <p id="goto-wrong" class="wrong" role="alert">
      {#if wrong}{t('goto.range', { count })}{/if}
    </p>
    <div class="actions">
      <button type="button" onclick={oncancel}>{t('goto.cancel')}</button>
      <button type="submit" class="primary">{t('goto.go')}</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(20rem, calc(100vw - 2rem));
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
    margin: 0 0 0.75rem;
    font-size: 1.05rem;
  }
  label {
    display: block;
    margin-bottom: 0.25rem;
    font-weight: 600;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .row span {
    color: var(--text-secondary);
    white-space: nowrap;
  }
  input {
    box-sizing: border-box;
    width: 6rem;
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--reading);
    color: var(--text);
    font: inherit;
  }
  input:focus {
    outline: 2px solid var(--accent);
    outline-offset: 0;
  }
  .wrong {
    min-height: 1.25rem;
    margin: 0.4rem 0 0.75rem;
    color: var(--error-text);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }
</style>
