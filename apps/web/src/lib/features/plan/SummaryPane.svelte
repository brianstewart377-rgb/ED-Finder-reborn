<script lang="ts">
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
    PlanIssueV1,
  } from '$lib/api';
  import type { HaulSite } from '$lib/api/client';
  import type { PlannerModel } from './model';
  import type { JoinedSites } from './haul-sites';
  import { locationLabel, midPlace, type PlannerLocation } from './locations';
  import { attentionCount, attentionItems, waitingWords } from './attention';
  import { facilityShortName, stepOnBody } from './facility-names';
  import { planStatsWeighting } from '$lib/persistence/stores';
  import Term from '$lib/features/explore/Term.svelte';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import PeopleWhenFull from './PeopleWhenFull.svelte';
  import { nextStep, ONCE_BUILT, waitsForPoints } from './next-step';
  import PlanIcon from './PlanIcon.svelte';
  import { systemPeople } from './population';
  import ShopLink from './ShopLink.svelte';
  import SnapshotBar from './SnapshotBar.svelte';
  import { SECURITY_NOTE } from './security-note';
  import SnapshotChange from './SnapshotChange.svelte';
  import SnapshotPorts from './SnapshotPorts.svelte';
  import {
    createSnapshots,
    figureChange,
    mainPortShifts,
    STAT_PLACES,
    type Snapshots,
  } from './snapshots';
  import { buildChoices, buildMarks } from '$lib/features/haul/build-marks';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { thisMinute } from '$lib/words/this-minute';
  import { signedPoints } from './header';
  import { lowStats, type StatName } from './propose';
  import {
    STAT_MEANS,
    STAT_ROWS,
    signedStat,
    statScale,
  } from './stats-presentation';
  import {
    inGameProgress,
    inGameProgressText,
    stillToHaul,
    stillToHaulText,
    systemUnlocks,
  } from './summary-extras';
  let {
    model,
    bodies,
    facilities,
    locations,
    evaluation,
    view,
    error,
    issues = [],
    canRetry = false,
    retrySeconds = 0,
    onretry,
    pending,
    stale,
    onsite,
    onbody,
    onslots,
    systemName = '',
    inPanel = false,
    realSites = null,
    joined = {},
    snapshots = createSnapshots(),
    criminal = false,
    onimprove,
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    evaluation: PlanEvaluationV1 | null;
    /** Built so far or Whole plan built, as chosen in the command bar. */
    view: 'now' | 'after_plan';
    error: string;
    /** Why the check could not read the plan, step by step. */
    issues?: readonly PlanIssueV1[];
    canRetry?: boolean;
    retrySeconds?: number;
    onretry?: () => void;
    pending: boolean;
    stale: boolean;
    /** Opens a site's card: from a step in Needs attention or Building now. */
    onsite: (id: string) => void;
    /** Opens a body's card: from a body in Needs attention. */
    onbody: (id: string) => void;
    /** Opens the list of all slot counts, to type in the ones that are missing. */
    onslots?: () => void;
    /** Lets a body's name be shortened ("A 5" for "<system> A 5"). */
    systemName?: string;
    /** Shown in a side panel, which is already a landmark of its own: then
     * the Summary is a section of it, not a second one inside it. */
    inPanel?: boolean;
    /** The member's real construction sites here, from Haul; null for a
     * visitor, or before Haul has answered. */
    realSites?: readonly HaulSite[] | null;
    /** Which step the member has said each real site is. */
    joined?: JoinedSites;
    /** The page's snapshots: they outlast this pane. */
    snapshots?: Snapshots;
    /** A criminal faction runs the system, or may: Security says so. */
    criminal?: boolean;
    /** Opens "Work it out for me" on a stat. */
    onimprove?: (stat: StatName) => void;
  } = $props();
  /** Why the weighting is marked experimental. */
  const WEIGHTING_NOTE =
    "The percentages are Frontier's. Which build counts as the first is our guess: the first one counted in the build order, of any kind.";
  const totals = $derived(evaluation?.[view]);
  // What the next port costs, in the same view: today, or after the whole plan.
  // An older release of the site sends the second only.
  const nextPort = $derived.by(() => {
    const after = evaluation?.next_port_cost ?? { t2: 0, t3: 0 };
    return view === 'now' ? (evaluation?.next_port_cost_now ?? after) : after;
  });
  // Whether the experimental weighting is applied: this browser's choice.
  planStatsWeighting.hydrate();
  const weightedStats = $derived(evaluation?.stats_weighted ?? null);
  const weightingOn = $derived(
    !!weightedStats && $planStatsWeighting.value !== 'off',
  );
  /** A check's five stats as this pane shows them, weighted or plain. The
   * newest check and a snapshot's are both read this way, at the moment they
   * are shown, so a weighted figure is never compared with a plain one: a
   * check without the kind on show gives nothing to compare. */
  const shownStats = (from: PlanEvaluationV1 | null | undefined) =>
    (weightingOn ? from?.stats_weighted : from?.stats)?.[view];
  // An older API sends no stats; then the block is not shown. One that sends
  // no weighted answer has the plain sums shown, with no choice.
  const stats = $derived(evaluation?.stats ? shownStats(evaluation) : null);
  const scale = $derived(
    evaluation?.stats
      ? statScale(evaluation.stats, ...(weightedStats ? [weightedStats] : []))
      : 0,
  );
  /** The low stats of the whole plan, each with a way to have it improved.
   * What is built so far is no guide: the plan may put it right already. */
  const toImprove = $derived(
    onimprove && stats && view === 'after_plan' && model.sites.length
      ? lowStats(stats)
      : [],
  );
  const attention = $derived(
    attentionItems({
      model,
      bodies,
      facilities,
      evaluation,
      issues,
      view,
      systemName,
    }),
  );
  /** The same number as the Summary in short gives. */
  const attentionTotal = $derived(attentionCount(attention));
  /** A line shows this many steps or bodies until it is opened. */
  const PILLS_SHOWN = 6;
  const opened = new SvelteSet<string>();
  let attentionList = $state<HTMLUListElement>();
  /** Shows the rest of a line and moves on to the first one it adds. */
  async function showAll(key: string): Promise<void> {
    opened.add(key);
    await tick();
    const line = [
      ...(attentionList?.querySelectorAll<HTMLElement>('[data-attention]') ??
        []),
    ].find((element) => element.dataset.attention === key);
    line
      ?.querySelectorAll<HTMLElement>('.attention-pill')
      [PILLS_SHOWN]?.focus();
  }
  /** What to build next, in either view: it is about what can be started. */
  const next = $derived(nextStep(model.sites, evaluation));
  /** The people of the ports counted in this view, once those are full. */
  const people = $derived(systemPeople(model.sites, locations, view));
  /** What the builds counted in this view unlock for the whole system. */
  const unlocks = $derived(systemUnlocks(model.sites, facilities, view));
  const haulLeft = $derived(stillToHaul(evaluation?.cargo));
  // The same builds as Haul adds up, by the member's own ticks there.
  lookWhileOpen(buildMarks);
  const progress = $derived(
    inGameProgress(realSites, model.sites, joined, $buildChoices, thisMinute()),
  );
  /** What the figures are compared with: a snapshot of this same view. */
  const then = $derived(
    snapshots.system?.view === view ? snapshots.system : null,
  );
  const statsThen = $derived(shownStats(then?.evaluation));
  const haulChange = $derived(
    then
      ? figureChange(
          haulLeft?.tonnes,
          stillToHaul(then.evaluation.cargo)?.tonnes,
        )
      : null,
  );
  const ports = $derived(
    then && evaluation ? mainPortShifts(then, evaluation) : null,
  );
  /** From the count of blocked steps to what blocks them, further down. */
  function toAttention(): void {
    const title = document.getElementById('plan-attention-title');
    title?.focus({ preventScroll: true });
    title?.scrollIntoView?.({ block: 'start' });
  }
  function takeSnapshot(): void {
    if (!evaluation) return;
    snapshots.setSystem({
      taken_at: new Date(),
      view,
      evaluation,
      attention: attentionTotal,
      names: Object.fromEntries(
        model.sites.map((site, index) => [
          site.site_id,
          `${name(site.site_id)} (step ${index + 1})`,
        ]),
      ),
    });
  }
  const building = $derived(
    model.sites.filter((site) => site.status === 'building'),
  );
  /** Its own name, else its facility's ("Scientific outpost"): its step's
   * number stands beside it and tells it from any other. */
  function name(id: string): string {
    const site = model.sites.find((site) => site.site_id === id);
    const facility = facilities.find((item) => item.id === site?.facility_id);
    return (
      site?.name ||
      (facility ? facilityShortName(facility, facilities) : null) ||
      id
    );
  }
  /** "on A 5", or "not placed" for a build with no body yet: the body is
   * named as such, so its number is not read as the step's. */
  function where(id: string): string {
    const site = model.sites.find((site) => site.site_id === id);
    if (!site) return '';
    if (site.body_ref === null) return 'not placed';
    return `on ${midPlace(locationLabel(site.body_ref, locations, bodies, systemName))}`;
  }
  /** "Civilian outpost on the ground at 1 a", "Coriolis on 5". */
  function portName(id: string): string {
    const site = model.sites.find((site) => site.site_id === id);
    if (!site) return id;
    return stepOnBody(
      site,
      facilities.find((item) => item.id === site.facility_id),
      facilities,
      site.body_ref &&
        midPlace(locationLabel(site.body_ref, locations, bodies, systemName)),
    );
  }
  /** A step's number in the build order, from 1. */
  function stepOf(id: string): number {
    return model.sites.findIndex((site) => site.site_id === id) + 1;
  }
