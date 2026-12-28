<script lang="ts">
  // The box "Your history here" on a system's page: when the member was
  // there and how much of it they have done, by their own journals.
  import type { JournalSystemFirsts } from '$lib/api/client';
  import { starsAndPlanets } from '$lib/domain/stars-and-planets';
  import { eachOf, visitsInWords } from '$lib/galaxy-map/map-content';
  import { firstsOf, NOT_IN_JOURNALS } from './journal-firsts';

  let {
    history,
    bodies,
  }: {
    history: JournalSystemFirsts;
    /** The bodies our data has for the system. */
    bodies: readonly {
      id: number | null;
      name: string;
      bodyType: string | null;
    }[];
  } = $props();

  const uid = $props.id();
  /** Of each commander, where the member has more than one. */
  const each = $derived(eachOf(history.by_commander));
  const visits = $derived({
    visits: history.visits,
    firstVisit: history.first_visited_at,
    lastVisit: history.last_visited_at,
    each,
  });
  const known = $derived(history.bodies.map((body) => body.done));
  const counted = $derived(starsAndPlanets(bodies));
  const scanned = $derived(
    counted.filter((body) => firstsOf(history.bodies, body)?.done.scanned)
      .length,
  );
  const facts = $derived(
    [
      history.every_body_scanned
        ? 'Every body scanned by you'
        : counted.length
          ? `${scanned} of ${counted.length} known ${counted.length === 1 ? 'body' : 'bodies'} scanned`
          : null,
      ...(
        [
          [known.filter((done) => done.mapped).length, 'mapped'],
          [known.filter((done) => done.landed).length, 'landed on'],
          [
            new Set(known.flatMap((done) => done.sampled)).size,
            'species sampled',
          ],
        ] as const
      ).map(([count, words]) => (count ? `${count} ${words}` : null)),
    ].filter((fact) => fact !== null),
  );
</script>

<section class="kit-panel your-history" aria-labelledby={uid} data-your-history>
  <h2 id={uid}>Your history here</h2>
  {#if history.visits === 0}
    <p>{NOT_IN_JOURNALS}.</p>
  {:else}
    <p>
      <span class:wide={each.length > 0}>{visitsInWords(visits)}</span>
      {#if each.length > 0}
        <span class="narrow">{visitsInWords(visits, true)}</span>
      {/if}
    </p>
    <ul>
      {#each facts as fact (fact)}<li>{fact}</li>{/each}
    </ul>
  {/if}
</section>

<style>
  .your-history {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 1rem;
    padding: 0.8rem 1.1rem 0.9rem;
    font-size: 0.9rem;
  }
  h2,
  p,
  ul {
    margin: 0;
  }
  h2 {
    font-size: 1.25rem;
    line-height: 1.15;
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    padding: 0;
    list-style: none;
    color: var(--text-muted);
  }
  /* The same in few words, on a phone. */
  .narrow {
    display: none;
  }
  @media (max-width: 40rem) {
    .wide {
      display: none;
    }
    .narrow {
      display: inline;
    }
  }
</style>
