<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from './i18n/i18n.svelte';

  let {
    name,
    onsubmit,
    oncancel,
  }: {
    name: string;
    /** Prueba la contraseña: `true` si abrió (o falló por otra causa y el diálogo se cierra). */
    onsubmit: (password: string) => Promise<boolean>;
    oncancel: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let field: HTMLInputElement;
  // La contraseña solo vive aquí, mientras el diálogo está abierto (spec, F-01).
  let value = $state('');
  let wrong = $state(false);
  let busy = $state(false);
  let done = false;

  onMount(() => {
    dialog.showModal();
    field.focus();
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || done) return;
    busy = true;
    const password = value;
    value = '';
    const accepted = await onsubmit(password);
    busy = false;
    if (accepted) {
      done = true;
      return;
    }
    wrong = true;
    field.focus();
  }

  function cancel() {
    if (done) return;
    done = true;
    value = '';
    oncancel();
  }

  /** Foco atrapado: el tabulador da la vuelta dentro del diálogo. Esc cancela. */
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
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
  aria-labelledby="password-title"
  aria-describedby="password-prompt"
  onkeydown={onKeyDown}
  oncancel={(e) => {
    e.preventDefault();
    cancel();
  }}
>
  <form onsubmit={submit}>
    <h2 id="password-title">{t('password.title')}</h2>
    <p id="password-prompt">{t('password.prompt', { name })}</p>
    <label for="password-field">{t('password.label')}</label>
    <input
      id="password-field"
      type="password"
      autocomplete="off"
      bind:this={field}
      bind:value
      aria-invalid={wrong}
      aria-describedby={wrong ? 'password-wrong' : undefined}
    />
    <p id="password-wrong" class="wrong" aria-live="polite">
      {#if wrong}{t('password.wrong')}{/if}
    </p>
    <div class="actions">
      <button type="button" onclick={cancel}>{t('password.cancel')}</button>
      <button type="submit" class="primary" disabled={busy}>{t('password.open')}</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(26rem, calc(100vw - 2rem));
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
  label {
    display: block;
    margin-bottom: 0.25rem;
    font-weight: 600;
  }
  input {
    box-sizing: border-box;
    width: 100%;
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
