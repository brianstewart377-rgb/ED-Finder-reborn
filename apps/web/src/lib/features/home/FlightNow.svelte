<script lang="ts">
  // The front page's large card while the member flies, and not for a build: the
  // next target, its planets with what they pay, what is on board and what the
  // day has brought. With no target near enough it is about where they are, and
  // leads to a new search. With nobody in the game it is about the last flight.
  import type { Snippet } from 'svelte';
  import { Search } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import type { JournalFlightDay, RouteStop } from '$lib/api/client';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import {
    jumpsText,
    listed,
    millions,
    percent,
  } from '$lib/features/exobiology/exobiology';
  import { leg } from '$lib/features/exobiology/good-order';
  import { credits } from '$lib/features/exobiology/my-samples';
  import { ago } from '$lib/words/ago';
  import { lightYears } from '$lib/features/haul/haul';
  import { seenWords } from '$lib/features/ports/ports';
  import { placeIsOld, type Seen } from '$lib/features/last-seen/last-seen';
  import type { MyRouteState } from '$lib/features/route/my-route.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';
  import type { NextTargets, NextTargetStop } from '$lib/persistence/storage';
  import { isOfNow } from './doing';
  import LeadCard from './LeadCard.svelte';

  let {
    who,
    target,
    kept,
    onTrip,
    over = 0,
    route,
    day,
    onBoard,
    now,
  }: {
    who: Seen;
    target: NextTargetStop | null;
    /** The search it is from. */
    kept: NextTargets | null;
    /** The next stop of the trip they fly, which stands above. */
    onTrip: RouteStop | null;
    /** How many before that one are done with, and still next in EDMC. */
    over?: number;
    route: MyRouteState;
    /** The day they flew last. */
    day: JournalFlightDay | null;
    /** What they carry unsold; none where it is not worth a word. */
    onBoard?: Snippet;
    now: Date;
  } = $props();

  const LINES = 3;
  const LIKELY = 0.5;
  const HOUR = 3_600_000;
  const you = $derived(who.commander ?? 'you');
  const plays = $derived(who.plays?.now === true);
  /** They are there now; else they were, and it says when. */
  const there = $derived(plays && !placeIsOld(who, now.valueOf()));
  const where = $derived(
    there
      ? `where ${you} ${who.commander ? 'is' : 'are'} now`
      : `where ${you} ${who.commander ? 'was' : 'were'} ${ago(who.seen_at, now.valueOf())}`,
  );
  const eyebrow = $derived(
    plays
      ? `${isOfNow(who.explored, now) ? 'Exploring' : 'Playing'} now${who.commander ? ` · ${who.commander}` : ''}`
      : `Nobody is playing · ${who.commander ? `${who.commander} flew last` : 'your last flight'}`,
  );
  /** "Sold today", "Sold yesterday", "Sold 12 December": the day they flew last. */
  const when = $derived(day && seenWords(`${day.day}T12:00:00`, now));
  const flew = $derived(
    day &&
      `${day.jumps === 1 ? '1 jump' : `${day.jumps} jumps`}, ${lightYears(day.light_years)}`,
  );
  const way = $derived(
    who.place && target?.place && kept?.range_ly
      ? leg(who.place, target.place, kept.range_ly)
      : null,
  );
  /** They have arrived. */
  const isHere = $derived(target?.id64 === who.system.id64);
  const found = $derived(
    kept && now.valueOf() - Date.parse(kept.found_at) > HOUR
      ? ` Found ${ago(kept.found_at, now.valueOf())}.`
      : '',
  );
  const planets = $derived(target?.planets ?? []);
  const paid = $derived(target?.known ? 'on average' : 'if it is there');
  const worth = $derived(planets.reduce((sum, one) => sum + one.worth_cr, 0));
  const whenThere = $derived(
    planets.reduce((sum, one) => sum + (one.there_cr ?? 0), 0),
  );
  /** The best chance among them; none in a search kept from before this. */
  const chance = $derived(
    planets.reduce<number | null>(
      (best, one) =>
        one.chance === undefined ? best : Math.max(best ?? 0, one.chance),
      null,
    ),
  );
  const most = $derived(Math.max(...planets.map((one) => one.worth_cr), 1));
  /** What the lines above it do not say: how many more, and what all of it pays. */
  const together = $derived(
    [
      ...(planets.length > LINES
        ? [`and ${planets.length - LINES} more planets`]
        : []),
      ...(planets.length > 1 && worth > 0
        ? [`${millions(worth, 0)} together`]
        : []),
      ...(target?.known && worth < whenThere * 0.9
        ? [
            `${millions(whenThere, 0)} if ${planets.length > 1 ? 'all of it' : 'it'} is there`,
          ]
        : []),
    ].join(', '),
  );
  /** As it is in the trip already; else to go into EDMC with these words. */
  const stop = $derived(
    target &&
      (onTrip?.system_id64 === target.id64
        ? onTrip
        : {
            system_id64: target.id64,
            system: target.name,
            words: wordsForAStop(
              `Planet ${listed(
                planets.map((one) => one.name),
                'and',
              )}: ${millions(worth, 0)} ${paid}`,
            ),
          }),
  );
