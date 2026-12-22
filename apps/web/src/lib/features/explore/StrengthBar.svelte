<script lang="ts">
  // How an economy's strength adds up, for the eye: the port's own start, then
  // one block for each ground slot. The figures stand beside it in words.
  import type { EconomyCardNumbers } from '$lib/api/client';
  import { economyColour } from '$lib/features/plan/economy-presentation';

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
  span {
    flex: 1 1 0;
    border-radius: 3px;
    background: linear-gradient(
      color-mix(in srgb, var(--economy-colour) 62%, var(--text)),
      var(--economy-colour)
    );
  }
  .start {
    background: linear-gradient(
      var(--text),
      color-mix(in srgb, var(--economy-colour) 35%, var(--text))
    );
  }
</style>
