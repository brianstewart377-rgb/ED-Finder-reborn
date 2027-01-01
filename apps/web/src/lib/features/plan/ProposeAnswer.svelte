<script lang="ts">
  // What the solver found: how much to build, on a slider from the least
  // cargo to the most that can be done, what the chosen layout makes of the
  // system, and one button that puts its builds in the plan. The builds one by
  // one, and the table of every layout, are folded away.
  import { figure } from '$lib/words/figures';
  import type {
    PlanBodiesV1,
    PlanFacilityV1,
    PlanProposalV1,
    PlanProposalsV1,
    PlanStatsV1,
    PlanTotalsV1,
  } from '$lib/api/client';
  import { ratingEconomyLabel } from '$lib/components/system-detail-format';
  import Term from '$lib/features/explore/Term.svelte';
  import TakeDown from './TakeDown.svelte';
  import type { GoodsTable } from './goods';
  import { tonnes } from '$lib/features/haul/haul';
  import { tripsPhrase, tripsShort, type Ships } from './cargo';
  import {
    loadsPhrase,
    loadsShort,
    roomHelp,
    type Carriers,
  } from './carrier-loads';
  import {
    facilityName as nameOf,
    facilityShortName as shortNameOf,
    stepOnBody,
  } from './facility-names';
  import { strengthsInPerCent } from './economy-presentation';
  import { signedPoints } from './header';
  import { locationLabel, midPlace, type PlannerLocation } from './locations';
  import type { PlannerModel } from './model';
  import PeopleWhenFull from './PeopleWhenFull.svelte';
  import { systemPeople } from './population';
  import { PLAN_WORDS } from './presentation';
  import {
    earnsWords,
    fallsShort,
    marketText,
    missedLines,
    percent,
    secondPlace,
    statLabel,
    takeProposal,
    weakLinkNote,
    type StatName,
  } from './propose';
  import { STAT_ROWS, signedStat } from './stats-presentation';

  let {
    result,
    chosen = $bindable(),
    model,
    asked,
    bodies,
    facilities,
    locations,
    systemName,
    ships,
    shipsLoading,
    mayDemolish,
    stats,
    builtSoFar,
    outOfDate,
    taken,
    goods,
    ontake,
  }: {
    result: PlanProposalsV1;
    /** Which layout is shown, from 0. */
    chosen: number;
    model: PlannerModel;
    /** The plan as it was when this was worked out: once the layout is in the
     * plan, it is not counted again on top of it. */
    asked: PlannerModel;
    bodies: PlanBodiesV1;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    systemName: string;
    /** What Haul knows of the member's ships and carriers, for counting trips
     * and loads. */
    ships: (Ships & Carriers) | null;
    shipsLoading: boolean;
    /** Whether this answer was allowed to take builds down. */
    mayDemolish: boolean;
    /** The stats of the whole plan as it was when this was worked out. */
    stats: PlanStatsV1 | null;
    /** The points built so far, as the Summary shows them. */
    builtSoFar: PlanTotalsV1 | null;
    /** The plan or the request has changed since. */
    outOfDate: boolean;
    /** What to say once the layout is in the plan. */
    taken: string;
    /** The goods' names. */
    goods: GoodsTable | null;
    ontake: () => void;
  } = $props();
  const id = $props.id();

  const stops = $derived(result.stops);
  const stop = $derived(stops[Math.min(chosen, stops.length - 1)]);
  const number = $derived(stops.indexOf(stop) + 1);
  /** The people of the plan with this layout in it, once its ports are full,
   * and of the plan as it is. */
  const layout = $derived.by(() => {
    const ids = stop.new_sites.map((site) => site.site_id);
    return takeProposal(asked, result.set_aside, stop, () => ids.shift()!);
  });
  const people = $derived(systemPeople(layout.sites, locations, 'after_plan'));
  const peopleBefore = $derived(
    systemPeople(asked.sites, locations, 'after_plan'),
  );
  const forStats = $derived(stop.targets.length === 0);
  const floors = $derived(stop.floors ?? []);
  const weakNote = $derived(weakLinkNote(stop));
  const missed = $derived(missedLines(result, mayDemolish));
  // Plan's notes on the layout, each said once.
  const notes = $derived([
    ...new Set(stop.notes.map(({ message }) => strengthsInPerCent(message))),
  ]);
  // The layout's own sites, to name a new port that a later step adds to.
  const ownSites = $derived(
    new Map(stop.new_sites.map((site) => [site.site_id, site])),
  );
  /** The stats asked for first, then the rest, as the Summary orders them. */
  const statRows = $derived.by(() => {
    const after = stop.stats;
    if (!after || !stats) return [];
    return STAT_ROWS.map(([key, label]) => ({
      key,
      label,
      before: stats[key],
      after: after[key],
      asked: floors.find((floor) => floor.stat === key) ?? null,
    })).sort((a, b) => Number(!a.asked) - Number(!b.asked));
  });

  const down = $derived(stop.taken_down?.length ?? 0);
  function takeWords(added: number, gone: number): string {
    const these = added === 1 ? 'this build' : `these ${added} builds`;
    if (!gone) return `Add ${these} to my plan`;
    return added
      ? `Demolish ${gone} and add ${these} to my plan`
      : `Mark ${gone} as demolished in my plan`;
  }

  function bodyName(ref: string | null): string {
    return midPlace(locationLabel(ref, locations, bodies, systemName));
  }
  function facilityName(facilityId: string, words = nameOf): string {
    const facility = facilities.find((item) => item.id === facilityId);
    return facility ? words(facility, facilities) : facilityId;
  }
  /** "Coriolis at 7", and for one that is not built yet "the new …". */
  function portName(siteId: string): string {
    const own = model.sites.find((site) => site.site_id === siteId);
    const added = ownSites.get(siteId);
    const port = own ?? (added && { ...added, name: '' });
    if (!port) return siteId;
    const words = stepOnBody(
      port,
      facilities.find((item) => item.id === port.facility_id),
      facilities,
      bodyName(port.body_ref),
      'at',
    );
    return own ? words : `the new ${words}`;
  }
  function ends(item: PlanProposalV1): string {
    const most = forStats ? 'the most there can be' : 'the strongest';
    return item.cheapest && item.strongest
      ? `the cheapest and ${most}`
      : item.cheapest
        ? 'the cheapest'
        : item.strongest
          ? most
          : '';
  }
  function builds(count: number): string {
    return `${figure(count)} new build${count === 1 ? '' : 's'}`;
  }
  // Whether there is any hold to count trips by.
  const counts = $derived(tripsPhrase(1, ships) !== null);
  /** The trips by ship. Two commanders are "or" already, so the carrier's
   * loads then come after a semicolon. */
  const byShip = $derived(tripsPhrase(stop.tonnes, ships));
  function stopText(item: PlanProposalV1, at: number): string {
    const end = ends(item);
    return `Layout ${at} of ${stops.length}${end ? `, ${end}` : ''}: ${builds(item.new_sites.length)}`;
  }
  /** What a step does for what was asked: the stats first, then its strong
   * links, then its weak links, one line for each economy they carry. A port
   * that was not asked about is named only where the step helps to keep its
   * main economy ahead, which may be all it is there for. */
  function adds(site: PlanProposalV1['new_sites'][number]): string[] {
    const forFloors = floors.flatMap((floor) => {
      const added = site.stats?.[floor.stat] ?? 0;
      return added ? [`${statLabel(floor.stat)} ${signedStat(added)}`] : [];
    });
    const asked = new Set(stop.targets.map((target) => target.site_id));
    const strong = site.adds
      .filter((item) => item.link !== 'weak')
      .map((item) =>
        asked.has(item.port_site_id)
          ? `${ratingEconomyLabel(item.economy)} +${percent(item.strength)} at ${portName(item.port_site_id)}`
          : `Helps keep ${ratingEconomyLabel(item.economy)} ahead at ${portName(item.port_site_id)}`,
      );
    const weak: Record<string, string[]> = {};
    for (const item of site.adds)
      if (item.link === 'weak')
        (weak[
          `${ratingEconomyLabel(item.economy)} +${percent(item.strength)}`
        ] ??= []).push(portName(item.port_site_id));
    return [
      ...forFloors,
      ...strong,
      ...Object.entries(weak).map(
        ([what, ports]) =>
          `${what} by weak link at ${ports.length > 2 ? `${ports.length} ports` : ports.join(' and ')}`,
      ),
    ];
  }
  /** Why a step is there that does nothing asked for by itself. */
  function pays(site: PlanProposalV1['new_sites'][number]): string {
    return earnsWords(site) ?? 'Adds nothing to what you asked for.';
  }
  /** A stat's figure in a layout, for the table. */
  function reached(item: PlanProposalV1, stat: StatName): string {
    const floor = item.floors?.find((one) => one.stat === stat);
    return floor ? signedStat(floor.reached) : '';
  }
