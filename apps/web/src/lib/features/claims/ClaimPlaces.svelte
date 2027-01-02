<script lang="ts">
  // Whose colony it will be: in the box that says where a claim is bought, who
  // runs that station, and the other factions whose stations are in reach. It
  // asks when the box is opened, so a page of results costs nothing more.
  import { createQuery } from '@tanstack/svelte-query';
  import { getClaimPlaces, type ClaimSeller } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import CopyText from '$lib/components/CopyText.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import Term from '$lib/features/explore/Term.svelte';
  import {
    followedFactions,
    followMarks,
  } from '$lib/features/factions/followed';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { figure } from '$lib/words/figures';
  import { lightYearsAway, runBy, WHOSE_HELP } from './can-claim';
  import GoAndClaim from './GoAndClaim.svelte';

  let {
    system,
    name: claimed,
    seller,
    commander,
    now,
  }: {
    /** The system to be claimed. */
    system: Id64;
    /** Its name, or null where it cannot be claimed now: then nobody is sent
     *  there. */
    name: string | null;
    /** The place the box names already. */
    seller: ClaimSeller;
    /** Who claims it, where only one of theirs may. */
    commander?: string;
    now: number;
  } = $props();

  lookWhileOpen(followMarks);
  const answer = createQuery(() => ({
    queryKey: queryKeys.claimPlaces(system),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getClaimPlaces(system, signal),
    staleTime: 5 * 60_000,
    retry: 0,
  }));
  const places = $derived(answer.data?.places ?? []);
  const here = $derived(
    places.find(
      (one) =>
        one.seller.system_id64 === seller.system_id64 &&
        one.seller.station_name === seller.station_name,
    ) ?? null,
  );
  // Those run by a faction the member follows come first, each part nearest
  // first as it was.
  const others = $derived(
    places
      .filter((one) => one !== here)
      .map((place) => ({ place, by: runBy(place, now, $followedFactions) }))
      .sort((one, other) => Number(other.by.yours) - Number(one.by.yours)),
  );
  /** So many before "Show all": in the bubble there can be twenty. */
  const FIRST_FEW = 3;
  let all = $state(false);
  const shown = $derived(all ? others : others.slice(0, FIRST_FEW));
  const first = $derived(runBy(here, now, $followedFactions));
  const more = $derived(answer.data?.more ?? 0);
</script>

<span
  class="whose"
  data-whose-colony={answer.isPending
    ? 'waiting'
    : answer.isError
      ? 'not read'
      : first.of}
>
  {#if answer.isPending}
    <span class="quiet">Looking up who runs it…</span>
  {:else if answer.isError}
    <span
      >Who runs it could not be read just now. See the station's page in the
      game.</span
    >
  {:else if first.of === 'station'}
    <span
      >{first.words}. <Term
        label={first.old
          ? 'The colony will be theirs, if that is still so.'
          : 'The colony will be theirs.'}
        help={WHOSE_HELP}
      /></span
    >
  {:else}
    <span
      >{first.words}. See the station's page in the game for <Term
        label="who runs the station"
        help={WHOSE_HELP}
      />.</span
    >
  {/if}
</span>
{#if others.length}
  <span class="quiet others-head" id={`others-${system}`}
    >Whoever runs the station will run your colony. Others in reach:</span
  >
  <span
    class="others"
    role="list"
    aria-labelledby={`others-${system}`}
    data-claim-others
  >
    {#each shown as { place, by }, at (at)}
      {@const { seller: other } = place}
      {@const name = other.system_name ?? `System ${other.system_id64}`}
      {@const near = other.system_id64 === seller.system_id64}
      <span role="listitem" class:yours={by.yours}>
        {#if by.yours}
          <strong
            >{other.station_name}, {near
              ? 'in the same system'
              : lightYearsAway(other.distance_ly)}, is run by yours</strong
          >
          <span
            >{#if !near}{name}<CopyText text={name} />{/if}
            <span class="quiet">Run by {by.who}</span></span
          >
          {#if claimed !== null}<GoAndClaim
              {system}
              name={claimed}
              seller={other}
              {commander}
              there
            />{/if}
        {:else}
          <strong>{by.words}</strong>
          {#if near}
            <span>{other.station_name}, in the same system</span>
          {:else}
            <span
              >{other.station_name}, {name}<CopyText text={name} />
              <span class="quiet">{lightYearsAway(other.distance_ly)}</span
              ></span
            >
          {/if}
          {#if claimed !== null}<GoAndClaim
              {system}
              name={claimed}
              seller={other}
              {commander}
              brief
            />{/if}
        {/if}
      </span>
    {/each}
  </span>
  {#if others.length > shown.length}<button
      type="button"
      class="all"
      onclick={() => (all = true)}>Show all {figure(others.length)}</button
    >{:else if more > 0}<span class="quiet">And {figure(more)} more.</span>{/if}
{/if}

<style>
  .whose {
    margin-top: 0.4rem;
  }
  .quiet {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .others-head {
    margin-top: 0.4rem;
  }
  /* In the bubble there can be twenty: they scroll, the box does not grow. */
  .others {
    display: grid;
    gap: 0.35rem;
    max-height: 11rem;
    padding-right: 0.4rem;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .others > span {
    display: grid;
    font-size: 0.82rem;
  }
  .others strong {
    color: var(--title);
    font-size: 0.85rem;
  }
  .all {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    font-size: 0.82rem;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .others .yours strong {
    color: var(--ok);
  }
</style>
