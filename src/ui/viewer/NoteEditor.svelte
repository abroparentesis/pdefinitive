<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '../i18n/i18n.svelte';

  /**
   * Editor de nota (spec 002, «Aspecto»): una tarjeta de unos 280 px junto a la anotación, con un punto
   * de su color, «Nota · pág. n», el texto, la ayuda y «Listo». Lo escrito se aplica al salir (clic
   * fuera, Ctrl+Intro o «Listo»); Esc lo descarta. En el campo, Ctrl+Z es el del campo (la app no lo
   * toma en un campo de texto).
   */
  let {
    page,
    color,
    text,
    applyKey,
    discardKey,
    left,
    top,
    mac = false,
    onclose,
    onheight,
  }: {
    /** Página, desde 1. */
    page: number;
    /** Color CSS del punto: el de la anotación. */
    color: string;
    /** Texto con que se abre. */
    text: string;
    /** Atajos de la ayuda, tal como los muestra la interfaz («Ctrl+Intro», «Esc»). */
    applyKey: string;
    discardKey: string;
    left: number;
    top: number;
    /** En macOS, ⌘ hace de Ctrl. */
    mac?: boolean;
    /** Se cierra: con lo escrito, para aplicarlo, o `null` si se descarta. */
    onclose: (text: string | null) => void;
    /** Alto de la tarjeta, para colocarla sin salirse del área. */
    onheight?: (height: number) => void;
  } = $props();

  // El texto inicial vale solo al abrir: el editor se monta de nuevo en cada apertura.
  // svelte-ignore state_referenced_locally
  let value = $state(text);
  let card: HTMLDivElement;
  let field: HTMLTextAreaElement;
  let closed = false;
  const heading = `note-editor-${Math.random().toString(36).slice(2)}`;
  /** Lo que tenía el foco al abrir. */
  let before: Element | null = null;

  /** Cierra una sola vez. Con el teclado o con «Listo», el foco vuelve a donde estaba al abrir. */
  function close(result: string | null, returnFocus: boolean) {
    if (closed) return;
    closed = true;
    if (returnFocus && before instanceof HTMLElement && before.isConnected) before.focus();
    onclose(result);
  }

  /** Aplica lo escrito y cierra, como «Listo» (Guardar con el editor abierto, spec 002, F-11). */
  export function apply(): void {
    close(value, true);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' && (mac ? event.metaKey : event.ctrlKey)) {
      event.preventDefault();
      close(value, true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(null, true);
    }
  }

  onMount(() => {
    before = document.activeElement;
    field.focus();
    field.setSelectionRange(value.length, value.length);
    // Un clic fuera de la tarjeta aplica lo escrito; el clic sigue su camino (seleccionar otra, …).
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !card.contains(event.target)) close(value, false);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  });

  $effect(() => {
    onheight?.(card.offsetHeight);
  });
</script>

<div
  class="note-editor"
  role="dialog"
  aria-labelledby={heading}
  bind:this={card}
  style:left="{left}px"
  style:top="{top}px"
>
  <div class="head">
    <span class="dot" data-note-color style:background={color}></span>
    <span id={heading}>{t('note.title', { page })}</span>
  </div>
  <textarea bind:this={field} bind:value aria-label={t('note.field')} rows="4" onkeydown={onKeyDown}
  ></textarea>
  <div class="foot">
    <span class="hint">{t('note.hint', { apply: applyKey, discard: discardKey })}</span>
    <button type="button" class="primary" onclick={() => close(value, true)} onkeydown={onKeyDown}>
      {t('note.done')}
    </button>
  </div>
</div>

<style>
  /* Tarjeta del editor (maqueta): clara u oscura con el tema, como el menú. */
  .note-editor {
    position: absolute;
    z-index: 11;
    box-sizing: border-box;
    width: min(280px, calc(100% - 16px));
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 6px 20px rgb(0 0 0 / 18%);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.85rem;
    color: var(--text-secondary);
  }
  .dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 15%);
  }
  textarea {
    box-sizing: border-box;
    width: 100%;
    min-height: 5.5em;
    resize: vertical;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    line-height: 1.4;
  }
  textarea:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 0;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .hint {
    font-size: 0.75rem;
    color: var(--text-secondary);
  }
  /* «Listo», el botón principal de la app (button.primary, App.svelte). */
  button {
    flex: none;
  }
</style>
