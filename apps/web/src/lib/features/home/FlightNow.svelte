<script lang="ts">
  // The front page's large card while the member flies, and not for a build: the
  // next target, its planets with what they pay, what is on board and what the
  // day has brought. What is worth a landing in the system they are in comes before
  // any other. With no target near enough it is about where they are, and leads to a
  // new search. With nobody in the game it is about the last flight.
  import type { Snippet } from 'svelte';
  import { Search } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import type { JournalFlightDay, RouteStop } from '$lib/api/client';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import {
    wayWords,
    IF_ALL_THERE,
    listed,
    millions,
    percent,
  } from '$lib/features/exobiology/exobiology';
  import { leg } from '$lib/features/exobiology/good-order';
  import { counted, credits } from '$lib/features/exobiology/my-samples';
  import { ago } from '$lib/words/ago';
  import { lightYears } from '$lib/features/haul/haul';
  import { seenWords } from '$lib/features/ports/ports';
  import { madeByACarrier } from '$lib/words/on-a-carrier';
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
    looking = false,
    nothing = false,
    oncopied,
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
    /** What is here, and the targets from here, are being asked for. */
    looking?: boolean;
    /** It was looked for from here already: with no target there is none. */
    nothing?: boolean;
    /** The next target's name was copied: they fly there. (In EDMC it is a trip.) */
    oncopied?: () => void;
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
  /** Every jump, as the flight log counts them: "6 jumps, 1 of them on a carrier". */
  const jumps = $derived(
    day &&
      [counted(day.jumps, 'jump'), madeByACarrier(day)]
        .filter(Boolean)
        .join(', '),
  );
  /** What a carrier carried them is no flying: it is said after it. */
  const flew = $derived.by(() => {
    if (!day) return null;
    const far = day.carried_ly;
    if (!day.carrier_jumps) return `${jumps}, ${lightYears(day.light_years)}`;
    if (day.carrier_jumps < day.jumps)
      return `${jumps}. Flown ${lightYears(day.light_years)}${far ? `, carried ${lightYears(far)}` : ''}`;
    const aboard = `${counted(day.carrier_jumps, 'jump')} on a carrier`;
    return far ? `${aboard}, ${lightYears(far)}` : aboard;
  });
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
  const isOnTrip = $derived(
    target !== null && onTrip?.system_id64 === target.id64,
  );
  /** How far it is, or that they are there. */
  const wayThere = $derived.by((): string | null => {
    if (!target) return afterThis && 'Next on your trip';
    if (!isHere)
      return `Next target: ${wayWords(way ?? { jumps: target.jumps, ly: target.distance_ly }, false, { between: ', ' })}`;
    if (isOnTrip) return 'You are at your next target';
    const what = target.known ? 'a landing' : 'a look';
    return planets.length === 1
      ? `1 planet here is worth ${what}`
      : `${planets.length} planets here are worth ${what}`;
  });
  /** All of the stop they are at is sampled, and the one after it is on no list of this
   * browser: it is said as the trip has it. */
  const afterThis = $derived(!target && onTrip && over > 0 ? onTrip : null);
  const said = $derived(
    looking
      ? 'Looking for targets from here…'
      : afterThis
        ? (afterThis.words ?? undefined)
        : nothing && !onTrip
          ? 'There is no target left near here.'
          : undefined,
  );
  /** With its key, or by hand. */
  function noticeCopies(name: HTMLElement): () => void {
    const kinds = ['click', 'copy'] as const;
    const notice = ({ type, target: on }: Event) => {
      const copied = type === 'copy' || (on as Element).closest('button');
      if (copied && target && !isHere) oncopied?.();
    };
    for (const kind of kinds) name.addEventListener(kind, notice, true);
    return () => {
      for (const kind of kinds) name.removeEventListener(kind, notice, true);
    };
  }
  const paid = $derived(target?.known ? 'on average' : IF_ALL_THERE);
  const worth = $derived(planets.reduce((sum, one) => sum + one.worth_cr, 0));
  const withBonus = $derived(
    planets.reduce((sum, one) => sum + (one.with_bonus_cr ?? 0), 0),
  );
  /** The best chance among them; none in a search kept from before this. */
  const chance = $derived(
    planets.reduce<number | null>(
      (best, one) =>
        one.chance === undefined ? best : Math.max(best ?? 0, one.chance),
      null,
    ),
  );
  const best = $derived(Math.max(...planets.map((one) => one.worth_cr), 1));
  /** What the lines above it do not say: how many more, and what all of it pays. */
  const together = $derived(
    [
      ...(planets.length > LINES
        ? [`and ${counted(planets.length - LINES, 'more planet')}`]
        : []),
      ...(planets.length > 1 && worth > 0
        ? [`${millions(worth, 0)} together`]
        : []),
      ...(target?.known && withBonus > 0
        ? [`${millions(withBonus, 0)} ${IF_ALL_THERE}`]
        : []),
    ].join(', '),
  );
  /** As it is in the trip already; else to go into EDMC with these words. They need
   * no way to where they are. */
  const stop = $derived.by((): RouteStop | null => {
    if (!target || isOnTrip) return target ? onTrip : afterThis;
    if (isHere) return null;
    return {
      system_id64: target.id64,
      system: target.name,
      words: wordsForAStop(
        `Planet ${listed(
          planets.map((one) => one.name),
          'and',
        )}: ${millions(worth, 0)} ${paid}`,
      ),
    };
  });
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
  {:else if day && day.carrier_jumps > 0}
    {#if day.light_years > 0}
      <BigNumber
        label={`Flown ${when}`}
        value={day.light_years}
        format={lightYears}
        note={`${jumps}${day.carried_ly ? `. Carried ${lightYears(day.carried_ly)}` : ''}`}
      />
    {:else if day.carried_ly > 0}
      <BigNumber
        label={`On a carrier ${when}`}
        value={day.carried_ly}
        format={lightYears}
        note={counted(day.carrier_jumps, 'jump')}
      />
    {/if}
  {:else if day && day.jumps > 0}
    <BigNumber
      label={`Flown ${when}`}
      value={day.light_years}
      format={lightYears}
      note={day.jumps === 1 ? '1 jump' : `${day.jumps} jumps`}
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
  name={target?.name ?? afterThis?.system ?? who.system.name}
  system
  read={(target && !isHere) || afterThis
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
          share: one.worth_cr / best,
          note: one.check.replace(/^./u, (first) => first.toUpperCase()),
        })),
        ...(together ? { more: together } : {}),
      }
    : undefined}
  {said}
  onName={noticeCopies}
  dial={chance === null ? undefined : dial}
  numbers={onBoard || day ? numbers : undefined}
>
  {#snippet under()}
    {#if wayThere}<p class="way" data-testid="now-target-way">
        {wayThere}
      </p>{/if}
  {/snippet}
  {#snippet acts()}
    {#if stop}<NextInEdmc {route} {stop} commander={who.fid} {over} main />{/if}
    {#if target || onTrip || looking}
      <Key href={resolve('/exobiology')}>All targets</Key>
    {:else if nothing}
      <Key kind="main" href={resolve('/exobiology')}
        >Look further on Exobiology</Key
      >
      <Key href={resolve('/exobiology?view=unreported' as '/exobiology')}
        >Where nobody has reported</Key
      >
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
