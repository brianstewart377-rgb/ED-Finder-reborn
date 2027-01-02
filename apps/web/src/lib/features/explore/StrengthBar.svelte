<script lang="ts">
  // How an economy's strength adds up: the port's own start, then one block for
  // each ground slot, and under them what the two kinds of block are.
  import type { EconomyCardNumbers } from '$lib/api/client';
  import {
    economyColour,
    economyPercent,
  } from '$lib/features/plan/economy-presentation';
  import { facilityWords, mainWay } from './economy-words';

  let {
    numbers,
    share = 1,
  }: {
    numbers: EconomyCardNumbers;
    /** How much of the width it fills: less than 1 beside a stronger one. */
    share?: number;
  } = $props();

  const slots = $derived(
    numbers.ground_adds == null ? 0 : numbers.ground_slots_used,
  );
  const build = $derived(
    facilityWords(mainWay(numbers)?.facility_ids.slice(0, 1) ?? []) ||
      'ground build',
  );
</script>

{#if slots > 0}
  <div
    class="strength-bar"
    aria-hidden="true"
    style:--economy-colour={economyColour(numbers.economy)}
    style:width={`${share * 100}%`}
  >
    {#if numbers.port_starts_with > 0}<span
        class="start"
        style:flex-grow={numbers.port_starts_with}
      ></span>{/if}
    {#each Array.from({ length: slots }, (_, slot) => slot) as slot (slot)}
      <span style:flex-grow={numbers.ground_adds}></span>
    {/each}
  </div>
  <p
    class="legend"
    style:--economy-colour={economyColour(numbers.economy)}
    data-strength-legend
  >
    {#if numbers.port_starts_with > 0}<span
        ><i class="start" aria-hidden="true"></i>{economyPercent(
          numbers.port_starts_with,
        )} from the start</span
      >{/if}
    <span
      ><i aria-hidden="true"></i>{economyPercent(numbers.ground_adds ?? 0)} for
      {slots === 1 ? `1 ${build}` : `each ${build}, room for ${slots}`}</span
    >
  </p>
{/if}

<style>
  .strength-bar {
    display: flex;
    gap: 3px;
    max-width: 30rem;
    height: 1.3rem;
    padding: 3px;
    border: 1px solid var(--field-line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  .strength-bar > span {
    flex: 1 1 0;
    border-radius: 3px;
  }
  .strength-bar > span,
  i {
    background: linear-gradient(
      color-mix(in srgb, var(--economy-colour) 62%, var(--text)),
      var(--economy-colour)
    );
  }
  .strength-bar > .start,
  i.start {
    background: linear-gradient(
      var(--text),
      color-mix(in srgb, var(--economy-colour) 35%, var(--text))
    );
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.1rem 1rem;
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  i {
    display: inline-block;
    width: 0.8rem;
    height: 0.8rem;
    margin-right: 0.35rem;
    border-radius: 3px;
    vertical-align: -0.1rem;
  }
</style>
