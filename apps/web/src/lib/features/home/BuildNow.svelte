<script lang="ts">
  // The build in hand, on the front page's large card: how far along it is, the
  // three goods it needs most, the trips left, and when it would be done.
  import { ShoppingCart } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import type {
    HaulAnswer,
    HaulBuild,
    HaulCarrierPlace,
  } from '$lib/api/client';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { claimMarks } from '$lib/features/build/claim-marks';
  import { whoseText } from '$lib/features/build/commanders';
  import { clockOf } from '$lib/features/build/first-port';
  import FirstPortClock from '$lib/features/build/FirstPortClock.svelte';
  import BuildPace from '$lib/features/haul/BuildPace.svelte';
  import {
    asOf,
    buildNames,
    percentDone,
    tonnes,
  } from '$lib/features/haul/haul';
  import { nextTrip, tripWords } from '$lib/features/haul/next-trip';
  import LoadAndBring from '$lib/features/route/LoadAndBring.svelte';
  import LeadCard from './LeadCard.svelte';
  import NowSystem from './NowSystem.svelte';
  import { isOfNow } from './doing';
  import { mostNeeded, ownerOf, tripsLeft } from './now';

  let {
    build,
    answer,
    others,
    places,
    now,
  }: {
    build: HaulBuild;
    answer: HaulAnswer;
    /** How many more are being built. */
    others: number;
    /** Where the member's carriers are. */
    places: readonly HaulCarrierPlace[];
    now: Date;
  } = $props();

  const names = $derived(buildNames(build));
  const done = $derived(percentDone(build.progress));
  const needed = $derived(mostNeeded(build));
  const most = $derived(needed.goods[0]?.tonnes ?? 0);
  const buys = $derived(
    needed.what === 'Still to buy' && needed.goods.length > 0,
  );
  const next = $derived(nextTrip(build.needs, answer, ownerOf(build, answer)));
  /** "One trip finishes it. All of it is on your carrier." */
  const trip = $derived(tripWords(next));
  const trips = $derived(next?.last ? null : tripsLeft(build, answer));
  const claim = $derived(
    answer.first_ports?.find((one) => one.system_id64 === build.system_id64) ??
      null,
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
  const haul = $derived(
    build.system_id64 && /^[0-9]{1,20}$/.test(build.system_id64)
      ? `/build/haul?system=${build.system_id64}`
      : '/build/haul',
  );
  const buying = $derived(
    `${haul}${haul.includes('?') ? '&' : '?'}buy=${build.market_id}`,
  );
</script>

<LeadCard
  data-testid="now-build"
  eyebrow={`${isOfNow(build.read_at, now) ? 'Building now' : 'Your build'}${whose ? ` · ${whose}` : ''}`}
  name={names.site}
  read={asOf(build.read_at, now)}
  list={needed.goods.length > 0
    ? {
        // Said once: how much of it there is stands beside it.
        title: next?.aboard ? 'To load' : needed.what,
        testid: 'now-goods',
        rows: needed.goods.map(({ good, tonnes: amount }) => ({
          id: good.symbol,
          text: good.name ?? good.symbol,
          figure: tonnes(amount),
          share: most > 0 ? amount / most : 0,
        })),
        ...(needed.more > 0
          ? {
              more: `and ${needed.more === 1 ? '1 more good' : `${needed.more} more goods`}`,
            }
          : {}),
      }
    : undefined}
  said="Everything is delivered. Dock there to finish it."
  numbers={needed.goods.length > 0 ? numbers : undefined}
>
  {#snippet under()}
    {#if build.system_name}<NowSystem name={build.system_name} />{/if}
    {#if trip}
      <p class="trip" data-testid="now-trip">
        {trip.what}
        {#if trip.where}<span>{trip.where}</span>{/if}
      </p>
    {/if}
  {/snippet}
  {#snippet dial()}
    <Gauge value={done} max={100} text={`${done}%`} label="done" />
  {/snippet}
  {#snippet when()}
    {#if trip && next?.aboard}
      {#each next.trips as { whose, from } (whose)}
        <LoadAndBring loads={from} {whose} site={build} carriers={places} />
      {/each}
    {/if}
    <BuildPace
      {build}
      dueOn={clockOf(claim, $claimMarks.value, now)?.day}
      {now}
    />
    <FirstPortClock {claim} {now} />
  {/snippet}
  {#snippet acts()}
    {#if buys}
      <Key kind="main" href={resolve(buying as '/build/haul')}>
        {#snippet icon()}<ShoppingCart size={19} aria-hidden="true" />{/snippet}
        Where to buy
      </Key>
    {/if}
    <!-- It names the other builds too: there they are added up with it. -->
    <Key
      kind={buys ? 'quiet' : 'main'}
      href={resolve(
        (others > 0 && haul.includes('?')
          ? `${haul}&ticked=all`
          : haul) as '/build/haul',
      )}
      >{others > 0
        ? `Haul, and ${others === 1 ? '1 more build' : `${others} more builds`}`
        : 'Open Haul'}</Key
    >
  {/snippet}
</LeadCard>

{#snippet numbers()}
  <BigNumber
    label="Still to deliver"
    means="still-to-deliver"
    value={build.needs.left_t}
    format={(figure) => tonnes(figure)}
  />
  {#if trips}
    <BigNumber
      label="Trips left"
      value={trips.trips}
      note={`${trips.whose ? `${trips.whose}, ` : ''}hold ${tonnes(trips.hold)}`}
    />
  {/if}
{/snippet}

<style>
  .trip {
    margin: 0.2rem 0;
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.3rem;
    font-weight: 700;
    line-height: 1.2;
  }
  .trip span {
    color: var(--text);
    font-family: var(--font-sans);
    font-size: 1rem;
    font-weight: 400;
  }
</style>
