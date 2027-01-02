<script lang="ts">
  // The build in hand, on the front page's large card: how far along it is, the
  // three goods it needs most, the trips left, and when it would be done.
  import { PackageCheck, ShoppingCart } from '@lucide/svelte';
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
  import { nextStep } from '$lib/features/haul/next-trip';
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
  const buys = $derived(
    needed.what === 'Still to buy' && needed.goods.length > 0,
  );
  const step = $derived(nextStep(build.needs, answer, ownerOf(build, answer)));
  const next = $derived(step.next);
  /** "One trip finishes it. All of it is on your carrier.", or "One load of your
   * carrier finishes it.": what the top of Haul says of it. */
  const words = $derived(step.words);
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
  const inHaul = $derived(`${haul}${haul.includes('?') ? '&' : '?'}`);
  const buying = $derived(`${inHaul}buy=${build.market_id}`);
  /** Haul on this build, with Fill a carrier open. */
  const filling = $derived(`${inHaul}build=${build.market_id}&buy=load`);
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
        bar: 'Bar: delivered so far',
        testid: 'now-goods',
        rows: needed.goods.map(({ good, tonnes: amount }) => ({
          id: good.symbol,
          text: good.name ?? good.symbol,
          figure: tonnes(amount),
          // As the bars in Haul's table: how much of it is there.
          share: good.required > 0 ? good.provided / good.required : 0,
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
  step={words ? whatNext : undefined}
>
  {#snippet under()}
    {#if build.system_name}<NowSystem name={build.system_name} />{/if}
  {/snippet}
  {#snippet dial()}
    <Gauge value={done} max={100} text={`${done}%`} label="done" />
  {/snippet}
  {#snippet when()}
    {#if words && next?.aboard}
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
    <!-- The orange key is the step that is named above, as on Haul. -->
    {#if step.carrier}
      <Key kind="main" href={resolve(filling as '/build/haul')}>
        {#snippet icon()}<PackageCheck size={19} aria-hidden="true" />{/snippet}
        Fill a carrier
      </Key>
    {/if}
    {#if buys}
      <Key
        kind={step.carrier ? 'quiet' : 'main'}
        href={resolve(buying as '/build/haul')}
      >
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

{#snippet whatNext()}
  {@const { what, where, too = '' } = words!}
  <p class="trip" data-testid="now-trip">
    {what}
    {#if where}<span class:figures={step.carrier}
        >{where.replace(too, '').trim()}</span
      >{/if}
    {#if too}<span>{too}</span>{/if}
  </p>
{/snippet}

{#snippet numbers()}
  <BigNumber
    label="Still to deliver"
    means="still-to-deliver"
    value={build.needs.left_t}
    format={(figure) => tonnes(figure)}
  />
  {#if trips}
    <BigNumber
      label={step.carrier ? 'Trips, carrier to site' : 'Trips to the site'}
      value={trips.trips}
      note={`in ${trips.whose ? `${trips.whose}’s` : 'your'} ${tonnes(trips.hold)} ship`}
    />
  {/if}
{/snippet}

<style>
  .trip {
    margin: 0;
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
  /* On a phone the orange key stays on the first screen: Haul has the figures. */
  @media (max-width: 47.5rem) {
    .trip {
      font-size: 1.15rem;
    }
    .trip .figures {
      display: none;
    }
  }
</style>
