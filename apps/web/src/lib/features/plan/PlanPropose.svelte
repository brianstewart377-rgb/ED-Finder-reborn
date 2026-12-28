<script lang="ts">
  // "Work it out for me" (roadmap S4 and S5). The member says what should be
  // better: the system's stats, or a port's economy, or both. The solver's
  // route gives a range of layouts, from the cheapest that does it to the
  // strongest, and a button puts one in the plan. The panel shows one thing
  // at a time: the questions (ProposeGoals), then the answer (ProposeAnswer).
  import { createQuery } from '@tanstack/svelte-query';
  import { onDestroy, tick } from 'svelte';
  import {
    ApiError,
    getHaul,
    proposeV3Plan,
    type PlanBodiesV1,
    type PlanFacilityV1,
    type PlanProposalV1,
    type PlanProposalsV1,
    type PlanRequestV1,
    type PlanStatsV1,
    type PlanTotalsV1,
  } from '$lib/api/client';
  import { goesWith } from '$lib/api/pulse';
  import { auth } from '$lib/auth/auth';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import { ask } from '$lib/components/kit/ask';
  import { ratingEconomyLabel } from '$lib/components/system-detail-format';
  import { HAUL_HOLD_KEY } from './cargo';
  import { facilityShortName as nameOf } from './facility-names';
  import { locationLabel, midPlace, type PlannerLocation } from './locations';
  import type { PlannerModel, PlannerSite } from './model';
  import ProposeAnswer from './ProposeAnswer.svelte';
  import ProposeFirstPort from './ProposeFirstPort.svelte';
  import ProposeGoals from './ProposeGoals.svelte';
  import {
    NOT_CHOSEN,
    PROPOSE_NAME,
    STEPS_UP,
    askBodies,
    emptyAsk,
    isComplete,
    predictedSurfaceRefs,
    remember,
    remembered,
    statLabel,
    stepUp,
    switchesFor,
    toProposeRequest,
    withoutOrbitalCount,
    type Ask,
    type AskBody,
    type ChosenSwitches,
    type Goal,
    type StatName,
  } from './propose';
  import { signedStat } from './stats-presentation';
  import type { GoodsTable } from './goods';
  import { keepFreeOf, keptInAll } from './kept-free';

  let {
    model,
    bodies,
    facilities,
    locations,
    systemName,
    request,
    stats = null,
    weighted = false,
    builtSoFar = null,
    goods = null,
    ontake,
    onfirst = () => false,
    onslots,
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    systemName: string;
    /** What the page sends to be checked. */
    request: PlanRequestV1 | null;
    /** The system's stats with the whole plan built, as the Summary shows
     * them, and whether they are weighted; null while they are not known. */
    stats?: PlanStatsV1 | null;
    weighted?: boolean;
    /** The points the Summary shows as built so far; null while they are not
     * known. */
    builtSoFar?: PlanTotalsV1 | null;
    /** The goods' names, for what a demolished build costs a port. */
    goods?: GoodsTable | null;
    /** Take a layout into the plan; false when the plan could not be changed. */
    ontake: (setAside: string[], stop: PlanProposalV1) => boolean;
    /** Put the system's first port in an empty plan. */
    onfirst?: (facility: PlanFacilityV1, bodyRef: string) => boolean;
    /** Opens the list of all slot counts. */
    onslots?: () => void;
  } = $props();

  const GENERAL = 'This could not be worked out just now. Try again shortly.';
  const SIGN_IN = 'Sign in, with the button above, and it can be worked out.';

  let asks = $state<Ask[]>([emptyAsk()]);
  let markets = $state(false);
  let goals = $state<Goal[]>([]);
  let chosenSwitches = $state<ChosenSwitches>({ ...NOT_CHOSEN });
  let result = $state<PlanProposalsV1 | null>(null);
  /** The request the answer is for, in words, and the stats as they were. */
  let resultFor = $state('');
  let resultWords = $state<string[]>([]);
  let resultStats = $state<PlanStatsV1 | null>(null);
  let resultDemolish = $state(false);
  /** The plan it was worked out for. */
  let resultPlan = $state.raw<PlannerModel | null>(null);
  /** The answer is on show; otherwise the questions are. */
  let answering = $state(false);
  let error = $state('');
  let busy = $state(false);
  let chosen = $state(0);
  let taken = $state('');
  // Said to a screen reader when the layouts arrive.
  let announcement = $state('');
  let element = $state<HTMLElement>();
  let loadedFor = '';
  let controller: AbortController | null = null;
  onDestroy(() => controller?.abort());

  $effect.pre(() => {
    // Another system: what was asked for it last, and nothing worked out.
    const system = model.system_id64;
    if (system === loadedFor) return;
    loadedFor = system;
    ({ asks, markets, goals, switches: chosenSwitches } = remembered(system));
    controller?.abort();
    result = null;
    resultFor = '';
    answering = false;
    error = '';
    taken = '';
    announcement = '';
    busy = false;
  });
  $effect(() => {
    remember(model.system_id64, {
      asks: $state.snapshot(asks),
      markets,
      goals: $state.snapshot(goals),
      switches: $state.snapshot(chosenSwitches),
    });
  });

  const haul = createQuery(() => ({
    queryKey: HAUL_HOLD_KEY,
    queryFn: ({ signal }) => getHaul(signal),
    enabled: $auth.authenticated,
    // Only the size of the hold is taken from it.
    ...goesWith({ haul: 600 }),
    staleTime: 60_000,
    retry: false,
  }));
  // What Haul knows of the member's ships, for counting trips; a guest has
  // none.
  const ships = $derived($auth.authenticated ? (haul.data ?? null) : null);
  const hasFacts = $derived(bodies.economy_facts_generation_id != null);
  const switches = $derived(switchesFor(chosenSwitches, goals));
  const places = $derived(
    request ? askBodies(model, facilities, request, switches.keepPlanned) : [],
  );
  // Where a market can be asked for: a body with a port, or with a slot
  // of a known count where one could be founded.
  const choices = $derived(
    places
      .filter((place) => {
        const body = request?.bodies?.find(
          (item) => item.body_ref === place.body_ref,
        );
        return (
          place.orbital.length + place.surface.length > 0 ||
          (body?.orbital_slots ?? 0) > 0 ||
          (body?.is_landable === true && (body.surface_slots ?? 0) > 0)
        );
      })
      .flatMap((place) => askedAt(place)),
  );
  const predicted = $derived(
    request ? predictedSurfaceRefs(model, bodies, request) : [],
  );
  const keepFree = $derived(request ? keepFreeOf(model, bodies, request) : []);
  const asking = $derived(
    request
      ? toProposeRequest(
          request,
          predicted,
          markets ? asks : [],
          switches,
          goals,
          weighted,
          keepFree,
        )
      : null,
  );
  const askingKey = $derived(asking ? JSON.stringify(asking) : '');
  const planned = $derived(
    model.sites.filter((site, index) => index > 0 && site.status === 'planned')
      .length,
  );
  const noOrbitalCount = $derived(
    request ? withoutOrbitalCount(request, locations) : 0,
  );
  const somethingAsked = $derived(
    !!asking &&
      asking.plan.sites.length > 0 &&
      (asking.targets?.length ?? 0) + (asking.floors?.length ?? 0) > 0,
  );
  const canAsk = $derived(
    $auth.authenticated && hasFacts && somethingAsked && !busy,
  );
  const outOfDate = $derived(!!result && resultFor !== askingKey);

  function bodyName(ref: string | null): string {
    return locationLabel(ref, locations, bodies, systemName);
  }
  function siteName(site: PlannerSite): string {
    const facility = facilities.find((item) => item.id === site.facility_id);
    return (
      site.name || (facility ? nameOf(facility, facilities) : site.facility_id)
    );
  }
  /** The ports a market can be asked for at a body: the one that leads it, and
   * the one on the ground where another leads from orbit. */
  function askedAt(
    place: AskBody,
  ): { body_ref: string; ground?: true; label: string }[] {
    const { body_ref, orbital, surface } = place;
    const name = bodyName(body_ref);
    const leads = orbital.length ? orbital : surface;
    const body = request?.bodies?.find((item) => item.body_ref === body_ref);
    const below =
      orbital.length > 0 &&
      (surface.length > 0 ||
        (body?.is_landable === true && (body.surface_slots ?? 0) > 0));
    return [
      {
        body_ref,
        label: `${name}: ${leads.map(siteName).join(' and ') || 'no port yet, one would be founded'}`,
      },
      ...(below
        ? [
            {
              body_ref,
              ground: true as const,
              label: `${name}, on the ground: ${surface.map(siteName).join(' and ') || 'no port yet, one would be founded'}`,
            },
          ]
        : []),
    ];
  }
  /** The request in words, for the head of its answer. */
  function inBrief(): string[] {
    return [
      ...goals.flatMap((goal) =>
        goal.at_least === null
          ? []
          : [`${statLabel(goal.stat)}: at least ${signedStat(goal.at_least)}`],
      ),
      ...(markets ? asks : [])
        .filter(isComplete)
        .map((ask) =>
          [
            `${ratingEconomyLabel(ask.first)}${ask.second ? `, then ${ratingEconomyLabel(ask.second)}` : ''}`,
            `at ${midPlace(bodyName(ask.body_ref))}${ask.ground ? ', on the ground' : ''}`,
          ].join(' '),
        ),
    ];
  }

  /** The solver names a body by its reference; a member knows its name. */
  function inWords(message: string): string {
    return message.replace(/'([^']+)'/g, (whole, ref: string) =>
      request?.bodies?.some((body) => body.body_ref === ref)
        ? midPlace(bodyName(ref))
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

  /** To the top of what the panel now shows, for the keyboard and a screen
   * reader: the button that was pressed is gone. */
  async function toTop(): Promise<void> {
    await tick();
    const top = element?.querySelector<HTMLElement>('[data-propose-top]');
    top?.focus({ preventScroll: true });
    element?.scrollIntoView?.({ block: 'start' });
  }

  async function propose(): Promise<void> {
    if (!asking || !canAsk) return;
    const sent = asking;
    const key = askingKey;
    const words = inBrief();
    const before = stats;
    const plan = model;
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
      resultWords = words;
      resultStats = before;
      resultDemolish = sent.may_demolish ?? false;
      resultPlan = plan;
      // A stat is asked for "at least", so its answer opens at just enough.
      // For markets alone the owner builds to the strongest end.
      chosen = sent.floors?.length ? 0 : found.stops.length - 1;
      answering = true;
      announcement =
        found.stops.length === 1
          ? 'One layout worked out.'
          : `${found.stops.length} layouts worked out. The ${sent.floors?.length ? 'cheapest' : 'strongest'} is shown.`;
      await toTop();
    } catch (cause) {
      if (own.signal.aborted) return;
      error = why(cause);
    } finally {
      if (controller === own) busy = false;
    }
  }

  function askAgain(): void {
    answering = false;
    taken = '';
    void toTop();
  }

  /** From "Improve this" beside a stat in the Summary: that stat, a step up
   * from where it is, added to the plan there is. */
  export function improve(stat: StatName): void {
    goals = [
      { stat, at_least: stats ? stepUp(stats[stat], STEPS_UP[0]) : null },
    ];
    markets = false;
    answering = false;
    taken = '';
    error = '';
  }

  /** From what Find advised: that port's market. What was asked for at other
   * bodies stays, after it. */
  export function market(ask: Ask): void {
    asks = [
      ask,
      ...asks.filter(
        (one) => one.body_ref !== '' && one.body_ref !== ask.body_ref,
      ),
    ];
    markets = true;
    goals = [];
    answering = false;
    taken = '';
    error = '';
  }

  async function take(): Promise<void> {
    const stop = result?.stops[Math.min(chosen, result.stops.length - 1)];
    if (!result || !stop || outOfDate) return;
    const count = stop.new_sites.length;
    const replaced = result.set_aside.length;
    const down = (stop.taken_down ?? []).flatMap((gone) => {
      const site = model.sites.find((one) => one.site_id === gone.site_id);
      return site
        ? [`${siteName(site)} at ${midPlace(bodyName(site.body_ref))}`]
        : [];
    });
    const says = [
      ...(replaced > 0
        ? [
            `${count === 1 ? 'It' : 'They'} will replace your ${replaced} planned build${replaced === 1 ? '' : 's'}.`,
          ]
        : []),
      down.length
        ? `Marked as demolished: ${down.join(', ')}. The rest that is finished or being built stays.`
        : 'Builds that are finished or being built stay.',
    ];
    if (replaced > 0 || down.length > 0) {
      const asked = result;
      const agreed = await ask({
        title: count
          ? `Add ${count === 1 ? 'this build' : `these ${count} builds`} to the plan?`
          : `Mark ${down.length === 1 ? 'this build' : `these ${down.length} builds`} as demolished?`,
        words: says.join(' '),
        yes: count === 1 ? 'Add it' : count ? 'Add them' : 'Mark as demolished',
        no: 'Keep my plan',
      });
      if (!agreed || result !== asked || outOfDate) return;
    }
    if (ontake(result.set_aside, stop)) {
      taken = down.length
        ? `Done. ${count ? `${count === 1 ? 'The build is' : `The ${count} builds are`} in your plan, and ` : ''}${down.length} ${down.length === 1 ? 'is' : 'are'} marked as demolished. Undo puts it all back.`
        : `Done. ${count === 1 ? 'The build is' : `The ${count} builds are`} in your plan, at the end of the build order. Undo takes ${count === 1 ? 'it' : 'them'} out again.`;
      // The button that was pressed is gone: to what is said in its place.
      void tick().then(() =>
        element?.querySelector<HTMLElement>('[data-propose-taken]')?.focus(),
      );
    }
  }
