<script lang="ts">
  // "Flown past": planets in the member's own journals with life they never
  // sampled, the nearest or the best paid first, each with a way back to it.
  // Read when the view is first opened.
  import { onDestroy, onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    getExobiologyFlownPast,
    type ExobiologyFlownPast,
  } from '$lib/api/client';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import FoundList from '$lib/features/explore/FoundList.svelte';
  import SystemTile from '$lib/features/explore/SystemTile.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import BringButton from './BringButton.svelte';
  import ChanceDial from './ChanceDial.svelte';
  import {
    bonusChip,
    chanceText,
    countedNames,
    FIRST_ROWS,
    millions,
    onDay,
    shortBody,
  } from './exobiology';
  import {
    bySystem,
    inOrder,
    leftOut,
    nearLine,
    placeKnown,
    totalPassed,
    type PassedOrder,
  } from './flown-past';
  import { markedPlanets, planetMarks } from './planet-marks';

  let {
    onbring = null,
  }: {
    /** Opens what brings their journals up to date; null when they are. */
    onbring?: (() => void) | null;
  } = $props();

  let answer = $state.raw<ExobiologyFlownPast | null>(null);
  let failed = $state(false);
  let everyRow = $state(false);
  let now = $state.raw(new Date());
  const asking = new AbortController();

  lookWhileOpen(planetMarks);
  const marks = $derived($markedPlanets);
  let chosen = $state<PassedOrder>('near');
  const order = $derived(answer && placeKnown(answer) ? chosen : 'best');
  const planets = $derived(answer ? inOrder(answer, order) : []);
  const systems = $derived(bySystem(planets, marks));
  const rows = $derived(everyRow ? systems : systems.slice(0, FIRST_ROWS));
  const marked = $derived(
    planets.filter((one) => marks[one.target.body_id]).length,
  );
  const note = $derived(answer && leftOut(answer, order, marked));
  const TONES = { good: 'good', fair: 'plain', poor: 'quiet' } as const;

  onMount(() => void ask());
  onDestroy(() => asking.abort());

  async function ask(): Promise<void> {
    failed = false;
    try {
      answer = await getExobiologyFlownPast(asking.signal);
      now = new Date();
    } catch {
      if (!asking.signal.aborted) failed = true;
    }
  }
</script>

{#if failed}
  <p role="alert" data-testid="exo-flown-problem">
    Your journals could not be read right now.
    <Key onclick={() => void ask()}>Try again</Key>
  </p>
{:else if answer === null}
  <p role="status">Reading your journals…</p>
{:else if !answer.read_to}
  <Panel title="No journals yet" data-testid="exo-flown-empty">
    <p class="words">
      Upload your journals on the <a href={resolve('/account')}>Account page</a> and
      this lists the planets where you counted life and never took a sample.
    </p>
  </Panel>
{:else}
  <div class="summary" data-testid="exo-flown-total">
    <h2>{totalPassed(answer)}</h2>
    {#if nearLine(answer)}
      <p data-testid="exo-flown-near">{nearLine(answer)}</p>
    {/if}
    <p>
      <Term
        label="Not in the journals ED-Finder has"
        help="A sample you took is known here only from your journals. One you lost by dying before you sold it counts as not taken. Systems people live in are left out: the first-time bonus is gone there."
      />, up to {onDay(answer.read_to)}.
      {#if onbring}<BringButton
          words="Bring it up to date"
          onpress={onbring}
        />{:else}<a href={resolve('/account')}>Upload newer ones</a>{/if}
    </p>
    {#if note}<p data-testid="exo-flown-note">{note}</p>{/if}
  </div>

  {#if placeKnown(answer) && answer.planets.length > 1}
    <div class="order">
      <Switch
        label="What comes first"
        options={[
          { value: 'near', text: 'Nearest' },
          { value: 'best', text: 'Best paid' },
        ]}
        value={order}
        onchange={(next) => (chosen = next)}
      />
    </div>
  {/if}
  {#if systems.length > 0}
    <FoundList
      aria-label={`Life you flew past, ${order === 'near' ? 'nearest' : 'best paid'} first`}
      data-testid="exo-flown"
    >
      {#each rows as system, at (system.id64)}
        <li>
          <SystemTile
            name={system.name}
            star={system.planets[0].star?.star_class}
            number={at + 1}
            data-testid="exo-flown-row"
          >
            {#snippet under()}{order === 'best' && system.away
                ? `${system.away} away, passed`
                : 'Passed'} on {system.passedOn}{/snippet}
            {#snippet dial()}<ChanceDial planets={system.planets} />{/snippet}
            <ul class="planets">
              {#each system.planets as planet (planet.body_id)}
                {@const badge = bonusChip(planet, now)}
                <li>
                  <span class="which"
                    ><strong>Planet {shortBody(planet, system.name)}</strong>
                    {#if planet.landing === 'old_record'}<span class="check"
                        >check you can land</span
                      >{/if}
                    <small>{countedNames(planet)}</small></span
                  >
                  <span class="figures"
                    >{chanceText(planet.finds[0])} · {millions(
                      planet.pay_cr,
                      0,
                    )}</span
                  >
                  <Badge tone={TONES[badge.tone]}>{badge.text}</Badge>
                </li>
              {/each}
            </ul>
            <p class="figure">
              {#if order === 'near'}
                <strong>{system.away}</strong>
                <span
                  >{system.known ? 'worth about' : 'if it is there'}
                  {millions(system.worthCr, 0)}</span
                >
              {:else}
                <strong>{millions(system.worthCr, 0)}</strong>
                <span>{system.known ? 'on average' : 'if it is there'}</span>
              {/if}
            </p>
            {#snippet actions()}
              <Key
                href={mapHref(system.id64)}
                aria-label={`Show ${system.name} on the map`}>Show on map</Key
              >
              <Key
                href={resolve(`/system?system=${system.id64}`)}
                aria-label={`Open the page of ${system.name}`}>System page</Key
              >
            {/snippet}
          </SystemTile>
        </li>
      {/each}
    </FoundList>
    {#if rows.length < systems.length}
      <div class="more">
        <Key onclick={() => (everyRow = true)}
          >Show all {systems.length} systems</Key
        >
      </div>
    {/if}
  {/if}
{/if}

<style>
  .summary {
    margin-bottom: 0.9rem;
    padding-inline: 0.35rem;
  }
  h2 {
    margin: 0 0 0.2rem;
    font-size: 1.25rem;
    line-height: 1.2;
  }
  .summary p {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.6;
  }
  .words {
    margin: 0;
    line-height: 1.55;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .planets {
    display: grid;
    align-content: start;
    gap: 0.45rem;
    margin: 0;
    padding: 0.55rem 0.7rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
    font-size: 0.85rem;
    list-style: none;
  }
  .planets li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.15rem 0.7rem;
  }
  .planets li + li {
    padding-top: 0.45rem;
    border-top: 1px solid var(--line);
  }
  .which {
    flex: 1 1 8rem;
    min-width: 0;
  }
  .which small {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .check {
    color: var(--warn);
    font-size: 0.78rem;
  }
  .figures {
    font-variant-numeric: tabular-nums;
    font-weight: 650;
  }
  .figure {
    margin: 0;
    color: var(--text-on-plate);
    font-size: 0.85rem;
  }
  .figure strong {
    margin-right: 0.3rem;
    color: var(--heading-on-plate);
    font-family: var(--font-hud);
    font-size: 1.9rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .order {
    display: flex;
    margin-bottom: 0.9rem;
  }
  .more {
    margin-top: 0.9rem;
    padding-inline: 0.35rem;
  }
</style>
