<script lang="ts">
  // The one answer: where to mine, where to sell it, what to keep and what that pays
  // in merits, with why. Each figure says how sure it is.
  import { onDestroy } from 'svelte';
  import { asset } from '$app/paths';
  import { Check, Copy, Map as MapIcon, TriangleAlert } from '@lucide/svelte';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import SystemName from '$lib/components/kit/SystemName.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import StopsInEdmc from '$lib/features/route/StopsInEdmc.svelte';
  import { ago } from '$lib/words/ago';
  import { counted, figure, millions } from '$lib/words/figures';
  import { MAY_PAY_LESS, type Line } from './help-words';
  import { atCarrier, aTon, jumpsTo, type Trip } from './order';
  import { LASER_TONS_AN_HOUR, MAY_FAVOUR_MINING } from './rates';
  import RingedPlanet from './RingedPlanet.svelte';
  import { creditsAMerit, isLastWeeks, isOwn, toHundreds } from './sum';
  import Sure, { type HowSure } from './Sure.svelte';
  import {
    asStops,
    demandWords,
    holdsWords,
    isPoor,
    howItStands,
    lsWords,
    meritWords,
    NO_SALE,
    ownWords,
    padWords,
    powerSeen,
    reachWords,
    ringFacts,
    ringName,
    spotWords,
    wayToMine,
  } from './words';

  let {
    trip,
    label,
    here,
    rangeLy,
    hold,
    rate,
    power,
    commander,
    now,
    help,
    onback,
    onnot,
  }: {
    trip: Trip;
    label: string;
    /** The system they are in, by its number. */
    here: string | null;
    rangeLy: number;
    hold: number;
    /** Tons an hour that they typed; null for the page's guess. */
    rate: number | null;
    power: string;
    commander: string | null;
    now: number;
    /** Where it is for the power: why it helps, and what stands in the place of the
     * merits where nobody has measured them. */
    help?: { lines: readonly Line[]; noFigure: string | null };
    /** It was made the first by a press: back to the best. */
    onback?: () => void;
    onnot: () => void;
  } = $props();

  const SKY = `url('${asset('/assets/home-hero-black-hole-960.webp')}')`;
  const COPIED_MS = 1600;
  const system = $derived(trip.mine.system);
  const { free, port, ring, load, stands, rates, merits } = $derived(trip);
  const known = $derived(merits[0] === merits[1]);
  const noFigure = $derived(help?.noFigure ?? null);
  /** Whose it is, where it is another power's. */
  const theirs = $derived(trip.mine.power !== power ? trip.mine.power : null);
  const stops = $derived(asStops(trip));
  const far = $derived(
    system.id64 === here
      ? 'You are here'
      : `${counted(jumpsTo(trip.mine.distance_ly, rangeLy), 'jump')} · ${figure(trip.mine.distance_ly, 1)} ly`,
  );
  const top = $derived(Math.max(...load.goods.map(({ price }) => price)));
  const demand = $derived(demandWords(trip));
  // Of core mining, a poor ring, and away from a hotspot, nobody has a figure for the tons an hour,
  // and none is made up.
  const perHour = $derived(
    noFigure
      ? null
      : (rate ??
          (load.core || !load.hotspots || isPoor(ring)
            ? null
            : LASER_TONS_AN_HOUR)),
  );
  const hourly = $derived(
    perHour === null
      ? null
      : ([
          toHundreds((merits[0] / hold) * perHour),
          toHundreds((merits[1] / hold) * perHour),
        ] as const),
  );
  const [dear, cheap] = $derived(creditsAMerit(rates));
  /** What is said of the member's own sales, where it goes by them. */
  const own = $derived(noFigure ? '' : ownWords(rates));
  /** A free system's figure is a guess until they have sold in one. */
  const guessed = $derived(free !== null && !isOwn(rates));
  const howWorkedOut = $derived(
    own
      ? `The credits at the prices last seen, ${isOwn(rates) ? 'by what your own sales gave' : 'one end by what your own sales gave, the other by our figure'}.${theirs && !rates[0].own?.here ? ` ${MAY_PAY_LESS}` : ''}`
      : free
        ? `The credits at the prices last seen, and one merit for about ${figure(cheap)} credits: Frontier takes 35% off where a system is yours and nothing off here. It is worked out: ${NO_SALE}.`
        : known
          ? `The credits at the prices last seen, and one merit for ${figure(cheap)} credits, as measured in a member's own sales.`
          : `The credits at the prices last seen, and one merit for ${figure(cheap)} to ${figure(dear)} credits: the two rates measured in a member's own sales.`,
  );
  const theWeek = $derived.by((): string => {
    const { undermining, reinforcement, power_seen_at } = trip.mine;
    if (undermining === null || reinforcement === null)
      return 'no figures here';
    return `${figure(undermining)} against it and ${figure(reinforcement)} for it${isLastWeeks(power_seen_at, now) ? ', from before this week' : ''}`;
  });
  /** The other powers that work on a free system, the furthest first. */
  const others = $derived(
    (free?.others ?? [])
      .flatMap(({ power, progress }) => (progress ? [{ power, progress }] : []))
      .toSorted((one, other) => other.progress - one.progress),
  );
  const seenAt = $derived((free ?? trip.mine).power_seen_at);

  let copied = $state<'no' | 'yes' | 'failed'>('no');
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(system.name);
      copied = 'yes';
    } catch {
      copied = 'failed';
    }
    clearTimeout(timer);
    timer = setTimeout(() => (copied = 'no'), COPIED_MS);
  }
  onDestroy(() => clearTimeout(timer));
