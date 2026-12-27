<script lang="ts">
  // The plan's named copies: the box that asks for a name (Save a copy…, in
  // the More menu), and the side panel that lists them, where each can be
  // opened over the plan, renamed or deleted.
  import { LANGUAGE } from '$lib/words/figures';
  import { tick } from 'svelte';
  import { planAccount } from './account/plan-account.svelte';
  import { registerPopout } from '$lib/components/popout-stack';
  import { ask } from '$lib/components/kit/ask';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import { planCopies } from '$lib/persistence/stores';
  import {
    FULL,
    MAX_COPIES,
    MAX_COPY_NAME,
    deleteCopy,
    planToOpen,
    readCopies,
    renameCopy,
    saveCopy as keepCopy,
    suggestedName,
    type PlanCopy,
  } from './copies';
  import { historyShortcut, isTextField, planKey } from './history';
  import type { PlannerModel } from './model';

  let {
    systemId,
    model,
    open,
    trigger,
    onclose,
    onopen,
    onsay,
  }: {
    systemId: string;
    model: PlannerModel;
    open: boolean;
    /** Where the focus goes as the panel closes (SidePanel). */
    trigger: () => HTMLElement | null;
    onclose: () => void;
    /** Opens a copy over the plan, as one change. False when it did not. */
    onopen: (copy: PlanCopy, plan: PlannerModel) => boolean;
    /** What a screen reader is told once something is done. */
    onsay: (text: string) => void;
  } = $props();

  const id = $props.id();
  planCopies.hydrate();
  const read = $derived(readCopies($planCopies.value, systemId));
  const copies = $derived(read.copies);
  const full = $derived(copies.length >= MAX_COPIES);
  const now = $derived(planKey(model));
  const openedFrom = $derived(
    copies.find((copy) => copy.id === $planCopies.value.state.opened[systemId]),
  );
  const changedSince = $derived.by(() => {
    if (!openedFrom) return false;
    try {
      return planKey(planToOpen(model, openedFrom)) !== now;
    } catch {
      return true;
    }
  });

  const builds = (count: number) =>
    `${count} ${count === 1 ? 'build' : 'builds'}`;
  const savedTime = new Intl.DateTimeFormat(LANGUAGE, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  // The box that asks for a name.
  let asking = $state(false);
  let name = $state('');
  let nameError = $state('');
  let dialog = $state<HTMLDialogElement>();
  let nameInput = $state<HTMLInputElement>();
  let opener: Element | null = null;
  /** The copy just saved, said on the page until the plan changes. */
  let saved = $state<{ name: string; key: string } | null>(null);

  /** Asks for a name and keeps the plan under it: from the More menu. */
  export function saveCopy(): void {
    opener = document.activeElement;
    name = suggestedName(copies);
    nameError = '';
    asking = true;
  }

  $effect(() => {
    const element = dialog;
    if (!element) return;
    element.showModal();
    nameInput?.focus();
    nameInput?.select();
    const unregister = registerPopout(element);
    return () => {
      unregister();
      if (element.open) element.close();
    };
  });

  async function stopAsking(): Promise<void> {
    asking = false;
    await tick();
    // The panel's own button is switched off once the last copy is kept.
    if (opener instanceof HTMLButtonElement && opener.disabled) focusHeading();
    else if (opener instanceof HTMLElement && opener.isConnected)
      opener.focus({ preventScroll: true });
  }

  function submitName(event: SubmitEvent): void {
    event.preventDefault();
    nameError = keepCopy(name, model);
    if (nameError) {
      nameInput?.focus();
      return;
    }
    saved = { name: name.trim(), key: now };
    onsay(`Saved a copy called “${saved.name}”.`);
    void stopAsking();
  }

  function dialogKeydown(event: KeyboardEvent): void {
    // Undo and Redo are for the plan behind the box, not while it asks.
    if (historyShortcut(event) && !isTextField(event.target))
      event.preventDefault();
    if (event.key !== 'Escape') return;
    event.preventDefault();
    void stopAsking();
  }

  // The panel.
  let panelError = $state('');
  let renaming = $state<string | null>(null);
  let newName = $state('');
  let list = $state<HTMLElement>();

  async function focusOn(selector: string): Promise<void> {
    await tick();
    list?.querySelector<HTMLElement>(selector)?.focus();
  }

  function focusHeading(): void {
    void tick().then(() =>
      document.getElementById('plan-panel-copies-title')?.focus(),
    );
  }

  async function openCopy(copy: PlanCopy): Promise<void> {
    panelError = '';
    let plan: PlannerModel;
    try {
      plan = planToOpen(model, copy);
    } catch (error) {
      panelError = (error as Error).message;
      return;
    }
    const portKept = plan.sites[0]?.status !== copy.plan.sites[0]?.status;
    const agreed = await ask({
      title: `Open “${copy.name}”?`,
      words: `It replaces the current plan (${builds(model.sites.length)}) with the copy's ${builds(plan.sites.length)} and slot counts.${portKept ? ' Your Primary Port stays finished.' : ''} Undo brings the current plan back, until you leave this page.`,
      yes: 'Open it',
      no: 'Keep my plan',
    });
    if (!agreed) return;
    // The plan may have changed while it was asked, by another device say.
    try {
      plan = planToOpen(model, copy);
    } catch (error) {
      panelError = (error as Error).message;
      return;
    }
    if (onopen(copy, plan)) onsay(`“${copy.name}” opened.`);
    else
      panelError = `“${copy.name}” could not be opened. The page says why, near its top.`;
  }

  function startRename(copy: PlanCopy): void {
    panelError = '';
    renaming = copy.id;
    newName = copy.name;
    void focusOn('input').then(() =>
      list?.querySelector<HTMLInputElement>('input')?.select(),
    );
  }

  function stopRename(copy: PlanCopy): void {
    panelError = '';
    renaming = null;
    void focusOn(`[data-copy="${copy.id}"] [data-copy-rename]`);
  }

  function rename(event: SubmitEvent, copy: PlanCopy): void {
    event.preventDefault();
    const problem = renameCopy(systemId, copy.id, newName);
    if (problem) {
      panelError = problem;
      return;
    }
    onsay(`Renamed to “${newName.trim()}”.`);
    stopRename(copy);
  }

  async function remove(copy: PlanCopy): Promise<void> {
    panelError = '';
    const agreed = await ask({
      title: `Delete the copy “${copy.name}”?`,
      words: `${planAccount.onAccount ? 'It goes from your account, on every device. ' : ''}It cannot be brought back. The current plan stays as it is.`,
      yes: 'Delete it',
      danger: true,
    });
    if (!agreed) return;
    panelError = deleteCopy(copy.id);
    if (panelError) return;
    onsay(`“${copy.name}” deleted.`);
    focusHeading();
  }
</script>

{#if saved && saved.key === now}<p class="plan-muted" data-plan-copy-saved>
    Saved a copy called “{saved.name}”. To see it: More → Open a copy…
  </p>{/if}

<SidePanel
  id="plan-panel-copies"
  heading={`Copies of this plan (${copies.length} of ${MAX_COPIES})`}
  subtitle={planAccount.onAccount
    ? 'Kept on your account, with the plan. Export plan (draft) makes a file.'
    : 'Kept in this browser only. Export plan (draft) makes a file.'}
  label="Copies of this plan"
  {open}
  {trigger}
  {onclose}
>
  <div class="plan-pane" data-plan-copies bind:this={list}>
    {#if openedFrom}<p data-plan-copy-opened>
        The plan was last opened from <strong>“{openedFrom.name}”</strong>.
        {changedSince ? 'It has changed since.' : 'It has not changed since.'}
      </p>{/if}
    {#if panelError}<p class="plan-error" role="alert">{panelError}</p>{/if}
    {#if $planCopies.diagnostic}<p
        class="plan-error"
        role="alert"
        data-why={$planCopies.diagnostic.detail}
      >
        The copies in this browser could not be read.
      </p>{/if}
    {#if read.unreadable}<p class="plan-error" role="status">
        {read.unreadable === 1
          ? '1 saved copy could not be read, so it is not listed.'
          : `${read.unreadable} saved copies could not be read, so they are not listed.`}
      </p>{/if}
    {#if copies.length}
      <ul>
        {#each copies as copy (copy.id)}
          <li data-copy={copy.id}>
            {#if renaming === copy.id}
              <form onsubmit={(event) => rename(event, copy)}>
                <label>
                  New name for “{copy.name}”
                  <input
                    type="text"
                    maxlength={MAX_COPY_NAME}
                    autocomplete="off"
                    bind:value={newName}
                    onkeydown={(event) => {
                      if (event.key !== 'Escape') return;
                      event.preventDefault();
                      stopRename(copy);
                    }}
                  />
                </label>
                <span class="copy-actions">
                  <button type="submit">Save name</button>
                  <button type="button" onclick={() => stopRename(copy)}
                    >Cancel</button
                  >
                </span>
              </form>
            {:else}
              <h3>{copy.name}</h3>
              <span class="plan-muted"
                >Saved <time datetime={copy.saved_at}
                  >{savedTime.format(new Date(copy.saved_at))}</time
                >
                · {builds(copy.plan.sites.length)}</span
              >
              <span class="copy-actions">
                <button
                  type="button"
                  aria-label={`Open ${copy.name}`}
                  onclick={() => openCopy(copy)}>Open</button
                >
                <button
                  type="button"
                  aria-label={`Rename ${copy.name}`}
                  data-copy-rename
                  onclick={() => startRename(copy)}>Rename</button
                >
                <button
                  type="button"
                  class="copy-delete"
                  aria-label={`Delete ${copy.name}`}
                  onclick={() => remove(copy)}>Delete</button
                >
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p>
        No copies yet. Save a copy keeps the plan as it is now under a name, so
        you can try something else and come back to it.
      </p>
    {/if}
    {#if full}<p>{FULL}</p>{/if}
    <button
      type="button"
      aria-haspopup="dialog"
      disabled={!model.sites.length || full}
      onclick={saveCopy}>Save a copy…</button
    >
  </div>
</SidePanel>

{#if asking}
  <dialog
    bind:this={dialog}
    class="copy-dialog"
    aria-labelledby={`${id}-save-title`}
    data-plan-copy-dialog
    onkeydown={dialogKeydown}
    oncancel={(event) => {
      event.preventDefault();
      void stopAsking();
    }}
  >
    <form onsubmit={submitName}>
      <h2 id={`${id}-save-title`}>Save a copy of this plan</h2>
      {#if full}
        <p>{FULL} More → Open a copy… lists them.</p>
      {:else}
        <label for={`${id}-name`}>Name of the copy</label>
        <input
          id={`${id}-name`}
          type="text"
          maxlength={MAX_COPY_NAME}
          autocomplete="off"
          aria-invalid={!!nameError}
          aria-describedby={`${id}-help`}
          bind:this={nameInput}
          bind:value={name}
        />
        <p id={`${id}-help`} class="plan-muted">
          The plan you are working on stays open and does not change.
        </p>
      {/if}
      {#if nameError}<p class="plan-error" role="alert">{nameError}</p>{/if}
      <span class="copy-actions">
        {#if !full}<button type="submit" class="primary-button"
            >Save copy</button
          >{/if}
        <button type="button" onclick={() => void stopAsking()}
          >{full ? 'Close' : 'Cancel'}</button
        >
      </span>
    </form>
  </dialog>
{/if}

<style>
  ul {
    display: grid;
    gap: 0.5rem;
    margin: 0.75rem 0;
    padding: 0;
    list-style: none;
  }
  li,
  form {
    display: grid;
    gap: 0.35rem;
  }
  li {
    padding: 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }
  h3 {
    margin: 0;
  }
  label {
    display: grid;
    gap: 0.35rem;
  }
  .copy-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.25rem;
  }
  .copy-delete {
    color: var(--danger);
  }
  .copy-dialog {
    box-sizing: border-box;
    width: min(26rem, calc(100% - 1rem));
    margin: auto;
    padding: 0.9rem;
    border: 1px solid var(--neon);
    border-radius: var(--radius-lg);
    background: var(--panel);
    color: var(--text);
    box-shadow: var(--shadow-panel);
  }
  .copy-dialog::backdrop {
    background: color-mix(in srgb, var(--bg-void) 72%, transparent);
  }
  .copy-dialog h2 {
    margin: 0;
    font-family: var(--font-hud, inherit);
    font-size: 1.1rem;
  }
  .copy-dialog p {
    margin: 0;
  }
  [data-plan-copies] > p,
  [data-plan-copy-saved] {
    margin: 0.5rem 0;
  }
</style>
