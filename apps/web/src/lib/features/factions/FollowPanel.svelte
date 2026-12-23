<script lang="ts">
  // Which faction of the game the member follows: picked from the ones in their
  // own systems, never typed, so that its name is the game's own. Two at most.
  import Key from '$lib/components/kit/Key.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import type { MyFactions } from '$lib/api/client';
  import { figure } from '$lib/words/figures';
  import { follow, MOST_FOLLOWED } from './followed';
  import { factionsIn } from './side';

  let {
    systems,
    followed,
    open,
    trigger,
    onfollowed,
    onclose,
  }: {
    /** The member's own. */
    systems: MyFactions['systems'];
    followed: MyFactions['followed'];
    open: boolean;
    trigger: () => HTMLElement | null | undefined;
    /** One was followed, or no longer is (null), and the account has it. */
    onfollowed: (name: string | null) => Promise<void> | void;
    onclose: () => void;
  } = $props();
  const id = $props.id();

  /** More than this, and there is a box to find one in. */
  const EASILY_READ = 12;
  let find = $state('');
  let busy = $state<string | null>(null);

  const theirs = $derived(followed.map(({ name }) => name));
  const all = $derived(factionsIn(systems, theirs));
  const shown = $derived(
    all.filter(({ name }) =>
      name.toLowerCase().includes(find.trim().toLowerCase()),
    ),
  );
  const full = $derived(theirs.length >= MOST_FOLLOWED);

  async function choose(name: string, on: boolean): Promise<void> {
    busy = name;
    try {
      await follow(name, on);
      await onfollowed(on ? name : null);
    } finally {
      busy = null;
    }
  }
</script>

<SidePanel
  id="follow-panel"
  heading="Follow a faction"
  {open}
  {trigger}
  {onclose}
>
  <div class="follow">
    <p>
      This page then opens on that faction: every system it is in, and what
      needs a look from its side.
    </p>
    <p class="state-copy">
      These are the factions in your systems. You can follow {MOST_FOLLOWED},
      one for each of two commanders.
      {#if full}To follow another, stop following one.{/if}
    </p>
    {#if all.length > EASILY_READ}
      <label for={`${id}-find`}>Find one of these {figure(all.length)}</label>
      <input id={`${id}-find`} type="search" bind:value={find} />
    {/if}
    <ul aria-label="Factions in your systems">
      {#each shown as { name, here, runs } (name)}
        {@const on = theirs.includes(name)}
        <li class:on data-follow={name}>
          <span class="name">{name}</span>
          <small
            >{here === 0
              ? 'In none of your systems'
              : `In ${figure(here)} of your systems${runs > 0 ? `, runs ${figure(runs)}` : ''}`}</small
          >
          <Key
            disabled={busy !== null || (full && !on)}
            aria-label={on ? `Stop following ${name}` : `Follow ${name}`}
            onclick={() => void choose(name, !on)}
            >{on ? 'Stop following' : 'Follow'}</Key
          >
        </li>
      {:else}
        <li>None of them has that in its name.</li>
      {/each}
    </ul>
  </div>
</SidePanel>

<style>
  .follow {
    display: grid;
    gap: 0.6rem;
    font-size: 0.9rem;
    line-height: 1.5;
  }
  p {
    margin: 0;
  }
  label {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0 0.8rem;
    padding: 0.5rem 0.4rem;
    border-bottom: 1px solid var(--line);
  }
  li :global(.kit-key) {
    grid-area: 1 / 2 / span 2;
  }
  .name {
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  .on .name {
    color: var(--name);
  }
  small {
    grid-column: 1;
    color: var(--text-muted);
  }
</style>
