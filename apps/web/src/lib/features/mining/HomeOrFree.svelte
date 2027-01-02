<script lang="ts">
  // The two ways to sell, weighed: in a system of the power's own, where Frontier
  // takes merits off, or in a free one, where nothing is taken off.
  import Key from '$lib/components/kit/Key.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import { figure, millions } from '$lib/words/figures';
  import type { Trip } from './order';
  import { resolve } from '$app/paths';
  import { CREDITS_A_MERIT, CREDITS_A_MERIT_FREE, MORE_CREDITS } from './rates';
  import Sure from './Sure.svelte';
  import { isOwn } from './sum';
  import {
    meritWords,
    NO_SALE,
    ownWords,
    standsShort,
    whichOne,
  } from './words';

  let {
    ours,
    free,
    first,
    power,
    onshow,
  }: {
    ours: Trip;
    free: Trip;
    /** The one in the large card. */
    first: Trip;
    power: string;
    /** The other one comes into the large card. */
    onshow: (trip: Trip) => void;
  } = $props();

  const verdict = $derived(whichOne(ours, free));
  const own = $derived(ownWords(ours.rates));
  const ownFree = $derived(ownWords(free.rates));
  const perk = $derived(MORE_CREDITS[power]);
  const other = $derived(first.free ? ours : free);
</script>

<Panel title="In ours, or in a free system?" data-testid="ours-or-free">
  <div class="sides">
    <section class:on={!first.free}>
      <h3>{standsShort(ours)}: {ours.mine.system.name}</h3>
      <p class="big">
        {ours.load.holds ? '' : 'up to '}<strong
          >{meritWords(ours.merits)}</strong
        >
        <Sure after="merits" how="worked" />
      </p>
      <p>
        {millions(ours.load.credits)} credits{#if perk}, and your rank with {power}
          adds up to <Sure
            after={`${figure(perk)}%.`}
            how="guess"
            words="Inara's guide says so, for mined goods sold in this power's own systems. Whether it brings merits too is not known."
          />{:else}.{/if}
      </p>
      {#if own}<p>{own}</p>{:else}<p>
          One merit for {figure(CREDITS_A_MERIT.attacked)} credits where it is hard
          pressed,
          {figure(CREDITS_A_MERIT.quiet)} where it is well <Sure
            after="ahead."
            how="seen"
            words="Measured in a member's own sales, 38 sales, 2026."
          />
        </p>{/if}
    </section>
    <section class:on={first.free !== null}>
      <h3>Free: {free.free?.system.name}</h3>
      <p class="big">
        {free.load.holds ? '' : 'up to '}<strong
          >{meritWords(free.merits)}</strong
        >
        <Sure after="merits" how={isOwn(free.rates) ? 'worked' : 'guess'} />
      </p>
      <p>{millions(free.load.credits)} credits.</p>
      {#if ownFree}<p>{ownFree}</p>{:else}<p>
          One merit for about {figure(CREDITS_A_MERIT_FREE)}
          <Sure
            after="credits."
            how="guess"
            words={`Worked out from Frontier's percentages: ${NO_SALE}.`}
          />
        </p>{/if}
    </section>
  </div>
  <div class="so">
    <p><b>{verdict.say}</b> {verdict.why}</p>
    <Key onclick={() => onshow(other)}
      >{other.free ? 'Show the free one' : 'Show ours'}</Key
    >
  </div>
  {#if !own && !ownFree}<p class="own">
      These are our figures, not yours.
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, with the view behind it -->
      <a href={`${resolve('/mining')}?view=runs`}>My runs</a> says how this page can
      go by what your own sales gave.
    </p>{/if}
</Panel>

<style>
  .sides {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.7rem;
  }
  section {
    display: grid;
    gap: 0.25rem;
    align-content: start;
    padding: 0.6rem 0.8rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .on {
    border-color: var(--accent);
  }
  h3,
  p {
    margin: 0;
  }
  h3 {
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1rem;
  }
  .big strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.6rem;
    line-height: 1.15;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .own {
    margin-top: 0.5rem;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .so {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem 1.5rem;
    align-items: center;
    margin-top: 0.7rem;
    font-size: 0.92rem;
    line-height: 1.5;
  }
  .so p {
    flex: 1 1 20rem;
  }
  @media (max-width: 40rem) {
    .sides {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
