<script lang="ts">
  // The build in hand as a tile, while the front page is about something else:
  // how far it is, what is left, and who was there when.
  import { resolve } from '$app/paths';
  import type { HaulAnswer, HaulBuild } from '$lib/api/client';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import { whoseText } from '$lib/features/build/commanders';
  import {
    asOf,
    buildNames,
    percentDone,
    tonnes,
  } from '$lib/features/haul/haul';
  import { nextTrip, tripWords } from '$lib/features/haul/next-trip';
  import NowSystem from './NowSystem.svelte';
  import NowTile from './NowTile.svelte';
  import { ownerOf } from './now';

  let {
    build,
    answer,
    others,
    now,
  }: {
    build: HaulBuild;
    answer: HaulAnswer;
    /** How many more are being built. */
    others: number;
    now: Date;
  } = $props();

  const names = $derived(buildNames(build));
  const done = $derived(percentDone(build.progress));
  const trip = $derived(
    tripWords(nextTrip(build.needs, answer, ownerOf(build, answer))),
  );
  const whose = $derived(
    whoseText(
      {
        fids: build.journal_fid ? [build.journal_fid] : [],
        claimed: answer.claims_known !== false,
      },
      answer.my_commanders ?? [],
    ),
  );
  const href = $derived(
    resolve(
      (build.system_id64 && /^[0-9]{1,20}$/.test(build.system_id64)
        ? `/build/haul?system=${build.system_id64}`
        : '/build/haul') as '/build/haul',
    ),
  );
</script>

{#snippet dial()}
  <Gauge value={done} max={100} text={`${done}%`} label="done" />
{/snippet}

<NowTile
  title={`Building${whose ? `: ${whose}` : ''}`}
  {href}
  {dial}
  data-testid="now-build-tile"
>
  <p class="site">{names.site}</p>
  {#if build.system_name}<NowSystem name={build.system_name} />{/if}
  <p>
    {build.needs.left_t > 0
      ? `${tonnes(build.needs.left_t)} still to deliver`
      : 'Everything is delivered. Dock there to finish it.'}{others > 0
      ? `, and ${others === 1 ? '1 more build' : `${others} more builds`}`
      : ''}
  </p>
  {#if trip}<p>{trip.what}</p>{/if}
  <p class="read">{asOf(build.read_at, now)}</p>
</NowTile>

<style>
  .site {
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  .read {
    font-size: 0.82rem;
  }
</style>