</script>

{#snippet pointsRow(words: string, points: PlanTotalsV1)}
  <div>
    <dt>{words}</dt>
    <dd>
      <span>T2 <strong>{signedPoints(points.t2)}</strong></span>
      <span>T3 <strong>{signedPoints(points.t3)}</strong></span>
    </dd>
  </div>
{/snippet}

<div
  class="propose-answer"
  class:stale={outOfDate && !taken}
  data-testid="plan-propose-result"
>
  {#if missed.stats}
    <p class="plan-error" data-testid="plan-propose-missed-stats">
      {missed.stats}
    </p>
  {/if}
  {#if missed.markets}
    <p class="plan-error" data-testid="plan-propose-missed">
      {missed.markets}
    </p>
  {/if}
  {#if stops.length > 1}
    <div class="plan-propose-slider">
      <label for={`${id}-slider`}>How much to build</label>
      <input
        id={`${id}-slider`}
        type="range"
        min="0"
        max={stops.length - 1}
        step="1"
        bind:value={chosen}
        aria-valuetext={stopText(stop, number)}
        data-testid="plan-propose-slider"
      />
      <div aria-hidden="true">
        <span>Cheapest</span><span>{forStats ? 'Most' : 'Strongest'}</span>
      </div>
    </div>
  {/if}

  <div class="plan-propose-stop" data-testid="plan-propose-stop">
    <h3>
      <span class="plan-sr-only">{stopText(stop, number)}</span>
      <span aria-hidden="true"
        ><strong>{figure(stop.new_sites.length)}</strong>
        new build{stop.new_sites.length === 1 ? '' : 's'}</span
      >
    </h3>
    <p class="haul" data-testid="plan-propose-haul">
      {#if byShip}About {byShip}{byShip.includes(' or ') ? ';' : ','} or{:else}About{/if}
      {loadsPhrase(stop.tonnes, ships)}: {tonnes(stop.tonnes)} of cargo.
      {#if !counts && !shipsLoading}Trips are counted once Haul knows your
        ship's hold size.{/if}
    </p>

    {#if statRows.length > 0}
      <table class="stats" data-testid="plan-propose-stats">
        <caption>{PLAN_WORDS.afterThePlan}</caption>
        <thead>
          <tr>
            <th scope="col"><span class="plan-sr-only">Stat</span></th>
            <th scope="col">Your plan now</th>
            <th scope="col">With these</th>
          </tr>
        </thead>
        <tbody>
          {#each statRows as row (row.key)}
            <tr class:asked={row.asked} data-propose-result-stat={row.key}>
              <th scope="row"
                >{row.label}{#if row.asked}<small
                    class:short={row.asked.short_by > 0}
                    >{row.asked.short_by > 0
                      ? `${signedStat(row.asked.short_by).slice(1)} short of ${signedStat(row.asked.at_least)}`
                      : `you asked for ${signedStat(row.asked.at_least)}`}</small
                  >{/if}</th
              >
              <td>{signedStat(row.before)}</td>
              <td
                ><strong
                  class:up={row.after > row.before}
                  class:down={row.after < row.before}
                  >{signedStat(row.after)}</strong
                ></td
              >
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}

    {#if people.ports.length || people.leftOut}
      <div class="population" data-testid="plan-propose-people">
        <PeopleWhenFull {people} before={peopleBefore} name={portName} />
      </div>
    {/if}

    {#if stop.targets.length > 0}
      <ul class="plan-propose-markets" aria-label="The ports you asked about">
        {#each stop.targets as target (target.site_id)}
          {@const second = secondPlace(target)}
          <li>
            <strong>{portName(target.site_id)}:</strong>
            {marketText(target.economies)}
            {#if second}<small data-propose-second>{second}</small>{/if}
            {#each target.short_by as short (short.lead)}
              <span class="plan-error"
                >Not reached: {short.lead}, short by {percent(short.by)}.</span
              >
            {/each}
          </li>
        {/each}
      </ul>
    {/if}
    {#if weakNote}
      <p class="plan-muted" data-testid="plan-propose-weak">{weakNote}</p>
    {/if}
    <dl
      class="plan-propose-points"
      aria-label="Construction points"
      data-testid="plan-propose-points"
    >
      {#if builtSoFar}{@render pointsRow(PLAN_WORDS.now, builtSoFar)}{/if}
      {@render pointsRow(
        `${PLAN_WORDS.afterThePlan}, with these builds`,
        stop.points_after,
      )}
    </dl>
    {#if !stop.proven}
      <p class="plan-muted">
        The time ran out on this layout: it is the best found so far, not proven
        the best.
      </p>
    {/if}

    <TakeDown {stop} {facilities} table={goods} {portName} />
    {#if taken}
      <p
        class="done"
        role="status"
        tabindex="-1"
        data-propose-taken
        data-testid="plan-propose-taken"
      >
        {taken}
      </p>
    {:else if stop.new_sites.length + down === 0 && fallsShort(stop)}
      <p class="plan-muted" data-testid="plan-propose-nothing">
        This layout adds nothing to your plan.
      </p>
    {:else if stop.new_sites.length + down === 0}
      <p class="done" data-testid="plan-propose-nothing">
        Nothing more needs building: your plan already has what you asked for.
      </p>
    {:else}
      <button
        type="button"
        class="plan-propose-take"
        data-testid="plan-propose-take"
        disabled={outOfDate}
        onclick={ontake}>{takeWords(stop.new_sites.length, down)}</button
      >
    {/if}

    {#if stop.new_sites.length > 0}
      <details open={stop.new_sites.length <= 12}>
        <summary>What to build, in order</summary>
        <ol class="plan-propose-steps" data-testid="plan-propose-steps">
          {#each stop.new_sites as site (site.site_id)}
            {@const does = adds(site)}
            <li>
              <span
                >{facilityName(site.facility_id, shortNameOf)} at {bodyName(
                  site.body_ref,
                )} ({site.slot_kind === 'surface' ? 'ground' : 'orbit'})</span
              >
              <span class="plan-muted">
                {#if site.role === 'port'}Becomes the port there.{/if}
                {#if does.length > 0}{does.join(
                    '; ',
                  )}.{:else if site.role !== 'port'}{pays(site)}{/if}
                {#if site.on_predicted_slots}A guess: the ground-slot count
                  there is a prediction.{/if}
                <span class="whole">{tonnes(site.tonnes)}.</span>
              </span>
            </li>
          {/each}
        </ol>
      </details>
    {/if}
  </div>

  {#if notes.length > 0}
    <details>
      <summary>Notes on this layout ({notes.length})</summary>
      <ul class="plan-propose-notes">
        {#each notes as note (note)}<li>{note}</li>{/each}
      </ul>
    </details>
  {/if}

  {#if stops.length > 1}
    <details data-testid="plan-propose-compare">
      <summary>Compare all {stops.length} layouts</summary>
      <div class="plan-propose-table">
        <table data-testid="plan-propose-stops">
          <caption class="plan-sr-only"
            >The {stops.length} layouts, cheapest first</caption
          >
          <thead>
            <tr>
              <th scope="col">Layout</th>
              <th scope="col">New builds</th>
              {#each floors as floor (floor.stat)}
                <th scope="col">{statLabel(floor.stat)}</th>
              {/each}
              {#each stop.targets as target (target.site_id)}
                <th scope="col"
                  >{ratingEconomyLabel(target.first)} at {bodyName(
                    target.body_ref,
                  )}</th
                >
              {/each}
              <th scope="col">Trips</th>
              <th scope="col">Carrier loads</th>
              <th scope="col">Cargo</th>
            </tr>
          </thead>
          <tbody>
            {#each stops as item, index (index)}
              <tr
                class:chosen={item === stop}
                aria-current={item === stop ? 'true' : undefined}
              >
                <th scope="row">
                  <button
                    type="button"
                    aria-pressed={item === stop}
                    onclick={() => (chosen = index)}
                    >{index + 1}{ends(item) ? ` (${ends(item)})` : ''}</button
                  >
                </th>
                <td>{figure(item.new_sites.length)}</td>
                {#each floors as floor (floor.stat)}
                  <td>{reached(item, floor.stat)}</td>
                {/each}
                {#each item.targets as target (target.site_id)}
                  <td
                    >{percent(
                      target.economies.find(
                        (economy) => economy.name === target.first,
                      )?.strength ?? 0,
                    )}</td
                  >
                {/each}
                <td>{tripsShort(item.tonnes, ships) ?? 'not known'}</td>
                <td>{loadsShort(item.tonnes, ships)}</td>
                <td>{tonnes(item.tonnes)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </details>
  {/if}
  {#if result.left_out > 0}
    <p class="plan-muted" data-testid="plan-propose-left-out">
      {result.left_out === 1
        ? 'One cheaper layout is not shown: it saves'
        : `${result.left_out} cheaper layouts are not shown: each saves`}
      under 1% of the cargo of the next one.
    </p>
  {/if}
  {#if !result.complete}
    <p class="plan-muted" data-testid="plan-propose-incomplete">
      The time ran out before every layout was worked out. These are the ones
      that were.
    </p>
  {/if}
  <p class="plan-muted small-print" data-testid="plan-propose-small-print">
    <Term
      label={`Worked out in ${result.seconds.toFixed(1)} s`}
      help={`A maths solver looked for the best layouts your slots, points and links allow, and Plan checked each one it shows. It never puts a second port in orbit, or on the ground, at one body. Cargo figures are estimates, as under Cargo for planned builds. ${roomHelp(ships)}`}
    />
  </p>
</div>

<style>
  .propose-answer,
  .plan-propose-stop {
    display: grid;
    gap: 0.9rem;
    min-width: 0;
  }
  .propose-answer p {
    margin: 0;
  }
  h3 {
    margin: 0;
    font-family: var(--font-hud);
    font-size: 1.2rem;
    font-weight: 700;
    line-height: 1;
  }
  h3 strong {
    color: var(--number);
    font-size: 2.8rem;
    font-variant-numeric: tabular-nums;
    text-shadow: var(--number-glow);
  }
  .haul {
    font-size: 0.9rem;
  }
  .plan-propose-slider {
    display: grid;
    gap: 0.35rem;
  }
  .plan-propose-slider label {
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
  }
  .plan-propose-slider input {
    width: 100%;
    accent-color: var(--accent);
  }
  .plan-propose-slider div {
    display: flex;
    justify-content: space-between;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .stats {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  .stats caption {
    position: absolute;
    overflow: hidden;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
  }
  .stats th,
  .stats td {
    padding: 0.4rem 0.2rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
  }
  .stats td {
    white-space: nowrap;
  }
  .stats th:first-child {
    text-align: left;
  }
  .stats thead th {
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 400;
  }
  .stats tbody th {
    font-weight: 400;
  }
  .stats td strong {
    font-family: var(--font-hud);
    font-size: 1.15rem;
  }
  .stats tr.asked th,
  .stats tr.asked td {
    background: var(--neon-soft);
  }
  .stats tr.asked th {
    padding-left: 0.6rem;
    font-weight: 700;
  }
  .stats tr.asked td:last-child {
    padding-right: 0.6rem;
  }
  .stats tr.asked td strong {
    font-size: 1.5rem;
  }
  .stats small {
    display: block;
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 400;
  }
  .stats small.short {
    color: var(--warn);
  }
  .up {
    color: var(--ok);
  }
  .down {
    color: var(--warn);
  }
  .plan-propose-markets,
  .plan-propose-notes {
    display: grid;
    gap: 0.4rem;
    margin: 0;
    padding-left: 1.1rem;
    font-size: 0.9rem;
  }
  .plan-propose-markets small {
    display: block;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .plan-propose-markets .plan-error {
    display: inline-block;
    padding: 0.1rem 0.35rem;
  }
  .plan-propose-points {
    display: grid;
    gap: 0.3rem;
    margin: 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .plan-propose-points div {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
  }
  .plan-propose-points dd {
    display: flex;
    flex: none;
    gap: 0.9rem;
    margin: 0;
  }
  .plan-propose-points strong {
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .done {
    padding: 0.7rem 0.9rem;
    border: 1px solid var(--badge-good-line);
    border-radius: var(--radius);
    background: var(--badge-good-face);
    color: var(--badge-good-text);
  }
  summary {
    width: fit-content;
    font-size: 0.9rem;
    font-weight: 650;
    cursor: pointer;
  }
  .plan-propose-steps {
    margin: 0.5rem 0 0;
    padding-left: 1.6rem;
    list-style: decimal;
    font-size: 0.88rem;
  }
  .plan-propose-steps li {
    padding: 0.3rem 0;
  }
  .plan-propose-steps li span + span {
    display: block;
    font-size: 0.8rem;
  }
  .plan-propose-steps li .whole {
    display: inline;
    white-space: nowrap;
  }
  /* A wide table scrolls by itself; the page never does. */
  .plan-propose-table {
    margin-top: 0.5rem;
    overflow-x: auto;
  }
  .plan-propose-table table {
    border-collapse: collapse;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  .plan-propose-table th,
  .plan-propose-table td {
    padding: 0.25rem 0.6rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
    white-space: nowrap;
  }
  .plan-propose-table th:first-child {
    text-align: left;
  }
  .plan-propose-table tr.chosen {
    background: var(--neon-soft);
  }
  .plan-propose-table button {
    padding: 0.15rem 0.5rem;
    font-size: 0.85rem;
  }
  .small-print {
    font-size: 0.78rem;
  }
</style>
