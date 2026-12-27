<script lang="ts">
  // Where to go for an entry that is not found yet: a few systems in which
  // players have reported it since December 2026, the nearest first. Asked for
  // when the entry is opened, and only then.
  import {
    getExobiologyCodexPlaces,
    type CodexColour,
    type CodexCommander,
    type CodexPlace,
    type CodexRegion,
    type CodexSpecies,
    type ExobiologyCodexPlaces,
  } from '$lib/api/client';
  import { signInEnded } from '$lib/api/while-open';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { pickedCommander } from '$lib/features/build/commanders';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { createTripChanges } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import { lightYears } from '$lib/galaxy-map/flight-log';
  import { commanderShown } from '$lib/persistence/stores';
  import { figureTo } from '$lib/words/figures';
  import { onDay } from '$lib/words/on-day';

  let {
    species,
    colour,
    regions,
    region,
    commanders,
  }: {
    species: CodexSpecies;
    colour: CodexColour | null;
    regions: readonly CodexRegion[];
    /** The region that is chosen on the page. */
    region: number | null;
    commanders: readonly CodexCommander[];
  } = $props();

  const trips = createTripChanges();
  let answer = $state.raw<ExobiologyCodexPlaces | null>(null);
  let trouble = $state.raw<unknown>(null);
  let again = $state(0);
  /** Right after the site was started it takes some looks to read them all. */
  const AGAIN_MS = 4_000;

  const code = $derived(species.code);
  const paint = $derived(colour?.code);
  /** The one they chose to look at, where they have more than one. */
  const whose = $derived(
    pickedCommander(
      $commanderShown.value,
      commanders.map(({ fid, name }) => ({
        commander_name: name,
        journal_fid: fid,
      })),
    )?.journal_fid,
  );
  $effect(() => {
    void again;
    const asking = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    answer = null;
    trouble = null;
    const query = {
      species: code,
      ...(paint ? { colour: paint } : {}),
      ...(region === null ? {} : { region }),
      ...(whose ? { commander: whose } : {}),
    };
    const ask = () =>
      void getExobiologyCodexPlaces(query, asking.signal).then(
        (found) => {
          if (asking.signal.aborted) return;
          answer = found;
          if (found.still_reading) timer = setTimeout(ask, AGAIN_MS);
        },
        (cause: unknown) => {
          if (!asking.signal.aborted) trouble = cause;
        },
      );
    ask();
    return () => {
      asking.abort();
      clearTimeout(timer);
    };
  });

  const nameOf = (id: number | null) =>
    regions.find((one) => one.id === id)?.name ?? '';
  /** None in the chosen region: these are in others. */
  const elsewhere = $derived(
    region !== null &&
      answer !== null &&
      answer.places.every(({ region_id }) => region_id !== region),
  );
  const planetOf = ({ body_name, system_name }: CodexPlace): string | null =>
    !body_name || body_name === system_name
      ? null
      : body_name.startsWith(`${system_name} `)
        ? body_name.slice(system_name.length + 1)
        : body_name;
  /** Where on the planet, to some hundred metres. The game has the two figures on
   * the screen. */
  const spotOf = ({ latitude, longitude }: CodexPlace): string | null =>
    latitude == null || longitude == null
      ? null
      : `${figureTo(latitude, 2)}, ${figureTo(longitude, 2)}`;
  const lineOf = (place: CodexPlace): string =>
    [
      planetOf(place) &&
        `Planet ${planetOf(place)}${spotOf(place) ? ` at ${spotOf(place)}` : ''}`,
      place.region_id !== region && nameOf(place.region_id),
      onDay(place.seen_at),
    ]
      .filter(Boolean)
      .join(', ');
  const what = $derived([species.name, colour?.name].filter(Boolean).join(' '));
  const stopOf = (place: CodexPlace) => ({
    system_id64: place.system_id64,
    system: place.system_name,
    words: planetOf(place)
      ? `${what} on ${planetOf(place)}${spotOf(place) ? ` at ${spotOf(place)}` : ''}`
      : what,
  });
</script>

<section aria-labelledby="codex-places" data-testid="codex-places">
  <h3 id="codex-places">Reported lately</h3>
  {#if trouble}
    <p role="alert">
      {signInEnded(trouble)
        ? 'Sign in again to see where.'
        : 'Where it was reported could not be read right now.'}
      {#if !signInEnded(trouble)}<Key onclick={() => (again += 1)}
          >Try again</Key
        >{/if}
    </p>
  {:else if answer === null}
    <p role="status">Looking for the nearest…</p>
  {:else if answer.still_reading}
    <p role="status">Still reading what players reported…</p>
  {:else if answer.places.length === 0}
    <p>Nobody lately. ED-Finder has listened since December 2026.</p>
  {:else}
    <p>
      {#if elsewhere}Nobody lately in {nameOf(region)}. These are in other
        regions.{/if}
      {answer.near ? `Nearest to ${answer.near} first.` : 'Newest first.'}
      The first-time bonus is probably gone there.
      {#if answer.places.some(spotOf)}The two figures after a planet are
        latitude and longitude.{/if}
    </p>
    <ul>
      {#each answer.places as place (place.system_id64)}
        <li>
          <div class="place">
            <strong
              >{place.system_name}<CopyText text={place.system_name} /></strong
            >
            {#if place.distance_ly != null}<span class="away"
                >{lightYears(place.distance_ly)}</span
              >{/if}
            <small>{lineOf(place)}</small>
          </div>
          <AddToTrip
            stops={[stopOf(place)]}
            about={place.system_name}
            {trips}
            called="My codex"
          />
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  section {
    margin-bottom: 1.2rem;
  }
  h3 {
    margin: 0 0 0.3rem;
    font-size: 1rem;
  }
  p {
    margin: 0 0 0.5rem;
    color: var(--text-muted);
    font-size: 0.86rem;
    line-height: 1.5;
  }
  ul {
    display: grid;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.8rem;
    padding-block: 0.55rem;
    border-bottom: 1px solid var(--line);
  }
  .place {
    display: grid;
    flex: 1 1 12rem;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.1rem 0.8rem;
    align-items: center;
    min-width: 0;
  }
  strong {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .away {
    font-family: var(--font-hud);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  small {
    grid-column: 1 / -1;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
</style>