</script>

<section
  class="plan-pane plan-propose"
  data-testid="plan-propose"
  aria-label={PROPOSE_NAME}
  bind:this={element}
>
  {#if !hasFacts}
    <p class="plan-muted" data-testid="plan-propose-no-facts">
      This system's economy data is not here yet, so nothing can be worked out
      for it.
    </p>
  {:else if !request || request.sites.length === 0}
    <ProposeFirstPort
      {facilities}
      {locations}
      {bodies}
      {systemName}
      {ships}
      onadd={(facility, bodyRef) => {
        const added = onfirst(facility, bodyRef);
        if (added) void toTop();
        return added;
      }}
    />
  {:else if answering && result}
    <div class="asked">
      <div>
        <h3 tabindex="-1" data-propose-top>You asked for</h3>
        <ul data-testid="plan-propose-asked">
          {#each resultWords as words (words)}<li>{words}</li>{/each}
        </ul>
      </div>
      <button type="button" data-testid="plan-propose-change" onclick={askAgain}
        >{taken ? 'Ask again' : 'Change'}</button
      >
    </div>
    {#if outOfDate && !taken}
      <div class="again" role="status" data-testid="plan-propose-stale">
        <span>Your plan has changed since.</span>
        <button type="button" disabled={!canAsk} onclick={propose}
          >{busy ? 'Working it out…' : 'Work it out again'}</button
        >
      </div>
    {/if}
    {#if error}
      <p class="plan-error" role="alert" data-testid="plan-propose-error">
        {error}
      </p>
    {/if}
    <ProposeAnswer
      {result}
      bind:chosen
      {model}
      asked={resultPlan ?? model}
      {bodies}
      {facilities}
      {locations}
      {systemName}
      {ships}
      shipsLoading={haul.isLoading}
      mayDemolish={resultDemolish}
      stats={resultStats}
      {builtSoFar}
      {outOfDate}
      {taken}
      {goods}
      ontake={take}
    />
  {:else}
    <span class="plan-sr-only" tabindex="-1" data-propose-top
      >{PROPOSE_NAME}</span
    >
    <ProposeGoals
      bind:goals
      bind:asks
      bind:markets
      bind:chosen={chosenSwitches}
      {switches}
      {stats}
      places={choices}
      {planned}
      {noOrbitalCount}
      {onslots}
      keptEmpty={keptInAll(model, bodies, keepFree)}
    />
    {#if error}
      <p class="plan-error" role="alert" data-testid="plan-propose-error">
        {error}
      </p>
    {/if}
    {#if !$auth.authenticated && $auth.error}
      <SiteAway line />
    {:else if !$auth.authenticated}
      <p class="plan-muted" data-testid="plan-propose-sign-in">{SIGN_IN}</p>
    {/if}
    <div class="go">
      <button
        type="button"
        class="plan-propose-go"
        data-testid="plan-propose-go"
        disabled={!canAsk}
        onclick={propose}>{busy ? 'Working it out…' : 'Work it out'}</button
      >
      {#if busy}<span class="plan-muted" role="status"
          >This can take up to 20 seconds.</span
        >{:else if !somethingAsked}<span class="plan-muted"
          >Choose something above first.</span
        >{/if}
    </div>
  {/if}
  <p
    class="plan-sr-only"
    role="status"
    aria-live="polite"
    data-testid="plan-propose-announcement"
  >
    {announcement}
  </p>
</section>

<style>
  .plan-propose {
    display: grid;
    gap: 1.1rem;
    scroll-margin-top: 1rem;
  }
  .plan-propose p {
    margin: 0;
  }
  .asked {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    padding-bottom: 0.9rem;
    border-bottom: 1px solid var(--line);
  }
  .asked h3 {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    font-weight: 400;
  }
  .asked ul {
    margin: 0.2rem 0 0;
    padding: 0;
    list-style: none;
    font-size: 1.05rem;
    font-weight: 650;
  }
  .asked button,
  .again button {
    flex: none;
    min-height: 2.2rem;
    padding: 0 0.9rem;
  }
  .again {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    padding: 0.6rem 0.8rem;
    border: 1px solid var(--warn);
    border-radius: var(--radius);
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem 1rem;
    font-size: 0.85rem;
  }
</style>
