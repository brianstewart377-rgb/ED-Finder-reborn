<script lang="ts">
  import { figure } from '$lib/words/figures';
  import { onMount, onDestroy, tick, type Snippet } from 'svelte';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { auth } from '$lib/auth/auth';
  import { queryKeys } from '$lib/api/query';
  import {
    getFilesToSendAgain,
    getVerifiedCommanders,
    importVerifiedJournals,
    type VerifiedCommanderResponse,
    type V3VerifiedImportReceipt,
  } from '$lib/api/client';
  import { JOURNAL_PARSER_VERSION } from '@ed-finder/planner-core/journal';
  import { counted } from '$lib/features/exobiology/my-samples';
  import { heldInAll, heldWords } from '$lib/journal/held';
  import CopyText from '$lib/components/CopyText.svelte';
  import { streamJournals } from '$lib/journal/parse';
  import { createOldJournalsNote } from '$lib/persistence/stores';
  import {
    uploadJournalBatches,
    type CommittedBatch,
  } from '$lib/journal/uploader';

  let {
    first,
    beside,
  }: {
    /** What comes before the journals, in the same column. */
    first?: Snippet;
    /** What stands beside them. */
    beside?: Snippet;
  } = $props();

  const READY = 'Ready to import your journals';
  const STOPPED =
    'Stopped. What was sent is kept. To go on, press Import journals again.';

  /** Where Windows has them. In the window that asks for files, this as the file
   * name goes to the folder. */
  const JOURNAL_FOLDER =
    '%USERPROFILE%\\Saved Games\\Frontier Developments\\Elite Dangerous';

  let commanders = $state<VerifiedCommanderResponse[]>([]);
  let selected = $state<FileList | undefined>();
  let busy = $state(false);
  let status = $state('Looking up your commanders…');
  let error = $state('');
  /** Who their commanders are is known, or could not be looked up. */
  let who = $state<'asked' | 'known' | 'failed'>('asked');
  let receipt = $state<V3VerifiedImportReceipt | null>(null);
  let warnings = $state<Array<{ name: string; reason: string }>>([]);
  let heldSummary = $state('');
  let filesToSendAgain = $state(0);
  const lifetime = new AbortController();
  let operation = $state<AbortController | null>(null);
  let refreshGeneration = 0;
  const queryClient = useQueryClient();
  const accountId = $derived(
    $auth.authenticated ? $auth.user?.account_id : undefined,
  );
  const oldJournals = createOldJournalsNote(() => accountId);
  $effect.pre(() => {
    if (accountId) oldJournals.hydrate();
  });
  let hideKey = $state<HTMLButtonElement>();
  let showKey = $state<HTMLButtonElement>();
  /** The button pressed goes away, so the other one gets the keyboard. */
  async function noteIs(value: 'shown' | 'hidden'): Promise<void> {
    oldJournals.set(value);
    await tick();
    (value === 'hidden' ? showKey : hideKey)?.focus({ preventScroll: true });
  }
  const olderFiles = $derived(
    filesToSendAgain === 1
      ? 'older file'
      : `${figure(filesToSendAgain)} older files`,
  );

  async function refresh(): Promise<void> {
    const generation = ++refreshGeneration;
    try {
      const linked = await getVerifiedCommanders(lifetime.signal);
      if (lifetime.signal.aborted || generation !== refreshGeneration) return;
      commanders = linked;
      who = 'known';
    } catch {
      if (lifetime.signal.aborted || generation !== refreshGeneration) return;
      who = 'failed';
      status = '';
      return;
    }
    status = commanders.length
      ? READY
      : 'Sign in again first, so that ED-Finder knows your commander';
  }
  // "Ready" only with files chosen: until then Import journals is grey, and
  // the line under it says what is missing.
  const said = $derived(
    status === READY && !selected?.length
      ? 'Choose your journal files first.'
      : status,
  );

  /** Only a reminder: if it cannot be asked, nothing is said. */
  async function checkOldJournals(): Promise<void> {
    try {
      const files = await getFilesToSendAgain(lifetime.signal);
      if (!lifetime.signal.aborted) filesToSendAgain = files;
    } catch {
      // Left as it was.
    }
  }

  async function upload() {
    if (busy || !selected?.length) return;
    busy = true;
    error = '';
    receipt = null;
    warnings = [];
    heldSummary = '';
    const importingAccountId = accountId;
    const chosen = selected.length;
    operation = new AbortController();
    const committed: CommittedBatch[] = [];
    try {
      status = 'Reading and uploading your journals…';
      const result = await uploadJournalBatches(
        streamJournals(Array.from(selected), operation.signal),
        importVerifiedJournals,
        {
          parserVersion: JOURNAL_PARSER_VERSION,
          signal: operation.signal,
          onProgress: (progress) => {
            if (!lifetime.signal.aborted)
              status = `Sent ${figure(progress.filesCommitted)} of ${figure(chosen)} files…`;
          },
          onBatchCommitted: (batch) => committed.push(batch),
        },
      );
      if (lifetime.signal.aborted) return;
      warnings = result.held;
      receipt = result.receipt;
      if (operation.signal.aborted) {
        status = STOPPED;
        return;
      }
      if (!result.committedShas.length && !result.failed.length) {
        receipt = null;
        // Of one file the line with its name says it.
        if (result.held.length !== 1) heldSummary = heldInAll(result.held);
        status = 'Nothing was imported';
        return;
      }
      await refresh();
      // Last, because reading the account again says how that stands.
      if (!lifetime.signal.aborted)
        status = result.failed.length
          ? 'Not all of it arrived. Press Import journals again: what is here already is not added twice.'
          : 'Import finished';
    } catch {
      if (!lifetime.signal.aborted) {
        status = '';
        error = operation?.signal.aborted
          ? STOPPED
          : 'It broke off. What was sent is kept. Press Import journals again in a minute.';
      }
    } finally {
      if (!lifetime.signal.aborted) busy = false;
      operation = null;
      if (committed.length && !lifetime.signal.aborted) void checkOldJournals();
      if (committed.length && importingAccountId) {
        // What the journals say of who was first, on the System page.
        void queryClient.invalidateQueries({
          queryKey: [...queryKeys.auth(), importingAccountId, 'journal-firsts'],
        });
      }
    }
  }

  onMount(() => {
    void refresh();
    void checkOldJournals();
  });
  onDestroy(() => {
    lifetime.abort();
    operation?.abort();
  });