</script>

{#snippet numbers()}
  {@render onBoard?.()}
  {#if day && day.earned_cr > 0}
    <BigNumber
      label={`Sold ${when}`}
      value={day.earned_cr}
      format={credits}
      note={flew ?? ''}
    />
  {:else if day && day.jumps > 0}
    <BigNumber
      label={`Flown ${when}`}
      value={day.light_years}
      format={lightYears}
      note={`${day.jumps === 1 ? '1 jump' : `${day.jumps} jumps`}, nothing sold`}
    />
  {/if}
{/snippet}

{#snippet dial()}
  <Gauge
    value={chance ?? 0}
    max={1}
    text={percent(chance ?? 0)}
    label={planets.length > 1 ? 'best chance' : 'chance'}
    tone={(chance ?? 0) >= LIKELY ? 'good' : 'plain'}
  />
{/snippet}

<LeadCard
  data-testid="now-flight"
  {eyebrow}
  name={target?.name ?? who.system.name}
  system
  read={target && !isHere
    ? `From ${who.system.name}, ${where}.${found}`
    : where.charAt(0).toUpperCase() + where.slice(1)}
  list={target
    ? {
        title: `What to look for, and what it pays ${paid}`,
        testid: 'now-planets',
        rows: planets.slice(0, LINES).map((one) => ({
          id: one.id,
          text: `Planet ${one.name}`,
          figure: millions(one.worth_cr, 0),
          share: one.worth_cr / most,
          note: one.check.replace(/^./u, (first) => first.toUpperCase()),
        })),
        ...(together ? { more: together } : {}),
      }
    : undefined}
  dial={chance === null ? undefined : dial}
  numbers={onBoard || day ? numbers : undefined}
>
  {#snippet under()}
    {#if target}<p class="way" data-testid="now-target-way">
        Next target: {isHere
          ? 'here'
          : `${jumpsText((way ?? target).jumps)}, ${lightYears(way?.ly ?? target.distance_ly)}`}
      </p>{/if}
  {/snippet}
  {#snippet acts()}
    {#if stop}<NextInEdmc {route} {stop} commander={who.fid} {over} main />{/if}
    {#if target || onTrip}
      <Key href={resolve('/exobiology')}>All targets</Key>
    {:else}
      <Key kind="main" href={resolve('/exobiology')}>
        {#snippet icon()}<Search size={18} aria-hidden="true" />{/snippet}
        Look for targets from here
      </Key>
    {/if}
    {#if day && !plays}
      <Key href={resolve(`/map?log=${day.day}` as '/map')}
        >See that flight on the map</Key
      >
    {/if}
  {/snippet}
</LeadCard>

<style>
  .way {
    margin: 0;
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.3rem;
    font-weight: 700;
    line-height: 1.15;
  }
</style>
