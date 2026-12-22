<script lang="ts">
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import type { HaulSite } from '$lib/api/client';
  import type { PlannerModel } from './model';
  import type { JoinedSites } from './haul-sites';
  import { locationLabel, type PlannerLocation } from './locations';
  import { attentionCount, attentionItems } from './attention';
  import { facilityName } from './facility-names';
  import { planStatsWeighting } from '$lib/persistence/stores';
  import Term from '$lib/features/explore/Term.svelte';
  import PlanIcon from './PlanIcon.svelte';
  import SnapshotBar from './SnapshotBar.svelte';
  import SnapshotChange from './SnapshotChange.svelte';
  import SnapshotPorts from './SnapshotPorts.svelte';
  import {
    createSnapshots,
    figureChange,
    mainPortShifts,
    STAT_PLACES,
    type Snapshots,
  } from './snapshots';
  import { signedPoints } from './header';
  import {
    STAT_ROWS,
    signedStat,
    statBarPercent,
    statDirection,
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
    canRetry = false,
    retrySeconds = 0,
    onretry,
    pending,
    stale,
    onsite,
    onbody,
    systemName = '',
    inPanel = false,
    realSites = null,
    joined = {},
    snapshots = createSnapshots(),
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    evaluation: PlanEvaluationV1 | null;
    /** Built so far or Whole plan built, as chosen in the command bar. */
    view: 'now' | 'after_plan';
    error: string;
    canRetry?: boolean;
    retrySeconds?: number;
    onretry?: () => void;
    pending: boolean;
    stale: boolean;
    /** Opens a site's card: from a step in Needs attention or Building now. */
    onsite: (id: string) => void;
    /** Opens a body's card: from a body in Needs attention. */
    onbody: (id: string) => void;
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
  } = $props();
  /** Why the weighting is marked experimental. */
  const WEIGHTING_NOTE =
    "The percentages are Frontier's. Which build counts as the first is our guess: the first one counted in the build order, of any kind.";
  const totals = $derived(evaluation?.[view]);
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
  const attention = $derived(
    attentionItems({ model, bodies, facilities, evaluation, view, systemName }),
  );
  /** The same number as the Summary in short and Review & export give. */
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
  /** What the builds counted in this view unlock for the whole system. */
  const unlocks = $derived(systemUnlocks(model.sites, facilities, view));
  const haulLeft = $derived(stillToHaul(evaluation?.cargo));
  const progress = $derived(inGameProgress(realSites, model.sites, joined));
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
  /** Its own name, else its facility's as the picker and the card call it
   * ("Scientific outpost"). */
  function name(id: string): string {
    const site = model.sites.find((site) => site.site_id === id);
    const facility = facilities.find((item) => item.id === site?.facility_id);
    return (
      site?.name || (facility ? facilityName(facility, facilities) : null) || id
    );
  }
  /** "on A 5", or "not placed" for a build with no body yet: the body is
   * named as such, so its number is not read as the step's. */
  function where(id: string): string {
    const site = model.sites.find((site) => site.site_id === id);
    if (!site) return '';
    if (site.body_ref === null) return 'not placed';
    return `on ${locationLabel(site.body_ref, locations, bodies, systemName)}`;
  }
  /** A step's number in the build order, from 1. */
  function stepOf(id: string): number {
    return model.sites.findIndex((site) => site.site_id === id) + 1;
  }
</script>

