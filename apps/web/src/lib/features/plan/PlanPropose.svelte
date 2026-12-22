<script lang="ts">
  // Plan proposes builds (roadmap S5). The member says what each port should
  // sell; the solver's route gives a range of layouts, from the cheapest
  // that gives every port its market to the strongest; a slider picks one,
  // and a button takes its steps into the plan. Each stop leads with how
  // many builds it is and what they add; trips, carrier loads and tonnes
  // come after.
  import { createQuery } from '@tanstack/svelte-query';
  import { onDestroy } from 'svelte';
  import {
    ApiError,
    getHaul,
    proposeV3Plan,
    type PlanBodiesV1,
    type PlanFacilityV1,
    type PlanProposalV1,
    type PlanProposalsV1,
    type PlanRequestV1,
    type PlanTotalsV1,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { ratingEconomyLabel } from '$lib/components/system-detail-format';
  import { ECONOMY_NAMES } from '$lib/features/explore/economy-state';
  import { tonnes } from '$lib/features/haul/haul';
  import { HAUL_HOLD_KEY, tripsPhrase, tripsShort } from './cargo';
  import { locationLabel, type PlannerLocation } from './locations';
  import { signedPoints } from './header';
  import type { PlannerModel, PlannerSite } from './model';
  import { PLAN_WORDS } from './presentation';
  import {
    CARRIER_TONNES,
    DEFAULT_SWITCHES,
    askBodies,
    carrierLoads,
    emptyAsk,
    marketText,
    weakLinkNote,
    percent,
    predictedSurfaceRefs,
    remember,
    remembered,
    toProposeRequest,
    withoutOrbitalCount,
    type Ask,
    type AskBody,
    type ProposeSwitches,
  } from './propose';

  let {
    model,
    bodies,
    facilities,
    locations,
    systemName,
    request,
    builtSoFar,
    ontake,
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    systemName: string;
    /** What the page sends to be checked. */
    request: PlanRequestV1 | null;
    /** The points the Summary shows as built so far; null while they are not
     * known. Not the answer's `points_before`, which counts what is being
     * built as finished. */
    builtSoFar: PlanTotalsV1 | null;
    /** Take a layout into the plan; false when the plan could not be changed. */
    ontake: (setAside: string[], stop: PlanProposalV1) => boolean;
  } = $props();
  const id = $props.id();

  const GENERAL = 'Plan could not work this out just now. Try again shortly.';
  const SIGN_IN =
    'Sign in, with the button above, to have Plan propose builds.';

  let asks = $state<Ask[]>([emptyAsk()]);
  let switches = $state<ProposeSwitches>({ ...DEFAULT_SWITCHES });
  let result = $state<PlanProposalsV1 | null>(null);
  let resultFor = $state('');
  let error = $state('');
  let busy = $state(false);
  let chosen = $state(0);
  let taken = $state('');
  // Said to a screen reader when the layouts arrive.
  let announcement = $state('');
  let loadedFor = '';
  let controller: AbortController | null = null;
  onDestroy(() => controller?.abort());

  $effect.pre(() => {
    // Another system: what was asked for it last, and nothing worked out.
    const system = model.system_id64;
    if (system === loadedFor) return;
    loadedFor = system;
    const kept = remembered(system);
    asks = kept.asks;
    switches = kept.switches;
    controller?.abort();
    result = null;
    resultFor = '';
    error = '';
    taken = '';
    announcement = '';
    busy = false;
  });
  $effect(() => {
    remember(model.system_id64, {
      asks: $state.snapshot(asks),
      switches: $state.snapshot(switches),
    });
  });

  const haul = createQuery(() => ({
    queryKey: HAUL_HOLD_KEY,
    queryFn: ({ signal }) => getHaul(signal),
    enabled: $auth.authenticated,
    staleTime: 60_000,
    retry: false,
  }));
  // What Haul knows of the member's ships, for counting trips; a guest has
  // none.
  const ships = $derived($auth.authenticated ? (haul.data ?? null) : null);
  const hasFacts = $derived(bodies.economy_facts_generation_id != null);
  const places = $derived(
    request ? askBodies(model, facilities, request, switches.keepPlanned) : [],
  );
  // Where a market can be asked for: a body with a port, or with a slot
  // of a known count where one could be founded.
  const choices = $derived(
    places.filter((place) => {
      const body = request?.bodies?.find(
        (item) => item.body_ref === place.body_ref,
      );
      return (
        place.orbital.length + place.surface.length > 0 ||
        (body?.orbital_slots ?? 0) > 0 ||
        (body?.is_landable === true && (body.surface_slots ?? 0) > 0)
      );
    }),
  );
  const predicted = $derived(
    request ? predictedSurfaceRefs(model, bodies, request) : [],
  );
  const asking = $derived(
    request ? toProposeRequest(request, predicted, asks, switches) : null,
  );
  const askingKey = $derived(asking ? JSON.stringify(asking) : '');
  const planned = $derived(
    model.sites.filter((site, index) => index > 0 && site.status === 'planned')
      .length,
  );
  const noOrbitalCount = $derived(
    request ? withoutOrbitalCount(request, locations) : 0,
  );
  const canAsk = $derived(
    $auth.authenticated &&
      hasFacts &&
      !!asking &&
      asking.plan.sites.length > 0 &&
      asking.targets.length > 0 &&
      !busy,
  );
  const outOfDate = $derived(!!result && resultFor !== askingKey);
  const stops = $derived(result?.stops ?? []);
  const stop = $derived(stops[Math.min(chosen, stops.length - 1)] ?? null);
  const weakNote = $derived(stop ? weakLinkNote(stop) : null);
  const stopNumber = $derived(stop ? stops.indexOf(stop) + 1 : 0);
  // Plan's notes on the layout, each said once.
  const notes = $derived([
    ...new Set((stop?.notes ?? []).map((note) => note.message)),
  ]);
  // The stop's own sites, to name a new port that a later step adds to.
  const ownSites = $derived(
    new Map((stop?.new_sites ?? []).map((site) => [site.site_id, site])),
  );

  function bodyName(ref: string | null): string {
    return locationLabel(ref, locations, bodies, systemName);
  }
  function facilityName(facilityId: string): string {
    return (
      facilities.find((facility) => facility.id === facilityId)?.name ??
      facilityId
    );
  }
  function siteName(site: PlannerSite): string {
    return site.name || facilityName(site.facility_id);
  }
  function placeLabel(place: AskBody): string {
    const ports = [...place.orbital, ...place.surface];
    const what = ports.length
      ? ports.map(siteName).join(' and ')
      : 'no port yet, one would be founded';
    return `${bodyName(place.body_ref)}: ${what}`;
  }
  function portName(siteId: string): string {
    const own = model.sites.find((site) => site.site_id === siteId);
    if (own) return `${siteName(own)} at ${bodyName(own.body_ref)}`;
    const added = ownSites.get(siteId);
    return added
      ? `the new ${facilityName(added.facility_id)} at ${bodyName(added.body_ref)}`
      : siteId;
  }
  function targetName(target: PlanProposalV1['targets'][number]): string {
    return portName(target.site_id);
  }
  function ends(item: PlanProposalV1): string {
    return item.cheapest && item.strongest
      ? 'the cheapest and the strongest'
      : item.cheapest
        ? 'the cheapest'
        : item.strongest
          ? 'the strongest'
          : '';
  }
  function builds(count: number): string {
    return `${count.toLocaleString('en')} new build${count === 1 ? '' : 's'}`;
  }
  function loads(amount: number): string {
    const count = carrierLoads(amount);
    return `${count.toLocaleString('en')} carrier load${count === 1 ? '' : 's'}`;
  }
  // Whether there is any hold to count trips by.
  const counts = $derived(tripsPhrase(1, ships) !== null);
  function stopText(item: PlanProposalV1, number: number): string {
    const end = ends(item);
    return `Layout ${number} of ${stops.length}${end ? `, ${end}` : ''}: ${builds(item.new_sites.length)}`;
  }
  /** What a step does for the ports asked about: its strong links first,
   * then its weak links, one line for each economy they carry. */
  function adds(site: PlanProposalV1['new_sites'][number]): string[] {
    const strong = site.adds
      .filter((item) => item.link !== 'weak')
      .map(
        (item) =>
          `${ratingEconomyLabel(item.economy)} +${percent(item.strength)} at ${portName(item.port_site_id)}`,
      );
    const weak: Record<string, string[]> = {};
    for (const item of site.adds)
      if (item.link === 'weak')
        (weak[
          `${ratingEconomyLabel(item.economy)} +${percent(item.strength)}`
        ] ??= []).push(portName(item.port_site_id));
    return [
      ...strong,
      ...Object.entries(weak).map(
        ([what, ports]) =>
          `${what} by weak link at ${ports.length > 2 ? `${ports.length} ports` : ports.join(' and ')}`,
      ),
    ];
  }

  /** The solver names a body by its reference; a member knows its name. */
  function inWords(message: string): string {
    return message.replace(/'([^']+)'/g, (whole, ref: string) =>
      request?.bodies?.some((body) => body.body_ref === ref)
        ? bodyName(ref)
        : whole,
    );
  }
  function why(cause: unknown): string {
    if (!(cause instanceof ApiError)) return GENERAL;
    const body = cause.body as
      { message?: unknown; detail?: unknown } | null | undefined;
    if (cause.status === 400 && typeof body?.message === 'string')
      return inWords(body.message);
    if (cause.status === 401) return SIGN_IN;
    if (cause.status === 429)
      return 'That is too many requests in a minute. Wait a little, then try again.';
    if (
      (cause.status === 500 || cause.status === 503) &&
      typeof body?.detail === 'string'
    )
      return body.detail;
    return GENERAL;
  }

  async function propose(): Promise<void> {
    if (!asking || !canAsk) return;
    const sent = asking;
    const key = askingKey;
    controller?.abort();
    const own = (controller = new AbortController());
    busy = true;
    error = '';
    taken = '';
    announcement = '';
    try {
      const found = await proposeV3Plan(sent, own.signal);
      if (own.signal.aborted) return;
      result = found;
      resultFor = key;
      // The owner builds to the strongest end, so that is where it opens.
      chosen = found.stops.length - 1;
      announcement =
        found.stops.length === 1
          ? 'One layout worked out.'
          : `${found.stops.length} layouts worked out. The strongest is shown.`;
    } catch (cause) {
      if (own.signal.aborted) return;
      error = why(cause);
    } finally {
      if (controller === own) busy = false;
    }
  }

  function take(): void {
    if (!result || !stop || outOfDate) return;
    const count = stop.new_sites.length;
    const replaced = result.set_aside.length;
    if (
      replaced > 0 &&
      !window.confirm(
        `Take these ${count} steps into the plan? Your ${replaced} planned build${replaced === 1 ? '' : 's'} will be replaced by them. Builds that are finished or being built stay.`,
      )
    )
      return;
    if (ontake(result.set_aside, stop))
      taken = `${builds(count)} taken into the plan. They are at the end of the build order.`;
  }
