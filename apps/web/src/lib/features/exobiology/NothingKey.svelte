<script lang="ts">
  // "I sold or lost it all": for a member who sold or lost it where the site
  // could not see. The words are his own, so that the key does not read as
  // something the site tells him. With several commanders who have something
  // it asks of whom first.
  import { tick } from 'svelte';
  import type { ExobiologyHolding, ExobiologyMySamples } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { onDay } from './exobiology';
  import { withSomething, type Saying } from './saying.svelte';

  let {
    answer,
    holding,
    saying,
    explain = false,
  }: {
    answer: ExobiologyMySamples;
    holding: ExobiologyHolding;
    saying: Saying;
    /** Says beside the key what it is for, and how far the site's knowledge
     * goes. Not on the front page's tile, which is small. */
    explain?: boolean;
  } = $props();

  const uid = $props.id();
  const those = $derived(withSomething(answer, holding));
  let asking = $state(false);

  async function say({ journal_fid }: ExobiologyHolding): Promise<void> {
    if (!journal_fid || !(await saying.say(journal_fid, true))) return;
    asking = false;
    // The key may be gone. The line about it is where to go on.
    await tick();
    document.querySelector<HTMLElement>('[data-said-empty]')?.focus();
  }
</script>

{#if those.length > 0}
  <div class="nothing-key" data-testid="nothing-on-board">
    <Key
      disabled={saying.busy}
      data-nothing-key
      aria-expanded={those.length > 1 ? asking : undefined}
      aria-describedby={explain ? `${uid}-why` : undefined}
      onclick={() =>
        those.length > 1 ? (asking = !asking) : void say(those[0])}
      >I sold or lost it all</Key
    >
    {#if asking && those.length > 1}
      <span role="group" aria-labelledby={`${uid}-whom`}>
        <span id={`${uid}-whom`}>For whom?</span>
        {#each those as one (one.journal_fid)}
          <Key disabled={saying.busy} onclick={() => void say(one)}
            >{one.commander}</Key
          >
        {/each}
      </span>
    {/if}
    {#if saying.failed}
      <span role="alert">That could not be kept just now. Try again.</span>
    {/if}
    {#if explain}
      <span class="why" id={`${uid}-why`} data-testid="nothing-on-board-why"
        >For when it is gone and ED-Finder did not see it. ED-Finder goes by
        your journals{holding.journal_fid && holding.read_to
          ? `, up to ${onDay(holding.read_to)}`
          : ''}.</span
      >
    {/if}
  </div>
{/if}

<style>
  .nothing-key,
  [role='group'] {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  span {
    font-size: 0.88rem;
  }
  .why {
    flex-basis: 100%;
    color: var(--text-muted);
  }
</style>
