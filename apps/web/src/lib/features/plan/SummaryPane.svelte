<script lang="ts">
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import type { PlannerModel } from './model';
  import { locationLabel, type PlannerLocation } from './locations';
  import { attentionItems } from './attention';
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
  const attention = $derived(
    attentionItems({ model, bodies, facilities, evaluation, view, systemName }),
  );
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
  <h3 id="plan-attention-title">Needs attention</h3>
  <!-- One line for each problem, most serious first, with the steps or
       bodies it is about: each opens that step or body. -->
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
                      onclick={() => onstep(pill.site_id)}
                      ><!-- Read out as "Step 12: Orbis, 3 short". --><span
                        class="plan-sr-only">Step</span
                      > <span class="pill-step">{pill.step}</span><span
                        class="plan-sr-only">:</span
                      >
                      <span>{pill.name}</span
                      >{#if pill.short !== undefined}<span class="plan-sr-only"
                          >,</span
                        >
                        <span class="pill-short">{pill.short} short</span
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
  .plan-stats p {
    margin: 0;
    font-size: 0.75rem;
  }
</style>
