<script lang="ts">
  // Who can see one of the member's builds: nobody, all members, or the ones
  // they name. A build starts with nobody. The button says how it stands, and
  // opens a panel that says what the others will see before anything is
  // chosen. A name is typed, never picked from a list: the site gives nobody a
  // list of its members.
  import { Users } from '@lucide/svelte';
  import { tick } from 'svelte';
  import {
    shareHaulBuild,
    stopSharingHaulBuild,
    type HaulSharing,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import { problemText, sharedWithText } from './sharing';

  let {
    marketId,
    title,
    sharing,
    onchanged,
  }: {
    marketId: number;
    /** The build as the page names it. */
    title: string;
    sharing: HaulSharing | null | undefined;
    /** Called after each change, so that the page asks again. */
    onchanged: () => void | Promise<void>;
  } = $props();

  // An arrow key chooses the next one at once, so the way to naming members
  // does not lead past all of them.
  const CHOICES = [
    ['nobody', 'Nobody else'],
    ['named', 'Members I name'],
    ['all', 'All members'],
  ] as const;

  let open = $state(false);
  let busy = $state(false);
  let problem = $state<string | null>(null);
  let said = $state('');
  let typed = $state('');
  // "Members I name" was chosen, and nobody is named yet.
  let naming = $state(false);
  // What the site said after the last change, until the page has asked again.
  let current = $derived<HaulSharing | null>(sharing ?? null);
  const names = $derived(current?.names ?? []);
  const who = $derived<'nobody' | 'all' | 'named'>(
    current?.everyone ? 'all' : names.length > 0 || naming ? 'named' : 'nobody',
  );

  async function change(
    what: () => Promise<HaulSharing | null>,
    words: string,
  ): Promise<boolean> {
    if (busy) return false;
    busy = true;
    problem = null;
    said = '';
    try {
      current = await what();
      said = words;
      await onchanged();
      return true;
    } catch (cause) {
      problem = problemText(cause);
      return false;
    } finally {
      busy = false;
    }
  }

  const stop = async (): Promise<null> => {
    await stopSharingHaulBuild(marketId);
    return null;
  };

  async function choose(next: 'nobody' | 'all' | 'named'): Promise<void> {
    if (busy || next === who) return;
    if (next === 'all') {
      if (
        await change(
          () => shareHaulBuild(marketId, { everyone: true }),
          'All members can see it now.',
        )
      )
        naming = false;
      return;
    }
    // From all members to some of them: nobody sees it until one is named.
    const shared = current !== null;
    if (shared && !(await change(stop, 'Nobody else can see it now.'))) return;
    naming = next === 'named';
  }

  let nameBox = $state<HTMLInputElement>();
  /** The button that was pressed is gone or switched off: the focus goes to
   * the name's box, unless the member has gone on to something else. */
  function toTheName(): void {
    const at = document.activeElement;
    if (at === null || at === document.body || at.matches(':disabled'))
      nameBox?.focus();
  }

  async function add(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const name = typed.trim();
    if (!name) return;
    await change(async () => {
      const next = await shareHaulBuild(marketId, { add: name });
      // Emptied at once, and not when the page has asked again: the next name
      // may be half typed by then.
      if (typed.trim() === name) typed = '';
      return next;
    }, `${name} can see it now.`);
    toTheName();
  }

  async function remove(name: string): Promise<void> {
    if (
      await change(
        () => shareHaulBuild(marketId, { remove: name }),
        `${name} cannot see it any more.`,
      )
    ) {
      naming = true;
      void tick().then(toTheName);
    }
  }
</script>

<Key
  aria-expanded={open}
  aria-label={`${sharedWithText(current) ?? 'Share'}: ${title}`}
  onclick={() => (open = true)}
  data-testid="haul-share-open"
>
  {#snippet icon()}<Users size={16} aria-hidden="true" />{/snippet}
  {sharedWithText(current) ?? 'Share'}
</Key>
<SidePanel
  id="haul-share-panel"
  heading="Share this build"
  subtitle={title}
  label={`Share ${title}`}
  {open}
  onclose={() => (open = false)}
>
  <div class="share">
    <p>
      They see the system, the site, what is still to deliver, and when you last
      docked there.
    </p>
    <p>Not your carrier, your ship, your other builds or where you are.</p>
    <!-- Not switched off while the site answers: that would drop the focus,
         and the next Tab would leave the panel. A second press meanwhile does
         nothing. -->
    <fieldset aria-busy={busy}>
      <legend>Who can see it</legend>
      {#each CHOICES as [value, words] (value)}
        <!-- Set again after a press that did not go through, so that the dot
             never says more than the site does. -->
        <label>
          <input
            type="radio"
            name={`haul-share-${marketId}`}
            {value}
            checked={who === value}
            onchange={async (event) => {
              const group = event.currentTarget.closest('fieldset');
              await choose(value);
              for (const dot of group?.querySelectorAll('input') ?? [])
                dot.checked = dot.value === who;
            }}
            data-testid={`haul-share-${value}`}
          />
          {words}
        </label>
      {/each}
    </fieldset>
    {#if who === 'named'}
      {#if names.length > 0}
        <ul aria-label="Members who can see it">
          {#each names as name, index (index)}
            <li>
              <span>{name}</span>
              <button
                type="button"
                class="quiet-button"
                disabled={busy}
                aria-label={`Stop sharing with ${name}`}
                onclick={() => void remove(name)}
                data-testid="haul-share-remove">Remove</button
              >
            </li>
          {/each}
        </ul>
      {:else}
        <p data-testid="haul-share-none-named">Nobody can see it yet.</p>
      {/if}
      <form onsubmit={(event) => void add(event)}>
        <label>
          <span>Commander's name</span>
          <input
            type="text"
            maxlength="128"
            autocomplete="off"
            bind:value={typed}
            bind:this={nameBox}
            data-testid="haul-share-name"
          />
        </label>
        <Key
          type="submit"
          disabled={busy || typed.trim() === ''}
          data-testid="haul-share-add">Add</Key
        >
      </form>
    {/if}
    {#if problem}<p
        class="share-problem"
        role="alert"
        data-testid="haul-share-problem"
      >
        {problem}
      </p>{/if}
    <p role="status" data-testid="haul-share-said">{said}</p>
  </div>
</SidePanel>

<style>
  .share {
    display: grid;
    gap: 0.8rem;
  }
  .share p {
    margin: 0;
    line-height: 1.5;
  }
  fieldset {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 0.3rem;
    padding: 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  fieldset label {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 2.25rem;
    cursor: pointer;
  }
  fieldset input {
    width: 1.1rem;
    height: 1.1rem;
    margin: 0;
  }
  ul {
    display: grid;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.35rem 0.35rem 0.35rem 0.75rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    overflow-wrap: anywhere;
  }
  form {
    display: flex;
    align-items: end;
    gap: 0.5rem;
  }
  form label {
    display: grid;
    flex: 1;
    gap: 0.3rem;
    min-width: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  form input {
    width: 100%;
    min-height: 2.6rem;
    padding: 0 0.7rem;
    font-size: 0.9rem;
  }
  .share-problem {
    color: var(--danger);
  }
</style>