</script>

<!-- What a member comes to do is at the left, in the order they need it; who
     they sign in as stands beside it. -->
<div class="account-parts">
  <div class="account-do">
    {@render first?.()}
    <section class="identity-panel" aria-labelledby="journal-account-title">
      <h2 id="journal-account-title">Commanders and journals</h2>
      {#if commanders.length}
        <ul class="identity-list">
          {#each commanders as commander (commander.commander_id)}
            <li>
              {commander.commander_name} · {commander.journal_fid} · Verified with
              Frontier
            </li>
          {/each}
        </ul>
      {:else if who === 'known'}
        <p>Sign in again to match your journals to your commander.</p>
        <button
          class="secondary-button"
          type="button"
          onclick={() => auth.signIn()}>Verify with Frontier</button
        >
      {/if}
      <p>
        Files from commanders you have not linked, or with two commanders in one
        file, are not imported.
      </p>
      {#if filesToSendAgain > 0}
        {#if $oldJournals.value === 'hidden'}
          <button
            bind:this={showKey}
            type="button"
            class="quiet-button journal-send-again-back"
            onclick={() => void noteIs('shown')}
            >Show the note about your {olderFiles}</button
          >
        {:else}
          <div class="journal-send-again">
            <p>
              ED-Finder now keeps more from each journal, such as whether anyone
              had walked on a body before you: send your {olderFiles} once more to
              add it.
            </p>
            <button
              bind:this={hideKey}
              type="button"
              class="quiet-button"
              onclick={() => void noteIs('hidden')}>Hide this</button
            >
          </div>
        {/if}
      {/if}
      <div class="journal-file-select">
        <input
          id="journal-files"
          class="journal-file-input"
          type="file"
          multiple
          accept=".log,.jsonl"
          bind:files={selected}
          disabled={busy}
        />
        <label
          for="journal-files"
          class="secondary-button"
          class:is-disabled={busy}>Choose journal files</label
        >
        <span class="state-copy journal-file-status" aria-live="polite">
          {selected?.length
            ? `${selected.length === 1 ? '1 file' : `${figure(selected.length)} files`} chosen`
            : 'No files chosen'}
        </span>
      </div>
      <p class="state-copy">
        The files are on the PC you play on, in
        <code>Saved Games\Frontier Developments\Elite Dangerous</code><CopyText
          text={JOURNAL_FOLDER}
          what="folder, to paste as the file name in the window that opens"
        />
      </p>
      <p class="state-copy">
        Up to 2,000 files. You can stop and carry on later. With the plugin you
        need not do this: press Send past journals in EDMC.
      </p>
      <div class="identity-panel-heading">
        <button
          class="primary-button"
          type="button"
          disabled={busy || !selected?.length}
          onclick={() => void upload()}>Import journals</button
        >
        {#if busy && operation}<button
            class="quiet-button"
            type="button"
            onclick={() => operation?.abort()}>Stop import</button
          >{/if}
      </div>
      <p role="status" data-testid="journal-import-status">{said}</p>
      {#if heldSummary}<p role="alert">{heldSummary}</p>{/if}
      {#if error}<p role="alert">{error}</p>{/if}
      {#if who === 'failed'}<p role="alert">
          Your commanders could not be looked up just now.
        </p>
        <button
          type="button"
          class="quiet-button"
          disabled={busy}
          onclick={() => void refresh()}>Try again</button
        >
      {/if}
      {#if receipt}
        <p>
          {counted(receipt.events_inserted, 'new entry', 'new entries')}.
          {#if receipt.duplicates_skipped}{receipt.duplicates_skipped === 1
              ? '1 says what another says already.'
              : `${figure(receipt.duplicates_skipped)} say what others say already.`}{/if}
          {#if receipt.files_skipped}{receipt.files_skipped === 1
              ? '1 file'
              : `${figure(receipt.files_skipped)} files`} had been sent before.{/if}
          {#if receipt.events_filled}{receipt.events_filled === 1
              ? '1 older entry has more in it now.'
              : `${figure(receipt.events_filled)} older entries have more in them now.`}{/if}
        </p>
        <ul>
          {#each receipt.held_files as file, index (index)}<li>
              {file.name}: {heldWords(file.reason)}
            </li>{/each}
        </ul>
      {/if}
      {#if warnings.length}<ul>
          {#each warnings as warning, index (index)}<li>
              {warning.name}: {heldWords(warning.reason)}
            </li>{/each}
        </ul>{/if}
    </section>
  </div>
  <div class="account-beside">
    {@render beside?.()}
  </div>
</div>

<style>
  .account-parts {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(20rem, 26rem);
    align-items: start;
    gap: 1rem;
  }
  .account-do,
  .account-beside {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
    min-width: 0;
  }
  @media (max-width: 62.5rem) {
    .account-parts {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  p {
    margin: 0.5rem 0;
    line-height: 1.5;
  }
  .journal-send-again {
    margin-bottom: 0.75rem;
    padding-left: 0.75rem;
    border-left: 2px solid var(--neon);
  }
  .journal-send-again p {
    margin-top: 0;
  }
  /* Beside the button that picks the files, this one is small. */
  .journal-send-again button,
  .journal-send-again-back {
    min-height: 2rem;
    margin: 0;
    padding: 0.2rem 0.7rem;
    font-size: 0.8rem;
  }
  .journal-send-again-back {
    display: block;
    margin-bottom: 0.75rem;
  }
  .journal-file-select {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
    margin: 0.25rem 0 0.5rem;
  }
  /* Keep the native file input accessible (focusable + screen-reader labelled)
     while the styled <label> is the visible button. Not display:none, so
     keyboard users can Tab to it and press Enter/Space to open the dialog. */
  .journal-file-input {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }
  label.secondary-button {
    cursor: pointer;
  }
  label.secondary-button.is-disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
  .journal-file-input:focus-visible + label.secondary-button {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .journal-file-status {
    margin: 0;
  }
</style>
