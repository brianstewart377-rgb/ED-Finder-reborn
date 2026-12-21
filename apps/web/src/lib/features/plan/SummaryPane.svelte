<script lang="ts">
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import { locationSlots, type PlannerModel } from './model';
  import { locationLabel, type PlannerLocation } from './locations';
  import PlanIcon from './PlanIcon.svelte';
  import {
    STAT_ROWS,
    signedStat,
    statBarPercent,
    statDirection,
    statScale,
  } from './stats-presentation';
  let {
    model,
    bodies,
    facilities,
    locations,
    evaluation,
    view,
    onview,
    error,
    canRetry = false,
    retrySeconds = 0,
    onretry,
    pending,
    stale,
    onstep,
    onbody,
    onwhy,
    systemName = '',
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    evaluation: PlanEvaluationV1 | null;
    view: 'now' | 'after_plan';
    /** Shows the Now / After the plan switch beside the heading. */
    onview?: (view: 'now' | 'after_plan') => void;
    error: string;
    canRetry?: boolean;
    retrySeconds?: number;
    onretry?: () => void;
    pending: boolean;
    stale: boolean;
    onstep: (id: string) => void;
    onbody: (id: string) => void;
    onwhy: (id: string) => void;
    /** Lets a body's name be shortened ("A 5" for "<system> A 5"). */
    systemName?: string;
  } = $props();
  const totals = $derived(evaluation?.[view]);
  // An older API sends no stats; then the block is not shown.
  const stats = $derived(evaluation?.stats?.[view]);
  const scale = $derived(evaluation?.stats ? statScale(evaluation.stats) : 0);
  const firstBlocked = $derived(
    evaluation?.steps.find(
      (step) =>
        step.result === 'BLOCKED' &&
        model.sites.some((site) => site.site_id === step.site_id),
    ),
  );
  const unknownBodies = $derived([
    ...new Set(
      model.sites
        .filter(
          (site) =>
            site.body_ref !== null &&
            locations.some((location) => location.body_ref === site.body_ref) &&
            site.status !== 'demolished' &&
            locationSlots(model, bodies, site.body_ref)?.[
              `${site.slot_kind}_slots`
            ] == null,
        )
        .map((site) => site.body_ref!),
    ),
  ]);
  const building = $derived(
    model.sites.filter((site) => site.status === 'building'),
  );
  function name(id: string): string {
    const site = model.sites.find((site) => site.site_id === id);
    return (
      site?.name ||
      facilities.find((facility) => facility.id === site?.facility_id)?.name ||
      id
    );
  }
  /** The body a site goes on, so two builds of one kind can be told apart. */
  function where(id: string): string {
    const site = model.sites.find((site) => site.site_id === id);
    return site
      ? locationLabel(site.body_ref, locations, bodies, systemName)
      : '';
  }
</script>

<aside
  class="plan-pane summary-pane"
  aria-labelledby="plan-summary-title"
  data-plan-summary
  aria-busy={pending}
>
  <div class="pane-heading">
    <h2 id="plan-summary-title">Summary</h2>
    {#if onview}
      <div class="plan-view" role="group" aria-label="Points shown">
        <button
          type="button"
          aria-pressed={view === 'now'}
          onclick={() => onview('now')}>Now</button
        ><button
          type="button"
          aria-pressed={view === 'after_plan'}
          onclick={() => onview('after_plan')}>After the plan</button
        >
      </div>
    {:else}
      <span>{view === 'now' ? 'Now' : 'After the plan'}</span>
    {/if}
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
      <dl class="plan-totals">
        <div class:negative={totals.t2 < 0}>
          <dt>Tier 2</dt>
          <dd>
            {totals.t2}{#if totals.t2 < 0}<small>Deficit</small>{/if}
          </dd>
        </div>
        <div class:negative={totals.t3 < 0}>
          <dt>Tier 3</dt>
          <dd>
            {totals.t3}{#if totals.t3 < 0}<small>Deficit</small>{/if}
          </dd>
        </div>
      </dl>
      <dl class="next-port">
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
      {#if stats}<div class="plan-stats" data-plan-stats>
          <h3>System stats</h3>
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
                  ><span class="stat-value">{signedStat(value)}</span>
                </dd>
              </div>
            {/each}
          </dl>
          <p class="plan-muted">
            Each build's figures added up, from DaftMav's sheet. Population and
            system score are not worked out yet.
          </p>
        </div>{/if}
    {:else if model.sites.length}<p class="plan-empty">
        Construction points show here once the plan is worked out.
      </p>{/if}
  </div>
  <h3>Needs attention</h3>
  <ul class="attention-list">
    {#if firstBlocked}<li class:stale>
        <button type="button" onclick={() => onstep(firstBlocked.site_id)}
          >First blocked step: {name(firstBlocked.site_id)}</button
        >
      </li>{/if}
    {#each evaluation?.plan_checks ?? [] as check (check.code)}<li class:stale>
        {check.message} <small>{check.rule_ids.join(', ')}</small>
      </li>{/each}
    {#if unknownBodies.length}<li>
        <button type="button" onclick={() => onbody(unknownBodies[0])}
          >{unknownBodies.length}
          {unknownBodies.length === 1 ? 'body has' : 'bodies have'} builds with unknown
          slot counts</button
        >
      </li>{/if}
    {#if !firstBlocked && !evaluation?.plan_checks.length && !unknownBodies.length}<li
      >
        No items need attention.
      </li>{/if}
  </ul>
  <h3>Building now</h3>
  {#if building.length}<ul class="attention-list">
      {#each building as site (site.site_id)}<li>
          <button
            type="button"
            disabled={!evaluation?.steps.some(
              (step) => step.site_id === site.site_id,
            )}
            aria-label={`Building: ${name(site.site_id)}, ${where(site.site_id)}`}
            onclick={() => onwhy(site.site_id)}
            ><PlanIcon kind="building" />
            {name(site.site_id)}<small class="plan-muted"
              >{where(site.site_id)}</small
            ></button
          >
        </li>{/each}
    </ul>{:else}<p class="plan-muted">No builds in progress.</p>{/if}
  {#if evaluation}<p class="plan-muted rulebook">
      Rulebook: {evaluation.rulebook_release}
    </p>{/if}
</aside>

<style>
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
  .plan-stats p {
    margin: 0;
    font-size: 0.75rem;
  }
</style>