</script>

{#snippet line(good: boolean, text: string, how: HowSure, words?: string)}
  {@const at = text.lastIndexOf(' ')}
  <li class={good ? 'good' : 'care'}>
    {#if good}<Check size={16} aria-hidden="true" />{:else}<TriangleAlert
        size={16}
        aria-hidden="true"
      />{/if}
    <span
      >{text.slice(0, at)}
      <Sure after={text.slice(at + 1)} {how} {words} /></span
    >
  </li>
{/snippet}

<article
  class="best-mine kit-panel"
  aria-label={`${label}: ${system.name}`}
  tabindex="-1"
  data-testid="best-mine"
>
  <span class="sky cut-frame" aria-hidden="true" style:--sky={SKY}></span>
  <div class="art"><RingedPlanet type={ring.type} /></div>
  <div class="head">
    <p class="label">{label}</p>
    <SystemName name={system.name} level={2} />
    <p class="under">{far} · {holdsWords(trip.mine.state, theirs)}</p>
  </div>

  <ol class="steps">
    <li>
      <span class="n" aria-hidden="true">1</span>
      <div>
        <h3>Mine here</h3>
        <strong>{ringName(ring, system.name)}</strong>
        <p>{ringFacts(ring)} · {lsWords(ring.arrival_ls)}</p>
        <p>{spotWords(trip)} · {wayToMine(trip)}</p>
      </div>
    </li>
    <li>
      <span class="n" aria-hidden="true">2</span>
      <div>
        <h3>Sell there</h3>
        {#if free}<SystemName name={free.system.name} level={4} />{:else}<strong
            >{port.name}</strong
          >{/if}
        <p>
          {free
            ? `${figure(trip.mine.to_ly ?? 0, 1)} ly on, at ${port.name}`
            : 'In the same system'} · {lsWords(port.arrival_ls)}
        </p>
        <p>
          {padWords(port)} ·
          <span class:wrong={trip.old}>price seen {ago(port.seen_at, now)}</span
          >
        </p>
      </div>
    </li>
  </ol>

  <div class="goods">
    <h3>Keep these</h3>
    <table>
      <thead>
        <tr>
          <th scope="col">Good</th>
          <td aria-hidden="true"></td>
          <th scope="col"
            >{aTon(1, rates) === null || noFigure
              ? 'Credits a ton'
              : 'Merits a ton'}</th
          >
          <th scope="col"
            >In the hold <Sure
              how="guess"
              words="How much of each the rocks give. Nobody has measured that for you yet."
            /></th
          >
          <th scope="col">It wants</th>
        </tr>
      </thead>
      <tbody>
        {#each load.goods as good (good.good)}
          <tr>
            <th scope="row">{good.name}</th>
            <td class="bar" aria-hidden="true"
              ><i style:--v={good.price / top}><b></b></i></td
            >
            <td class="fig"
              >{figure(
                (noFigure ? null : aTon(good.price, rates)) ?? good.price,
                0,
              )}</td
            >
            <td class="fig quiet">{figure(good.tons)} t</td>
            <td class="fig quiet" class:wrong={good.taken < good.tons}
              >{figure(good.wanted)} t</td
            >
          </tr>
        {/each}
      </tbody>
    </table>
    <p class="aboard">
      <b>Not onto a carrier:</b> players say that goods which were on one give no
      merits. It is good for fuel and repairs near the ring.
    </p>
  </div>

  <div class="pays">
    {#if noFigure}
      <div class="sum unknown cut-key">
        <span>Merits for a full hold</span>
        <strong>not known</strong>
        <small
          >{noFigure}
          {figure(hold)} t for {millions(load.credits)} credits.</small
        >
      </div>
    {:else if known && !guessed}
      <div class="sum">
        <span class="how-sure"
          ><Sure how="worked" words={howWorkedOut} /> worked out</span
        >
        <BigNumber
          label="Merits, full hold"
          value={merits[0]}
          format={(merit) => figure(merit)}
          note={`${demand.good ? 'about' : 'at most'}: ${figure(hold)} t for ${millions(load.credits)} credits`}
        />
      </div>
    {:else}
      <div class="sum unknown cut-key">
        <span>Merits for a full hold</span>
        <strong
          ><i>{demand.good ? 'about' : 'up to'}</i>
          {meritWords(merits)}</strong
        >
        <small
          ><Sure how={guessed ? 'guess' : 'worked'} words={howWorkedOut} />
          {guessed ? 'Worked out, not measured: ' : ''}{figure(hold)} t for {millions(
            load.credits,
          )} credits</small
        >
      </div>
    {/if}
    {#if own}<p class="own" data-testid="mining-own-rate">{own}</p>{/if}
    {#if hourly && perHour !== null}
      <p class="hour">
        <Sure
          how="guess"
          words={rate
            ? 'With the tons an hour that you typed.'
            : 'Nobody has a figure for the tons a laser miner fills in an hour. You can type your own.'}
        /> about {meritWords(hourly)} an hour, at {figure(perHour)} t an hour
      </p>
    {/if}
    <ul class="why">
      {#each help?.lines ?? [] as one (one.text)}{@render line(
          one.good,
          one.text,
          one.how,
          one.words,
        )}{/each}
      {#if free}
        {#if !help}{@render line(
            others.length === 0 || (free.progress ?? 0) > others[0].progress,
            free.progress === null
              ? 'Your power works on it: how far is not known'
              : `${figure(free.progress * 100, 1)}% of the way${others.length ? `, and ${others[0].power} is at ${figure(others[0].progress * 100, 1)}%` : ', and no other power has begun'}`,
            'seen',
          )}{/if}
        {@render line(
          !trip.reachOpen,
          reachWords(trip, now),
          'worked',
          'That it has to be a Fortified system within 20 ly or a Stronghold within 30, all players say. Frontier has not written it down.',
        )}
      {:else if stands !== 'free' && !theirs}
        {@render line(
          stands === 'attacked',
          howItStands(trip),
          'guess',
          `Frontier writes that it goes by what was done against the system in the last 24 hours. Measured in one member's sales. In a strong system much of it is likely the game's own charge, and no rival's work. Here only the week is known: ${theWeek}.`,
        )}
      {/if}
      {@render line(
        demand.good,
        demand.text,
        'seen',
        demand.good
          ? 'The demand was seen. That four times your tons is enough, players say.'
          : 'The demand was seen. How far the price drops, nobody says.',
      )}
      {#if atCarrier(trip) && !noFigure}{@render line(
          false,
          'Whether a sale at a Stronghold Carrier brings merits is not known',
          'guess',
          'It buys what other ports buy. Nobody has said whether it counts.',
        )}{/if}
      {#if isPoor(ring)}{@render line(
          false,
          `The ring is ${ring.reserve === 'Low' ? 'low' : 'depleted'}: it likely takes longer to fill the hold`,
          'guess',
          'Players say so. How much longer, nobody says.',
        )}{/if}
      {@render line(
        !isLastWeeks(seenAt, now),
        powerSeen(seenAt, now, free?.system.name),
        'seen',
      )}
      {#if MAY_FAVOUR_MINING.includes(power) && !noFigure && !own}{@render line(
          true,
          `${power} may pay more for mining: not counted here`,
          'guess',
          'Lists that players keep name mining as one of the kinds of work this power favours. That would be about half as many merits again.',
        )}{/if}
    </ul>
  </div>

  <div class="acts">
    <Key kind="main" onclick={copy}
      >{#snippet icon()}{#if copied === 'yes'}<Check
            size={17}
            aria-hidden="true"
          />{:else}<Copy size={17} aria-hidden="true" />{/if}{/snippet}<span
        aria-live="polite"
        >{copied === 'yes'
          ? 'Copied'
          : copied === 'failed'
            ? 'Could not copy it here'
            : "Copy the system's name"}</span
      ></Key
    >
    {#if free}<StopsInEdmc
        {stops}
        words="Both stops in EDMC"
        about={`${system.name}, then ${free.system.name}`}
        what="the mine, then the port"
        {commander}
      />{:else}<NextInEdmc stop={stops[0]} {commander} brief />{/if}
    <Key href={mapHref(system.id64)} aria-label={`Show on map: ${system.name}`}
      >{#snippet icon()}<MapIcon size={15} aria-hidden="true" />{/snippet}Show
      on map</Key
    >
    {#if onback}<Key onclick={onback}>Back to the best</Key>{/if}
    <Key onclick={onnot} aria-label={`Not this one: ${system.name}`}
      >Not this one</Key
    >
  </div>
  <p class="not-known">
    <span class="key"><Sure how="seen" /> seen in the game</span>
    <span class="key"><Sure how="worked" /> worked out</span>
    <span class="key"><Sure how="guess" /> a guess</span>
    {#if load.hotspots && !load.core}<span class="rest"
        >We have no list of resource extraction sites. One near the hotspot's
        centre fills the hold faster, players say.</span
      >{/if}
  </p>
</article>

<style>
  .best-mine {
    position: relative;
    isolation: isolate;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 20rem;
    gap: 0.9rem 1.4rem;
    padding: 1.2rem 1.5rem 1rem;
    background: var(--frame-face);
  }
  .best-mine:focus {
    outline: none;
  }
  .best-mine:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 3px;
  }
  .sky {
    position: absolute;
    z-index: -1;
    inset: 0;
    overflow: hidden;
    border-radius: var(--radius-screen);
    background:
      linear-gradient(
        90deg,
        color-mix(in srgb, var(--bg-void) 55%, transparent),
        color-mix(in srgb, var(--bg-void) 90%, transparent) 40%
      ),
      var(--sky) 60% 45% / cover;
  }
  .sky::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: var(--shadow-screen);
  }
  .art {
    position: absolute;
    top: 0.9rem;
    left: 1rem;
    width: 9.5rem;
  }
  .head {
    --name-size: clamp(1.5rem, 2.4vw, 2.3rem);
    grid-column: 1 / 3;
    min-height: 5.6rem;
    padding-left: 10.2rem;
  }
  p {
    margin: 0;
  }
  .label {
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
  }
  .under {
    margin-top: 0.25rem;
    font-size: 0.95rem;
  }
  .steps {
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-column: 1 / 3;
    gap: 0.7rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .steps li {
    display: flex;
    gap: 0.7rem;
    padding: 0.65rem 0.8rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    font-size: 0.85rem;
    line-height: 1.45;
  }
  .n {
    display: grid;
    flex: none;
    place-items: center;
    width: 1.7rem;
    height: 1.7rem;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-text);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
  }
  h3 {
    margin: 0;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.6;
  }
  .steps strong {
    display: block;
    color: var(--name);
    font-size: 1.05rem;
  }
  .steps p {
    color: var(--text-muted);
  }
  .goods {
    grid-column: 1 / 3;
  }
  .aboard {
    margin-top: 0.5rem;
    font-size: 0.85rem;
    line-height: 1.45;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.88rem;
  }
  thead th {
    padding: 0 0 0.15rem;
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 400;
    text-align: right;
  }
  thead th:first-child {
    text-align: left;
  }
  tbody tr {
    border-top: 1px solid var(--line);
  }
  tbody th {
    width: 9rem;
    padding: 0.28rem 0;
    font-weight: 650;
    text-align: left;
  }
  .bar i {
    display: block;
    height: 0.5rem;
    overflow: hidden;
    border-radius: var(--bar-radius);
    background: var(--bar-rest);
    mask-image: var(--bar-cut);
  }
  .bar b {
    display: block;
    width: calc(var(--v) * 100%);
    height: 100%;
    background: var(--bar-face);
  }
  .fig {
    width: 7rem;
    color: var(--neon);
    font-variant-numeric: tabular-nums;
    font-weight: 650;
    text-align: right;
  }
  .fig.quiet {
    width: 5.5rem;
    color: var(--text);
    font-weight: 400;
  }
  .wrong,
  td.fig.wrong {
    color: var(--warn);
  }
  .sum {
    position: relative;
  }
  .pays {
    --big-number-size: 3.6rem;
    display: grid;
    grid-row: 1 / 4;
    grid-column: 3;
    gap: 0.7rem;
    align-content: start;
  }
  .how-sure {
    position: absolute;
    z-index: 1;
    top: 0.65rem;
    right: 0.7rem;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .hour,
  .own {
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .unknown {
    display: grid;
    gap: 0.25rem;
    padding: 0.5rem 0.7rem 0.65rem;
    border: 1px dashed var(--line-strong);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  .unknown span {
    color: var(--heading);
    font-family: var(--font-hud);
    font-weight: 700;
  }
  .unknown strong {
    font-family: var(--font-hud);
    font-size: 1.75rem;
    line-height: 1.1;
  }
  .unknown i {
    font-size: 1.05rem;
    font-style: normal;
  }
  .unknown small {
    color: var(--text);
    font-size: 0.85rem;
    line-height: 1.4;
  }
  .why {
    display: grid;
    gap: 0.45rem;
    margin: 0;
    padding: 0;
    font-size: 0.88rem;
    line-height: 1.4;
    list-style: none;
  }
  .why li {
    display: flex;
    gap: 0.5rem;
  }
  .why :global(svg.lucide) {
    flex: none;
    margin-top: 0.12rem;
    color: var(--ok);
  }
  .why .care :global(svg.lucide) {
    color: var(--warn);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    gap: 0.5rem;
    align-items: center;
  }
  /* What the two stops are, under their key: no wider than it need be. */
  .acts:has(> :global(.go)) {
    align-items: flex-start;
  }
  .acts > :global(.go) {
    max-width: 17rem;
    margin-block: 0;
  }
  .not-known {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    gap: 0.2rem 1rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--line);
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .rest {
    margin-left: auto;
  }
  @container found (max-width: 52rem) {
    .best-mine {
      grid-template-columns: minmax(0, 1fr);
      padding: 0.9rem 0.85rem;
    }
    .best-mine > :not(.sky, .art) {
      grid-column: 1;
      grid-row: auto;
    }
    .art {
      top: 0.7rem;
      left: 0.3rem;
      width: 5.6rem;
    }
    .head {
      min-height: 4rem;
      padding-left: 5.9rem;
    }
    .steps {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.45rem;
    }
    /* The answer first: where and how much, then the rest. */
    .pays {
      display: contents;
    }
    .head {
      order: 0;
    }
    .sum {
      order: 1;
    }
    .steps {
      order: 2;
    }
    .pays :is(.hour, .own),
    .why {
      order: 3;
    }
    .acts {
      order: 4;
    }
    .goods {
      order: 5;
    }
    .not-known {
      order: 6;
    }
    .best-mine {
      --big-number-size: 2.7rem;
      gap: 0.7rem;
    }
    .bar,
    thead td {
      display: none;
    }
    .acts > :global(.main) {
      flex: 1 1 100%;
    }
    .acts > :global(:not(.main)) {
      flex: 1 1 auto;
      padding-inline: 0.5rem;
    }
    .acts > :global(.next-in-edmc) {
      padding-inline: 0;
    }
    .acts > :global(.go) {
      flex: 1 1 100%;
      justify-items: stretch;
      max-width: none;
      padding-inline: 0;
    }
    .acts > :global(.next-in-edmc > .kit-key) {
      flex: 1 1 auto;
    }
    .rest {
      margin-left: 0;
    }
    tbody th {
      width: 5.6rem;
    }
    .fig {
      width: 5.4rem;
    }
    .fig.quiet {
      width: 4.4rem;
    }
  }
</style>
