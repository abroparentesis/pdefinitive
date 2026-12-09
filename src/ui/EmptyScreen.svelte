<script lang="ts">
  import type { RecentFile } from '../platform/platform';
  import { t } from './i18n/i18n.svelte';
  import type { KeyLabel } from './shortcuts';

  let {
    recents,
    openKey,
    onopen,
    onrecent,
  }: {
    recents: readonly RecentFile[];
    openKey: KeyLabel;
    onopen: () => void;
    onrecent: (entry: RecentFile) => void;
  } = $props();
</script>

<div class="empty">
  <div class="drop">
    <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
      <path
        d="M12 15V4m0 0L8 8m4-4 4 4M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
    <p class="title">{t('empty.drop')}</p>
    <p class="or">{t('empty.or')}</p>
    <div class="open">
      <button type="button" class="primary" aria-keyshortcuts={openKey.aria} onclick={onopen}>
        {t('empty.open')}
      </button>
      <kbd>{openKey.text}</kbd>
    </div>
  </div>

  {#if recents.length > 0}
    <section class="recents">
      <h2 id="recents-title">{t('empty.recent')}</h2>
      <ul aria-labelledby="recents-title">
        {#each recents as entry (entry.key)}
          <li>
            <button type="button" onclick={() => onrecent(entry)}>
              <span class="name">{entry.name}</span>
              {#if entry.folder}<span class="secondary folder">{entry.folder}</span>{/if}
              {#if entry.position && entry.pageCount}
                <span class="secondary page">
                  {t('recent.page', { page: entry.position.page + 1, count: entry.pageCount })}
                </span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  .empty {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2rem;
    padding: 3rem 1rem;
    background: var(--reading);
    color: var(--text);
  }
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    width: min(28rem, 100%);
    box-sizing: border-box;
    padding: 2rem 1rem;
    border: 2px dashed var(--border);
    border-radius: 10px;
    color: var(--text-secondary);
  }
  .title {
    margin: 0;
    color: var(--text);
    font-size: 1.1rem;
  }
  .or {
    margin: 0;
  }
  .open {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  kbd {
    font: inherit;
    color: var(--text-secondary);
  }
  .recents {
    width: min(28rem, 100%);
  }
  h2 {
    margin: 0 0 0.5rem;
    color: var(--text-secondary);
    font-size: 0.85rem;
    font-weight: 600;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li button {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0 1rem;
    width: 100%;
    padding: 0.45rem 0.6rem;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
  }
  li button:hover,
  li button:focus-visible {
    background: var(--surface);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .secondary {
    color: var(--text-secondary);
    font-size: 0.85rem;
  }
  .folder {
    grid-column: 1;
    grid-row: 2;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .page {
    grid-column: 2;
    grid-row: 1;
    align-self: center;
  }
</style>