</script>

<!-- The points left in a tier, how far they go towards its next port, and what
     that port costs. Below nothing the figure is in the danger colour, and the
     words say how short it is. -->
{#snippet tierPoints(tier: 2 | 3, value: number, next: number)}
  <div class="tier" class:negative={value < 0} data-summary-tier={tier}>
    <BigNumber
      label={`T${tier}`}
      means={tier === 2 ? 't2' : 't3'}
      {value}
      format={signedPoints}
      towards={next}
      note={`${view === 'now' ? 'Built so far' : 'When all is built'}${value < 0 ? `: ${-value} short` : ''}. Next port ${next}`}
    />
    {#if then}<SnapshotChange
        change={figureChange(value, then.evaluation[view][`t${tier}`])}
      />{/if}
  </div>
{/snippet}

<svelte:element
  this={inPanel ? 'section' : 'aside'}
  class="plan-pane summary-pane"
  aria-label="Summary"
  data-plan-summary
  aria-busy={pending}
>
  <div class="pane-heading">
    <!-- Focus comes here from "Skip to Summary"; a side panel has the word
         in its own bar. -->
    <div class="summary-name">
      {#if !inPanel}<h2 id="plan-summary-title" tabindex="-1">Summary</h2>{/if}
      <!-- Which figures: the choice is in the command bar at the top. -->
      <span class="summary-view" data-summary-view
        >{view === 'now' ? 'Built so far' : 'Whole plan built'}</span
      >
    </div>
    {#if model.sites.length || snapshots.system}<SnapshotBar
        snapshot={snapshots.system}
        {view}
        ready={!!evaluation && !stale}
        ontake={takeSnapshot}
        onclear={() => snapshots.setSystem(null)}
      />{/if}
  </div>
  {#if !model.sites.length}<p class="plan-muted">
      Add a Primary Port to see this plan's construction points.
    </p>{/if}
  {#if error}<p class="plan-error" role="alert">{error}</p>{/if}
  {#if error && canRetry}<button
      type="button"
      disabled={pending || retrySeconds > 0}
      onclick={onretry}
      >{retrySeconds > 0
        ? `Try again in ${retrySeconds} s`
        : 'Try again'}</button
    >{/if}
  {#if pending}<p class="plan-muted" role="status">
      Working out the plan…
    </p>{/if}
  {#if stale && evaluation}<p class="plan-muted">
      Showing the results from before your last change.
    </p>{/if}
  <div class:stale={stale && !!evaluation}>
    {#if totals && evaluation}
      <div class="summary-points" data-summary-points>
        {@render tierPoints(2, totals.t2, nextPort.t2)}
        {@render tierPoints(3, totals.t3, nextPort.t3)}
      </div>
      <div class="summary-results">
        <span class="fine"
          ><strong>{evaluation.summary.OK}</strong>
          <span><PlanIcon kind="OK" /> OK</span></span
        >
        {#if evaluation.summary.BLOCKED > 0}<button
            type="button"
            class="bad"
            title="Go to what blocks them"
            onclick={toAttention}
            ><strong>{evaluation.summary.BLOCKED}</strong>
            <span><PlanIcon kind="BLOCKED" /> Blocked</span></button
          >{:else}<span
            ><strong>0</strong>
            <span><PlanIcon kind="BLOCKED" /> Blocked</span></span
          >{/if}
        <span
          ><strong>{evaluation.summary.NEEDS_INFO}</strong>
          <span
            ><PlanIcon kind="NEEDS_INFO" />
            <Term of="needs-info" /></span
          ></span
        >
      </div>
    {:else if model.sites.length}<p class="plan-empty">
        Construction points show here once the plan is worked out.
      </p>{/if}
  </div>
  {#if evaluation}<div class:stale>
      {#if stats}<div class="plan-stats" data-plan-stats>
          <h3>
            <Term
              label="System stats"
              help={weightingOn
                ? "All your builds added up, with the percentages applied. A build's own card shows its figures without them. Data by DaftMav."
                : 'All your builds added up. Data by DaftMav.'}
            />
          </h3>
          {#if weightingOn}<span
              id="plan-weighting-mark"
              class="experimental-mark"
              ><Term
                of="experimental"
                help="Turn this off under About these figures."
              /></span
            >{/if}
          <div class="gauges" class:improving={toImprove.length > 0}>
            {#each STAT_ROWS as [key, label] (key)}
              <div data-plan-stat={key}>
                <Gauge
                  kind="balance"
                  value={stats[key]}
                  max={scale}
                  text={signedStat(stats[key])}
                  {label}
                  means={STAT_MEANS[key]}
                />
                {#if statsThen}<SnapshotChange
                    change={figureChange(
                      stats[key],
                      statsThen[key],
                      STAT_PLACES,
                    )}
                  />{/if}
                {#if toImprove.includes(key)}<button
                    type="button"
                    class="improve"
                    title={`Work out what to build for a better ${label.toLowerCase()}`}
                    aria-label={`Improve ${label.toLowerCase()}`}
                    onclick={() => onimprove?.(key)}>Improve</button
                  >{/if}
              </div>
            {/each}
          </div>
          {#if criminal && model.sites.length}<p
              class="security-note"
              data-testid="plan-security-note"
            >
              <strong>Security:</strong>
              {SECURITY_NOTE}
            </p>{/if}
        </div>{/if}
    </div>{/if}
  <h3 id="plan-attention-title" tabindex="-1">
    Needs attention ({attentionTotal})
    <SnapshotChange
      change={then ? figureChange(attentionTotal, then.attention) : null}
      better="fewer"
    />
  </h3>
  <!-- One line for each problem, most serious first, with the steps or
       bodies it is about: each opens that step's or body's card. -->
  <ul
    class="attention-list attention-lines"
    aria-labelledby="plan-attention-title"
    bind:this={attentionList}
  >
    {#each attention as item, index (item.key)}
      {@const messageId = `plan-attention-${index}`}
      {@const open = opened.has(item.key) || item.pills.length <= PILLS_SHOWN}
      <li
        class="attention-line"
        class:stale={stale && item.from_check}
        data-attention={item.key}
      >
        <!-- U+FE0E: drawn as a sign, not a coloured picture. -->
        <span class="attention-mark" aria-hidden="true">&#x26A0;&#xFE0E;</span>
        <div class="attention-text">
          <span id={messageId}>{item.message}</span>
          {#if item.rule_ids.length}<small>{item.rule_ids.join(', ')}</small
            >{/if}
          {#if item.pills.length}<ul class="attention-pills">
              {#each open ? item.pills : item.pills.slice(0, PILLS_SHOWN) as pill (pill.kind === 'site' ? pill.site_id : pill.body_ref)}<li
                  class:with-waiting={pill.kind === 'body' &&
                    !!pill.waiting?.length}
                >
                  {#if pill.kind === 'site'}<button
                      type="button"
                      class="attention-pill"
                      data-site-id={pill.site_id}
                      aria-describedby={messageId}
                      onclick={() => onsite(pill.site_id)}
                      ><!-- Read out as "Step 12: Orbis, needs 3 more". --><span
                        class="plan-sr-only">Step</span
                      > <span class="pill-step">{pill.step}</span><span
                        class="plan-sr-only">:</span
                      >
                      <span>{pill.name}</span
                      >{#if pill.short !== undefined}<span class="plan-sr-only"
                          >,</span
                        >
                        <span class="pill-short"
                          ><span class="plan-sr-only">needs</span>
                          {pill.short} more</span
                        >{/if}</button
                    >{:else}<button
                      type="button"
                      class="attention-pill"
                      data-body-ref={pill.body_ref}
                      title={pill.title}
                      aria-describedby={messageId}
                      onclick={() => onbody(pill.body_ref)}>{pill.name}</button
                    >
                    {#if pill.waiting?.length}<small class="pill-waiting"
                        >{waitingWords(pill)}</small
                      >{/if}{/if}
                </li>{/each}
              {#if !open}<li>
                  <button
                    type="button"
                    class="attention-pill attention-more"
                    aria-describedby={messageId}
                    onclick={() => showAll(item.key)}
                    >+{item.pills.length - PILLS_SHOWN} more</button
                  >
                </li>{/if}
            </ul>{/if}
          {#if item.key === 'unknown-slots' && onslots}<button
              type="button"
              class="attention-pill"
              onclick={onslots}
              data-testid="plan-slots-open">Type them in a list</button
            >{/if}
        </div>
      </li>
    {:else}
      <li>No items need attention.</li>
    {/each}
  </ul>
  <h3 id="plan-building-title">Building now</h3>
  <!-- One line each: the step's number and name, then the body it is on,
       said as such. Each opens the build's card. -->
  {#if building.length}<ul
      class="attention-list building-list"
      aria-labelledby="plan-building-title"
    >
      {#each building as site (site.site_id)}<li>
          <button
            type="button"
            class="building-row"
            data-site-id={site.site_id}
            onclick={() => onsite(site.site_id)}
            ><PlanIcon kind="building" /><span class="plan-sr-only">Step</span>
            <span class="pill-step">{stepOf(site.site_id)}</span><span
              class="plan-sr-only">:</span
            >
            <span class="building-name">{name(site.site_id)}</span><span
              class="plan-sr-only">,</span
            >
            <span class="building-where">{where(site.site_id)}</span></button
          >
        </li>{/each}
    </ul>{:else}<p class="plan-muted">No builds in progress.</p>{/if}
  {#if next}
    <h3 id="plan-next-title">Next</h3>
    <ul
      class={['attention-list building-list', { stale }]}
      aria-labelledby="plan-next-title"
    >
      <li>
        <button
          type="button"
          class="building-row"
          data-site-id={next.site_id}
          onclick={() => onsite(next.site_id)}
          ><PlanIcon kind="planned" /><span class="plan-sr-only">Step</span>
          <span class="pill-step">{stepOf(next.site_id)}</span><span
            class="plan-sr-only">:</span
          >
          <span class="building-name">{name(next.site_id)}</span><span
            class="plan-sr-only">,</span
          >
          <span class="building-where">{where(next.site_id)}</span></button
        >
      </li>
    </ul>
    {#if waitsForPoints(next, evaluation)}<p
        class="plan-muted"
        data-testid="plan-next-waits"
      >
        {ONCE_BUILT.replace(/^o/u, 'O')}: until then its points are short.
      </p>{/if}
    {#if realSites !== null}<p class="next-shop">
        <ShopLink
          system={model.system_id64}
          step={next.site_id}
          about={name(next.site_id)}
        />
      </p>{/if}
  {/if}
  {#if ports}<div class:stale>
      <SnapshotPorts
        {...ports}
        name={(id) => (stepOf(id) ? name(id) : (then?.names[id] ?? id))}
        {stepOf}
        {onsite}
      />
    </div>{/if}
  {#if model.sites.length}
    <!-- Under the stats, as on Raven Colonial's system card: what the builds
         counted in this view unlock for the whole system, from the plan
         itself, folded with how many there are; then the haul. -->
    <div class="summary-extras" data-summary-extras>
      {#if people.ports.length || people.leftOut}
        <h3 id="plan-people-title">Population</h3>
        <PeopleWhenFull {people} name={portName} {onsite} />
      {/if}
      {#if unlocks.length}<details data-summary-unlocks>
          <summary
            ><h3 id="plan-unlocks-title">
              System unlocks ({unlocks.length})
            </h3></summary
          >
          <ul class="summary-unlocks" aria-labelledby="plan-unlocks-title">
            {#each unlocks as unlock (unlock)}<li>{unlock}</li>{/each}
          </ul>
        </details>{:else}<h3 id="plan-unlocks-title">System unlocks</h3>
        <p class="plan-muted" data-summary-unlocks>Nothing unlocked yet.</p>
      {/if}
      {#if haulLeft || progress}
        <h3 id="plan-haul-title">Haul</h3>
        <dl class="summary-haul">
          {#if haulLeft}<div
              class:stale={stale && view === 'after_plan'}
              data-summary-haul="left"
            >
              <dt>Cargo for planned builds</dt>
              {#if view === 'now'}<dd class="plan-muted">
                  counted for “Whole plan built” only
                </dd>{:else if haulLeft.builds === 0}<dd>
                  nothing: no build is only planned
                  <SnapshotChange
                    change={haulChange}
                    better="fewer"
                    unit=" t"
                  />
                </dd>{:else}<dd>
                  {stillToHaulText(haulLeft)}
                  <SnapshotChange
                    change={haulChange}
                    better="fewer"
                    unit=" t"
                  />
                </dd>{/if}
            </div>{/if}
          {#if progress}<div data-summary-haul="building">
              <dt>Being built</dt>
              <dd>{inGameProgressText(progress)}</dd>
            </div>{/if}
        </dl>
      {/if}
    </div>
  {/if}
  {#if evaluation}<details class="summary-about">
      <summary>About these figures</summary>
      <!-- A choice made once, kept in this browser: the words "Our guess"
           beside System stats says while it is on. -->
      {#if weightedStats}<div class="stats-weighting">
          <div class="stats-weighting-choice">
            <label
              ><input
                type="checkbox"
                checked={weightingOn}
                aria-describedby="plan-weighting-mark plan-weighting-note"
                data-plan-stats-weighting
                onchange={(event) =>
                  planStatsWeighting.set(
                    event.currentTarget.checked ? 'on' : 'off',
                  )}
              />
              <span>Apply the first-port bonus and later-build reduction</span
              ></label
            >
          </div>
          <span id="plan-weighting-note" hidden>{WEIGHTING_NOTE}</span>
        </div>{/if}
      <p class="plan-muted">
        Rules version <code>{evaluation.rulebook_release}</code>. System stats
        from Colonization Construction v3, by DaftMav. Population as real
        colonies showed it in December 2026. The system score is not worked out
        yet.
      </p>
    </details>{/if}
</svelte:element>

<style>
  /* One thing after another, each under a thin line. */
  .summary-pane > h3 {
    margin: 0.65rem 0 0.35rem;
    padding-top: 0.55rem;
    border-top: 1px solid var(--line);
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
    scroll-margin-top: 0.5rem;
  }
  .summary-pane > .pane-heading {
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 0.35rem 0.5rem;
    margin-bottom: 0.6rem;
  }
  .summary-name {
    display: grid;
    gap: 0.1rem;
  }
  .summary-name h2 {
    font-size: 1.3rem;
    line-height: 1.1;
  }
  .pane-heading > :global(.snapshot-bar) {
    flex: 0 1 auto;
    justify-content: flex-end;
    margin: 0;
  }
  /* The two figures a plan turns on. */
  .summary-points {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
  }
  .tier {
    position: relative;
    display: grid;
  }
  .tier.negative {
    --number: var(--danger);
    --number-glow: none;
    text-decoration: none;
  }
  .tier > :global(.snapshot-change) {
    position: absolute;
    top: 0.6rem;
    right: 0.7rem;
  }
  /* How the steps stand, each count over its word. */
  .summary-results {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.4rem;
    margin: 0.6rem 0 0;
    font-size: 0.75rem;
  }
  .summary-pane .summary-results > * {
    display: grid;
    justify-items: center;
    gap: 0.15rem;
    padding: 0.35rem 0.1rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
    color: var(--text-muted);
    line-height: 1.2;
  }
  .summary-results strong {
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.3rem;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .summary-results > * > span {
    display: inline-flex;
    align-items: center;
    gap: 0.1rem;
    white-space: nowrap;
  }
  .summary-results .fine strong {
    color: var(--ok);
  }
  .summary-pane .summary-results .bad {
    border-color: var(--alarm);
    background: var(--hazard);
    color: var(--text);
    font-weight: 650;
  }
  .summary-pane .summary-results .bad:is(:hover, :focus-visible) {
    box-shadow: 0 0 14px color-mix(in srgb, var(--alarm) 55%, transparent);
  }
  /* Needs attention: a warning mark, the problem in words, then a small
     button for each step or body it is about. */
  .attention-list > .attention-line {
    margin: 0.35rem 0;
  }
  .attention-line {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    gap: 0.4rem;
    line-height: 1.35;
  }
  .attention-mark {
    color: var(--warn);
  }
  .attention-text {
    min-width: 0;
  }
  .attention-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    margin: 0.25rem 0 0;
    padding: 0;
    list-style: none;
  }
  .attention-pills > li {
    margin: 0;
  }
  /* A body with the steps that wait for it has a line of its own. */
  .attention-pills > .with-waiting {
    display: flex;
    flex: 1 0 100%;
    gap: 0.4rem;
    align-items: baseline;
    min-width: 0;
  }
  .with-waiting > .attention-pill {
    flex: none;
  }
  .with-waiting > .pill-waiting {
    flex: 1;
    margin: 0;
    overflow-wrap: anywhere;
    color: var(--text-muted);
  }
  /* Narrower than the page's other buttons, which fill the summary. */
  .summary-pane .attention-pill {
    --text-muted: var(--text-on-plate);
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    width: auto;
    min-height: 1.6rem;
    padding: 0.1rem 0.55rem;
    border-radius: var(--radius-pill);
    font-size: 0.8rem;
    line-height: 1.2;
    text-align: left;
  }
  .attention-pill:hover {
    border-color: var(--neon);
  }
  .attention-more {
    border-style: dashed;
    color: var(--text-muted);
  }
  .pill-step,
  .pill-short {
    flex: none;
    white-space: nowrap;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  /* System stats: five instruments, three over two. */
  .plan-stats {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    margin: 0.6rem 0 0;
  }
  .plan-stats > :not(h3, .experimental-mark) {
    grid-column: 1 / -1;
  }
  .security-note {
    margin: 0.35rem 0 0;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.4;
  }
  .plan-stats h3 {
    margin: 0 0 0.3rem;
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
  }
  .gauges {
    --gauge-size: 5rem;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.3rem 0.1rem;
  }
  .gauges > div {
    display: grid;
    align-content: start;
    justify-items: center;
    width: 5.3rem;
  }
  /* The two under the three have room for their longer names on one line. */
  .gauges > div:nth-child(n + 4) {
    width: 7.6rem;
  }
  .gauges > div:nth-child(n + 4) :global(figure) {
    grid-template-columns: 100%;
  }
  .gauges > div:nth-child(n + 4) :global(figcaption) {
    width: max-content;
  }
  /* The buttons take their room from the gauges, so that what needs
     attention stays as high on the page as it was. */
  .gauges.improving {
    --gauge-size: 4.5rem;
    row-gap: 0;
  }
  .gauges .improve {
    width: auto;
    min-height: 1.5rem;
    padding: 0 0.7rem;
    font-size: 0.75rem;
    line-height: 1;
  }
  /* The experimental weighting: a small choice under the figures it changes. */
  .stats-weighting {
    margin: 0.3rem 0 0;
  }
  .stats-weighting-choice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.5rem;
  }
  .stats-weighting label {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
    min-height: 1.5rem;
    font-size: 0.8rem;
    line-height: 1.3;
    cursor: pointer;
  }
  .stats-weighting input {
    flex: none;
    width: 1rem;
    min-height: 0;
    height: 1rem;
    margin: 0.05rem 0 0;
    padding: 0;
    accent-color: var(--neon);
  }
  .experimental-mark {
    border: 1px solid var(--warn);
    border-radius: var(--radius-pill);
    padding: 0 0.45rem;
    color: var(--warn);
    font-size: 0.75rem;
    line-height: 1.5;
  }
  /* System unlocks and the haul: small type, like the stats above them. */
  .summary-extras {
    margin-bottom: 0.85rem;
  }
  .summary-extras h3 {
    margin: 0.85rem 0 0.4rem;
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
  }
  .summary-extras > details {
    margin-top: 0.7rem;
  }
  .summary-extras > p {
    margin: 0;
    font-size: 0.8rem;
  }
  /* A bullet for each, so that one that runs onto a second line is not
     read as two. */
  .summary-extras summary {
    width: fit-content;
    cursor: pointer;
  }
  .summary-extras summary h3 {
    display: inline;
  }
  .summary-unlocks {
    display: grid;
    gap: 0.2rem;
    margin: 0.4rem 0 0;
    padding-left: 1.1rem;
    list-style: disc;
    font-size: 0.8rem;
    line-height: 1.3;
  }
  .summary-unlocks ::marker {
    color: var(--text-muted);
  }
  /* Each line's name, then its words, which wrap under themselves. */
  .summary-haul {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 0.3rem 0.6rem;
    margin: 0;
    font-size: 0.8rem;
    line-height: 1.3;
  }
  .summary-haul > div {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }
  .summary-haul dt {
    color: var(--text-muted);
  }
  .summary-haul dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .next-shop {
    margin: 0.4rem 0 0;
  }
  /* Building now: one line for each build, its number and name, then its
     body, so the list stays short. */
  .building-list li {
    margin: 0.2rem 0;
  }
  .building-row {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 1.9rem;
    padding: 0.2rem 0.5rem;
    line-height: 1.25;
  }
  .building-row :global(.plan-icon) {
    flex-shrink: 0;
  }
  .building-name {
    min-width: 0;
    font-weight: 600;
  }
  .building-where {
    margin-left: auto;
    color: var(--text-muted);
    white-space: nowrap;
  }
  .building-row .pill-step,
  .building-where {
    font-variant-numeric: tabular-nums;
  }
  .summary-view {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  /* Where the figures come from: folded away at the foot of the Summary. */
  .summary-about {
    margin-top: 0.75rem;
    font-size: 0.8rem;
  }
  .summary-about summary {
    width: fit-content;
    color: var(--text-muted);
    cursor: pointer;
  }
  .summary-about p {
    margin: 0.3rem 0 0;
  }
</style>