{#snippet tierPoints(tier: 2 | 3, value: number)}
  <span class:negative={value < 0} data-summary-tier={tier}
    >T{tier}
    {signedPoints(value)}{#if value < 0}<span class="plan-sr-only"
        >&nbsp;short</span
      >{/if}</span
  >
  {#if then}<SnapshotChange
      change={figureChange(value, then.evaluation[view][`t${tier}`])}
    />{/if}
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
    {#if !inPanel}<h2 id="plan-summary-title" tabindex="-1">Summary</h2>{/if}
    <!-- Which figures: the choice is in the command bar at the top. -->
    <span class="summary-view" data-summary-view
      >{view === 'now' ? 'Built so far' : 'Whole plan built'}</span
    >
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
      <!-- One line for the points, as the title row shows them, so they stay
           in view in this column when the title has scrolled away; then what
           the next port of each tier costs. -->
      <dl class="next-port summary-points">
        <div data-summary-points>
          <dt>Points</dt>
          <dd>
            {@render tierPoints(2, totals.t2)}
            <span aria-hidden="true">·</span>
            {@render tierPoints(3, totals.t3)}
          </dd>
        </div>
        <div>
          <dt>Next Tier 2 port cost</dt>
          <dd>{evaluation.next_port_cost.t2} T2</dd>
        </div>
        <div>
          <dt>Next Tier 3 port cost</dt>
          <dd>{evaluation.next_port_cost.t3} T3</dd>
        </div>
      </dl>
      <div class="summary-results">
        <span><PlanIcon kind="OK" /> {evaluation.summary.OK} OK</span><span
          ><PlanIcon kind="BLOCKED" />
          {evaluation.summary.BLOCKED} Blocked</span
        ><span
          ><PlanIcon kind="NEEDS_INFO" />
          {evaluation.summary.NEEDS_INFO} Needs info</span
        >
      </div>
    {:else if model.sites.length}<p class="plan-empty">
        Construction points show here once the plan is worked out.
      </p>{/if}
  </div>
  <!-- What the member may have to act on comes first, in view without
       scrolling. -->
  <h3 id="plan-attention-title">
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
                        <span class="pill-short">needs {pill.short} more</span
                        >{/if}</button
                    >{:else}<button
                      type="button"
                      class="attention-pill"
                      data-body-ref={pill.body_ref}
                      title={pill.title}
                      aria-describedby={messageId}
                      onclick={() => onbody(pill.body_ref)}>{pill.name}</button
                    >{/if}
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
  {#if evaluation}<div class:stale>
      {#if stats}<div
          class="plan-stats"
          class:comparing={!!statsThen}
          data-plan-stats
        >
          <h3>
            <Term
              label="System stats"
              help={weightingOn
                ? "All your builds added up, with the percentages applied. A build's own card shows its figures without them. Data by DaftMav."
                : 'All your builds added up. Data by DaftMav.'}
            />
          </h3>
          <dl>
            {#each STAT_ROWS as [key, label] (key)}
              {@const value = stats[key]}
              {@const direction = statDirection(value)}
              <div data-plan-stat={key}>
                <dt>{label}</dt>
                <dd>
                  <span class="stat-track" aria-hidden="true"
                    ><span class="stat-half minus"
                      >{#if direction === 'minus'}<span
                          class="stat-bar"
                          style:width={`${statBarPercent(value, scale)}%`}
                        ></span>{/if}</span
                    ><span class="stat-half plus"
                      >{#if direction === 'plus'}<span
                          class="stat-bar"
                          style:width={`${statBarPercent(value, scale)}%`}
                        ></span>{/if}</span
                    ></span
                  ><span class="stat-value">{signedStat(value)}</span
                  >{#if statsThen}<SnapshotChange
                      change={figureChange(value, statsThen[key], STAT_PLACES)}
                    />{/if}
                </dd>
              </div>
            {/each}
          </dl>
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
                  <span
                    >Apply the first-port bonus and later-build reduction</span
                  ></label
                >
                <span id="plan-weighting-mark" class="experimental-mark"
                  ><Term label="Experimental" help={WEIGHTING_NOTE} /></span
                >
              </div>
              <span id="plan-weighting-note" hidden>{WEIGHTING_NOTE}</span>
            </div>{/if}
        </div>{/if}
    </div>{/if}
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
      <p class="plan-muted">
        Rules version <code>{evaluation.rulebook_release}</code>. System stats
        from Colonization Construction v3, by DaftMav. Population and the system
        score are not worked out yet.
      </p>
    </details>{/if}
</svelte:element>

<style>
  .summary-pane > h3 {
    margin: 0.75rem 0 0.35rem;
  }
  /* Needs attention: a warning mark, the problem in words, then a small
     button for each step or body it is about. */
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
    gap: 0.3rem;
    margin: 0.3rem 0 0;
    padding: 0;
    list-style: none;
  }
  .attention-pills > li {
    margin: 0;
  }
  /* Narrower than the page's other buttons, which fill the summary. */
  .attention-pill {
    display: inline-flex;
    align-items: baseline;
    gap: 0.3rem;
    width: auto;
    min-height: 1.75rem;
    padding: 0.15rem 0.55rem;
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
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  /* System stats: one row each, a bar that grows right (plus) or left
     (minus) from the middle, on one scale, and the signed figure. */
  .plan-stats {
    margin: 0.85rem 0;
  }
  .plan-stats h3 {
    margin: 0 0 0.4rem;
  }
  .plan-stats dl {
    display: grid;
    gap: 0.3rem;
    margin: 0 0 0.4rem;
  }
  .plan-stats dl > div {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(7.5rem, 50%);
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8rem;
  }
  .plan-stats dt {
    color: var(--text-muted);
  }
  .plan-stats dd {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0;
  }
  .stat-track {
    display: flex;
    flex: 1 1 auto;
    min-width: 4rem;
    height: 0.55rem;
    border-radius: var(--radius-pill);
    background: var(--panel-sunken);
  }
  .stat-half {
    display: flex;
    flex: 1 1 0;
  }
  .stat-half.minus {
    justify-content: flex-end;
  }
  .stat-half.plus {
    border-left: 1px solid var(--line-strong);
  }
  .stat-bar {
    min-width: 2px;
    height: 100%;
  }
  .minus .stat-bar {
    border-radius: var(--radius-pill) 0 0 var(--radius-pill);
    background: var(--danger);
  }
  .plus .stat-bar {
    border-radius: 0 var(--radius-pill) var(--radius-pill) 0;
    background: var(--ok);
  }
  .stat-value {
    min-width: 2.8rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  /* Room for the change beside each figure: the bar gives way, and every
     change takes the same room, so that the bars stay one length and can
     still be compared. */
  .comparing dl > div {
    grid-template-columns: minmax(0, 1fr) minmax(7.5rem, 57%);
  }
  .comparing .stat-track {
    min-width: 1.5rem;
  }
  .comparing .stat-value {
    flex: none;
    min-width: 3.4rem;
  }
  .comparing dd :global(.snapshot-change) {
    flex: none;
    min-width: 3.2rem;
    text-align: right;
  }
  /* The experimental weighting: a small choice under the figures it changes. */
  .stats-weighting {
    margin: 0.5rem 0;
  }
  .stats-weighting-choice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.5rem;
    margin-bottom: 0.2rem;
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
    font-size: 0.7rem;
    line-height: 1.5;
  }
  /* System unlocks and the haul: small type, like the stats above them. */
  .summary-extras {
    margin-bottom: 0.85rem;
  }
  .summary-extras h3 {
    margin: 0.85rem 0 0.4rem;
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
  /* The points on one line, beside their name like the port costs under them. */
  .summary-points dd {
    font-variant-numeric: tabular-nums;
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