</script>

<!-- The points in the Summary's own words. -->
{#snippet pointsRow(words: string, points: PlanTotalsV1)}
  <div>
    <dt>{words}</dt>
    <dd>
      <span>T2 <strong>{signedPoints(points.t2)}</strong></span>
      <span>T3 <strong>{signedPoints(points.t3)}</strong></span>
    </dd>
  </div>
{/snippet}

<section
  class="plan-pane plan-propose"
  data-testid="plan-propose"
  aria-label="Have Plan propose builds"
>
  <p class="plan-muted">
    Say what each port should sell. Plan works out what to build for it, from
    the cheapest way to the strongest, and checks every step before it shows it.
  </p>
  {#if !hasFacts}
    <p class="plan-muted" data-testid="plan-propose-no-facts">
      This system's economy data is not available yet, so nothing can be
      proposed for it.
    </p>
  {:else if !request || request.sites.length === 0}
    <p class="plan-muted" data-testid="plan-propose-no-plan">
      Add the system's first port to the plan, and Plan can propose the rest.
    </p>
  {:else}
    <fieldset class="plan-propose-asks">
      <legend>The markets you want</legend>
      {#each asks as ask, index (index)}
        <div class="plan-propose-ask" data-testid="plan-propose-ask">
          <label>
            <span>Port</span>
            <select
              bind:value={ask.body_ref}
              aria-label={`Market ${index + 1}: the port`}
            >
              <option value="">Choose a body…</option>
              {#each choices as place (place.body_ref)}
                <option value={place.body_ref}>{placeLabel(place)}</option>
              {/each}
            </select>
          </label>
          <label>
            <span>Sells first</span>
            <select
              bind:value={ask.first}
              onchange={() => {
                if (ask.second === ask.first) ask.second = '';
              }}
              aria-label={`Market ${index + 1}: first economy`}
            >
              <option value="">Choose…</option>
              {#each ECONOMY_NAMES as name (name)}
                <option value={name}>{ratingEconomyLabel(name)}</option>
              {/each}
            </select>
          </label>
          <label>
            <span>Then</span>
            <select
              bind:value={ask.second}
              aria-label={`Market ${index + 1}: second economy`}
            >
              <option value="">Nothing in particular</option>
              {#each ECONOMY_NAMES.filter((name) => name !== ask.first) as name (name)}
                <option value={name}>{ratingEconomyLabel(name)}</option>
              {/each}
            </select>
          </label>
          {#if asks.length > 1}
            <button
              type="button"
              aria-label={`Remove market ${index + 1}`}
              onclick={() => (asks = asks.filter((_, at) => at !== index))}
              >Remove</button
            >
          {/if}
        </div>
      {/each}
      <button
        type="button"
        data-testid="plan-propose-add-ask"
        disabled={asks.length >= 16}
        onclick={() => (asks = [...asks, emptyAsk()])}
        >Ask for another port's market</button
      >
    </fieldset>
    <fieldset class="plan-propose-switches">
      <legend>How to build</legend>
      <label
        ><input type="checkbox" bind:checked={switches.fill} /> Fill every free slot</label
      >
      <label
        ><input type="checkbox" bind:checked={switches.keepPlanned} /> Keep my planned
        builds and work around them</label
      >
      <label
        ><input type="checkbox" bind:checked={switches.usePredicted} /> Build on predicted
        ground slots, marked as guesses</label
      >
    </fieldset>
    {#if !switches.keepPlanned && planned > 0}
      <p class="plan-muted" data-testid="plan-propose-set-aside">
        Your {planned} planned build{planned === 1 ? '' : 's'}
        {planned === 1 ? 'is' : 'are'} set aside: each layout starts from what is
        built or being built.
      </p>
    {/if}
    {#if noOrbitalCount > 0}
      <p class="plan-muted" data-testid="plan-propose-no-orbital">
        Orbital slots are never guessed. {noOrbitalCount}
        {noOrbitalCount === 1 ? 'body has' : 'bodies have'} no orbital count yet,
        so nothing is proposed in orbit there. Enter the counts under System layout.
      </p>
    {/if}
    {#if !$auth.authenticated}
      <p class="plan-muted" data-testid="plan-propose-sign-in">{SIGN_IN}</p>
    {/if}
    <button
      type="button"
      class="plan-propose-go"
      data-testid="plan-propose-go"
      disabled={!canAsk}
      onclick={propose}>{busy ? 'Working it out…' : 'Propose builds'}</button
    >
    <p
      class="plan-sr-only"
      role="status"
      aria-live="polite"
      data-testid="plan-propose-announcement"
    >
      {announcement}
    </p>
    {#if error}
      <p class="plan-error" role="alert" data-testid="plan-propose-error">
        {error}
      </p>
    {/if}
    {#if result && stop}
      <div
        class="plan-propose-result"
        class:stale={outOfDate}
        data-testid="plan-propose-result"
      >
        {#if outOfDate}
          <p class="plan-muted" role="status" data-testid="plan-propose-stale">
            These layouts were worked out before your last change. Press Propose
            builds to work them out again.
          </p>
        {/if}
        {#if result.missed > 0}
          <p class="plan-error" data-testid="plan-propose-missed">
            No layout gives every port the market you asked for. Each one comes
            as near as it can; what is missed is shown below.
          </p>
        {/if}
        {#if !result.complete}
          <p class="plan-muted" data-testid="plan-propose-incomplete">
            The time ran out before every layout was worked out. These are the
            ones that were.
          </p>
        {/if}
        {#if result.left_out > 0}
          <p class="plan-muted" data-testid="plan-propose-left-out">
            {result.left_out === 1
              ? 'One cheaper layout is not shown: it saves'
              : `${result.left_out} cheaper layouts are not shown: each saves`}
            under 1% of the cargo of the next one.
          </p>
        {/if}
        {#if stops.length > 1}
          <div class="plan-propose-slider">
            <label for={`${id}-slider`}>How much to build</label>
            <div>
              <span>Cheapest</span>
              <input
                id={`${id}-slider`}
                type="range"
                min="0"
                max={stops.length - 1}
                step="1"
                bind:value={chosen}
                aria-valuetext={stopText(stop, stopNumber)}
                data-testid="plan-propose-slider"
              />
              <span>Strongest</span>
            </div>
          </div>
        {/if}
        <div class="plan-propose-table">
          <table data-testid="plan-propose-stops">
            <caption
              >The {stops.length === 1
                ? result.complete && result.left_out === 0
                  ? 'one layout there is'
                  : 'one layout shown'
                : `${stops.length} layouts, cheapest first`}</caption
            >
            <thead>
              <tr>
                <th scope="col">Layout</th>
                <th scope="col">New builds</th>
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
                  <td>{item.new_sites.length.toLocaleString('en')}</td>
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
                  <td>{carrierLoads(item.tonnes).toLocaleString('en')}</td>
                  <td>{tonnes(item.tonnes)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <div class="plan-propose-stop" data-testid="plan-propose-stop">
          <h3>{stopText(stop, stopNumber)}</h3>
          <p data-testid="plan-propose-haul">
            {#if counts}About {tripsPhrase(stop.tonnes, ships)}, or about{:else}About{/if}
            {loads(stop.tonnes)} at a carrier's full {tonnes(CARRIER_TONNES)}:
            {tonnes(stop.tonnes)} of cargo in all.
            {#if !counts && !haul.isLoading}Trips are counted once Haul knows
              your ship's hold size.{/if}
          </p>
          <ul
            class="plan-propose-markets"
            aria-label="The ports you asked about"
          >
            {#each stop.targets as target (target.site_id)}
              <li>
                <strong>{targetName(target)}:</strong>
                {marketText(target.economies)}
                {#each target.short_by as short (short.lead)}
                  <span class="plan-error"
                    >Not reached: {short.lead}, short by {percent(
                      short.by,
                    )}.</span
                  >
                {/each}
              </li>
            {/each}
          </ul>
          {#if weakNote}
            <p class="plan-muted" data-testid="plan-propose-weak">
              {weakNote}
            </p>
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
              The time ran out on this layout: it is the best found so far, not
              proven the best.
            </p>
          {/if}
          {#if notes.length > 0}
            <ul
              class="plan-propose-notes"
              aria-label="Plan's notes on this layout"
            >
              {#each notes as note (note)}
                <li>{note}</li>
              {/each}
            </ul>
          {/if}
          {#if stop.new_sites.length === 0}
            <p data-testid="plan-propose-nothing">
              Nothing more needs building: the ports already sell what you asked
              for.
            </p>
          {:else}
            <details open={stop.new_sites.length <= 40}>
              <summary
                >Build in this order ({stop.new_sites.length} steps)</summary
              >
              <ol class="plan-propose-steps" data-testid="plan-propose-steps">
                {#each stop.new_sites as site (site.site_id)}
                  {@const does = adds(site)}
                  <li>
                    <span
                      >{facilityName(site.facility_id)} at {bodyName(
                        site.body_ref,
                      )} ({site.slot_kind === 'surface'
                        ? 'ground'
                        : 'orbit'})</span
                    >
                    <span class="plan-muted">
                      {#if site.role === 'port'}Becomes the port there.{/if}
                      {#if does.length > 0}{does.join(
                          '; ',
                        )}.{:else if site.role !== 'port'}Adds nothing to the
                        ports you asked about.{/if}
                      {#if site.on_predicted_slots}A guess: the ground-slot
                        count there is a prediction.{/if}
                      {tonnes(site.tonnes)}.
                    </span>
                  </li>
                {/each}
              </ol>
            </details>
            <button
              type="button"
              class="plan-propose-take"
              data-testid="plan-propose-take"
              disabled={outOfDate}
              onclick={take}
              >Take these {stop.new_sites.length} steps into my plan</button
            >
          {/if}
          {#if taken}
            <p role="status" data-testid="plan-propose-taken">{taken}</p>
          {/if}
        </div>
        <p class="plan-muted" data-testid="plan-propose-small-print">
          Worked out in {result.seconds.toFixed(1)} s. Every layout passed Plan's
          own check. Each cargo figure is an estimate, as under Cargo for planned
          builds. Carrier loads are counted at a fleet carrier's whole {tonnes(
            CARRIER_TONNES,
          )}: yours holds less with services aboard.
        </p>
      </div>
    {/if}
  {/if}
</section>
