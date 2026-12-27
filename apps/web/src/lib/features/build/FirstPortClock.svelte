<script lang="ts">
  // "First port due by about 17 January: 26 days left", wherever a claimed
  // system is shown: its card on Build, Haul and the front page. Amber in the
  // last week. The member can set the day the game shows. For the first day
  // after the claim, by when its beacon is to be placed stands above it.
  import { Timer } from '@lucide/svelte';
  import type { HaulClaim } from '$lib/api/client';
  import BeaconBy from '$lib/features/claims/BeaconBy.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { thisMinute } from '$lib/words/this-minute';
  import { claimMarks, markClaim } from './claim-marks';
  import {
    byWhen,
    claimName,
    clockOf,
    dayText,
    isLate,
    timeLeft,
    whoseCount,
  } from './first-port';

  let {
    claim,
    now: given,
    canLeave = false,
  }: {
    claim: HaulClaim | null | undefined;
    now?: Date;
    /** Offers "No longer mine": the game tells the site of a claim, and not of
     * one that was given up. */
    canLeave?: boolean;
  } = $props();

  const uid = $props.id();
  const now = $derived(given ?? thisMinute());
  const clock = $derived(clockOf(claim, $claimMarks.value, now));
  let setting = $state(false);
  let typed = $state('');

  function open(): void {
    typed = clock ? dayText(clock.day) : '';
    setting = true;
  }
  function keep(event: SubmitEvent): void {
    event.preventDefault();
    if (!claim || !typed) return;
    markClaim(claim, { due: typed });
    setting = false;
  }
  function forget(): void {
    if (claim) markClaim(claim, { due: undefined });
    setting = false;
  }
</script>

{#if claim && clock}
  <div
    class="first-port-clock"
    class:late={isLate(clock)}
    data-testid="first-port-clock"
  >
    <Timer size={17} aria-hidden="true" />
    <div>
      <BeaconBy {claim} {now} />
      <p>
        {clock.daysLeft < 0 ? 'First port was due' : 'First port due by'}
        <span class="day"
          ><Term
            label={byWhen(clock)}
            help={whoseCount(clock)}
          />{#if timeLeft(clock)}:{/if}</span
        >
        <strong>{timeLeft(clock)}</strong>
      </p>
      {#if setting}
        <form onsubmit={keep}>
          <label for={`${uid}-day`}>The day in the game</label>
          <input
            id={`${uid}-day`}
            type="date"
            required
            bind:value={typed}
            {@attach (box) => box.focus()}
          />
          <button type="submit" class="quiet-button">Set</button>
          {#if clock.own}<button
              type="button"
              class="quiet-button"
              onclick={forget}>Back to four weeks</button
            >{/if}
        </form>
      {:else}
        <div class="choices">
          <button type="button" class="as-link" onclick={open}
            >{clock.own ? 'Change the date' : 'Set the date'}</button
          >
          {#if canLeave}<button
              type="button"
              class="as-link"
              aria-label={`No longer mine: ${claimName(claim)}`}
              title="For a claim you gave up or lost. It is taken off your lists in this browser."
              onclick={() => markClaim(claim, { gone: true })}
              >No longer mine</button
            >{/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* On Build the whole card is a link; this lies over it. */
  .first-port-clock {
    position: relative;
    z-index: 1;
    display: flex;
    gap: 0.5rem;
    padding: 0.5rem 0.65rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    background: var(--well-face);
    color: var(--text);
    font-size: 0.85rem;
    line-height: 1.45;
  }
  .first-port-clock > :global(svg) {
    flex: none;
    margin-top: 0.1rem;
    color: var(--accent-hi);
  }
  .first-port-clock :global(.beacon) {
    margin-bottom: 0.4rem;
  }
  .late {
    border-color: var(--warn);
  }
  .late > :global(svg),
  .late p {
    color: var(--warn);
  }
  p {
    margin: 0;
  }
  strong,
  .day {
    white-space: nowrap;
  }
  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1.25rem;
  }
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-top: 0.4rem;
  }
  label {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  input {
    min-height: 2.25rem;
    padding: 0 0.5rem;
    font-size: 0.85rem;
  }
  form button {
    min-height: 2.25rem;
    padding: 0.3rem 0.8rem;
  }
  .as-link {
    min-height: 1.5rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font-size: 0.8rem;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .as-link:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
