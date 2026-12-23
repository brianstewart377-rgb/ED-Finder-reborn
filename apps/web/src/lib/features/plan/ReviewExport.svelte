<script lang="ts">
  import { tick } from 'svelte';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
    PlanIssueV1,
  } from '$lib/api';
  import InspectPopout from '$lib/components/InspectPopout.svelte';
  import {
    attentionCount as countAttention,
    attentionItems,
    waitingWords,
  } from './attention';
  import { facilityShortName } from './facility-names';
  import {
    locationAliases,
    locationSlots,
    surfaceSlotPrediction,
    type PlannerModel,
  } from './model';
  import { locationLabel, placeName, type PlannerLocation } from './locations';
  import PlanIcon from './PlanIcon.svelte';
  import { PLAN_WORDS, restatesStatus, resultLabel } from './presentation';
  import { STATUS_LABELS } from './site-card';
  import { planAccount } from './account/plan-account.svelte';

  let {
    model,
    bodies,
    facilities,
    locations,
    evaluation,
    systemName,
    stale,
    pending,
    error,
    issues = [],
    canNavigate = true,
    open,
    trigger,
    onclose,
    onexport,
    onstep,
    onbody,
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1 | undefined;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    evaluation: PlanEvaluationV1 | null;
    systemName: string;
    stale: boolean;
    pending: boolean;
    error: string;
    issues?: PlanIssueV1[];
    canNavigate?: boolean;
    open: boolean;
    trigger?: HTMLElement;
    onclose: () => void;
    onexport: () => void;
    onstep: (id: string) => void;
    onbody: (ref: string, kind?: 'orbital' | 'surface') => void;
  } = $props();

  const STATUSES = ['planned', 'building', 'complete', 'demolished'] as const;
  const counts = $derived(
    STATUSES.map((status) => ({
      status,
      count: model.sites.filter((site) => site.status === status).length,
    })),
  );
  /** The Summary's "Needs attention" lines, the same ones, for the plan. */
  const attention = $derived(
    bodies
      ? attentionItems({
          model,
          bodies,
          facilities,
          evaluation,
          view: 'after_plan',
          systemName,
        })
      : [],
  );
  const slots = $derived(
    locations.flatMap((location) => {
      const totals = locationSlots(model, bodies, location.body_ref);
      const kinds: ('orbital' | 'surface')[] =
        location.kind === 'belt' || location.is_landable === false
          ? ['orbital']
          : ['orbital', 'surface'];
      return kinds
        .filter((kind) => totals?.[`${kind}_slots`] == null)
        .map((kind) => ({ location, kind }));
    }),
  );
  const predictions = $derived(
    locations.filter(
      (location) =>
        surfaceSlotPrediction(location.body) !== null &&
        !locationAliases(bodies, location.body_ref).some(
          (ref) => model.slots[ref]?.surface_slots != null,
        ),
    ),
  );
  const missingBodies = $derived(
    locations
      .map((location) => ({
        location,
        notes:
          evaluation?.economies.notes.filter(
            (note) =>
              /^(?:unknown|missing)_/i.test(note.code) &&
              note.body_ref !== null &&
              locationAliases(bodies, location.body_ref).includes(
                note.body_ref,
              ),
          ) ?? [],
      }))
      .filter(
        ({ location, notes }) =>
          location.body?.missing_inputs?.length ||
          (location.body?.prediction_status === 'unknown' &&
            location.is_landable !== false &&
            location.body.prediction_reason) ||
          notes.length,
      ),
  );
  const invalidBuilds = $derived(
    model.sites.flatMap((site, index) => {
      const reported = issues.filter((issue) => issue.site_id === site.site_id);
      return reported.length ? [{ site, index, reported }] : [];
    }),
  );
  /** Counted as the Summary and the Summary in short count it: each build
   * or body once, with the builds the check could not read. */
  const attentionCount = $derived(
    countAttention(
      attention,
      invalidBuilds.map(({ site }) => site.site_id),
    ),
  );
  const notesCount = $derived(
    slots.length + predictions.length + missingBodies.length,
  );
  const unresolvedCount = $derived(attentionCount + notesCount);

  const TABS = [
    { id: 'overview', label: 'Overview' },
    { id: 'build-order', label: 'Build order' },
    { id: 'export', label: 'Export' },
  ] as const;
  type ReviewTab = (typeof TABS)[number]['id'];

  let tab = $state<ReviewTab>('overview');
  let tablist = $state<HTMLDivElement>();
  let unresolvedList = $state<HTMLDivElement>();

  let missingOpen = $state(false);

  // Every time the pop-out is opened it starts on the Overview.
  $effect(() => {
    if (open) return;
    tab = 'overview';
    missingOpen = false;
  });

  function activateTab(next: ReviewTab): void {
    // Focus before hiding the outgoing panel, including pointer activation in
    // browsers that do not focus buttons on click.
    tablist
      ?.querySelector<HTMLButtonElement>(`[data-review-tab="${next}"]`)
      ?.focus({ preventScroll: true });
    tab = next;
  }

  function navigateTabs(event: KeyboardEvent, current: ReviewTab): void {
    const index = TABS.findIndex((item) => item.id === current);
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % TABS.length;
        break;
      case 'ArrowLeft':
        next = (index + TABS.length - 1) % TABS.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    activateTab(TABS[next].id);
  }

  /** Move to the first unresolved item that can be opened, if any. */
  async function goToFirstItem(): Promise<void> {
    if (tab !== 'overview') {
      tab = 'overview';
      await tick();
    }
    const first = unresolvedList?.querySelector<HTMLButtonElement>(
      'button:not(:disabled)',
    );
    // The first may be inside the line that opens.
    if (first?.closest('[data-review-missing]')) {
      missingOpen = true;
      await tick();
    }
    first?.focus();
  }

  const buildRows = $derived(
    model.sites.map((site, index) => ({
      site,
      index,
      step: evaluation?.steps.find((step) => step.site_id === site.site_id),
    })),
  );

  function name(id: string): string {
    const site = model.sites.find((site) => site.site_id === id);
    const facility = facilities.find((item) => item.id === site?.facility_id);
    return (
      site?.name ||
      (facility ? facilityShortName(facility, facilities) : null) ||
      id
    );
  }

  /** The API's reasons for a body's surface prediction, in plain words; none
   * for a body that is not meant to have one. */
  function predictionReasonWords(reason: string): string | null {
    switch (reason) {
      case 'surface prediction is not applicable to this body type':
        return null;
      case 'body is not landable':
        return 'It cannot be landed on, so it has no surface slots.';
      case 'insufficient data for validated prediction algorithm':
        return 'Too little is known about it to predict its surface slots.';
      default:
        return reason;
    }
  }

  const INPUT_WORDS: Record<string, string> = {
    is_landable: 'whether it can be landed on',
    radius_km: 'radius',
  };
  /** What a body's notes say is not known, named once each; a note in other
   * words is given as it is. */
  function notKnown(
    inputs: readonly string[],
    messages: readonly string[],
  ): { names: string[]; others: string[] } {
    const names = inputs.map(
      (input) => INPUT_WORDS[input] ?? input.replaceAll('_', ' '),
    );
    const others: string[] = [];
    for (const message of messages) {
      const fact = /^(.+?) (?:is|are) (?:unknown|missing);/u.exec(message)?.[1];
      if (!fact) others.push(message);
      else names.push(fact[0].toLowerCase() + fact.slice(1));
    }
    return { names: [...new Set(names)], others };
  }

  function plural(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
  }
</script>

<InspectPopout
  id="plan-review-export"
  title="Review & export"
  kind="review"
  {open}
  {trigger}
  {onclose}
  closeOnOutside={false}
  describedby="plan-review-description"
>
  <p id="plan-review-description" class="plan-muted">
    Check your plan, then save a copy.
  </p>
  {#if unresolvedCount > 0}
    <div class="review-banner" data-review-banner>
      <PlanIcon kind="NEEDS_INFO" />
      <p>
        <strong
          >{plural(
            attentionCount,
            'item needs attention',
            'items need attention',
          )}</strong
        >
        <span
          >and {plural(notesCount, 'note', 'notes')} about the data, each listed below.</span
        >
      </p>
      {#if canNavigate}
        <button type="button" class="quiet-button" onclick={goToFirstItem}
          >Go to first item</button
        >
      {/if}
    </div>
  {/if}
  <div
    bind:this={tablist}
    role="tablist"
    aria-label="Review sections"
    class="plan-task-tabs review-tabs"
  >
    {#each TABS as item (item.id)}
      <button
        id={`plan-review-tab-${item.id}`}
        type="button"
        role="tab"
        data-review-tab={item.id}
        aria-selected={tab === item.id}
        aria-controls={`plan-review-panel-${item.id}`}
        tabindex={tab === item.id ? 0 : -1}
        onclick={() => activateTab(item.id)}
        onkeydown={(event) => navigateTabs(event, item.id)}>{item.label}</button
      >
    {/each}
  </div>
  <!-- Every panel stays mounted so the unresolved list keeps its focus targets. -->
  <div
    id="plan-review-panel-overview"
    role="tabpanel"
    aria-labelledby="plan-review-tab-overview"
    hidden={tab !== 'overview'}
    inert={tab !== 'overview'}
  >
    <div class="review-layout">
      <section
        class="review-summary"
        aria-labelledby="plan-review-summary-title"
        aria-busy={pending}
      >
        <h3 id="plan-review-summary-title">Plan summary</h3>
        <p>
          <strong>{systemName}</strong> · ID64 <code>{model.system_id64}</code>
        </p>
        <p>{plural(model.sites.length, 'build', 'builds')}</p>
        <ul class="review-item-counts" aria-label="Builds by status">
          {#each counts as item (item.status)}
            <li>{STATUS_LABELS[item.status]}: {item.count}</li>
          {/each}
        </ul>
        {#if !model.sites.length}<p class="plan-muted">
            Add a Primary Port to see this plan's construction points.
          </p>{/if}
        {#if error}<p class="plan-error" role="alert">{error}</p>{/if}
        {#if pending}<p class="plan-muted" role="status">
            Working out the plan…
          </p>{/if}
        {#if stale && evaluation}<p class="plan-muted">
            Showing the results from before your last change.
          </p>{/if}
        <div class:stale={stale && !!evaluation}>
          {#if evaluation}
            {#each ['now', 'after_plan'] as view (view)}
              {@const totals = evaluation[view as 'now' | 'after_plan']}
              {@const viewLabel =
                view === 'now' ? PLAN_WORDS.now : PLAN_WORDS.afterThePlan}
              <section aria-label={viewLabel}>
                <h4>{viewLabel}</h4>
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
              </section>
            {/each}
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
              <span><PlanIcon kind="OK" /> {evaluation.summary.OK} OK</span>
              <span
                ><PlanIcon kind="BLOCKED" />
                {evaluation.summary.BLOCKED} Blocked</span
              >
              <span
                ><PlanIcon kind="NEEDS_INFO" />
                {evaluation.summary.NEEDS_INFO} Needs info</span
              >
            </div>
          {:else if model.sites.length}
            <p class="plan-empty">
              Construction points show here once the plan is worked out.
            </p>
          {/if}
        </div>
      </section>

      <div class="review-details" bind:this={unresolvedList}>
        <p class="plan-muted">
          Choose an item to go to its build, body or slot count.
        </p>
        {#if !canNavigate}<p class="plan-muted">
            Body and build editors are unavailable until planner data loads
            successfully.
          </p>{/if}
        {#if !bodies}<p class="plan-muted">
            System body data is unavailable; body and slot information cannot be
            reviewed yet.
          </p>{/if}
        <section aria-labelledby="plan-review-attention-title">
          <!-- The same lines as the Summary's "Needs attention", so the two
               lists never disagree. -->
          <h3 id="plan-review-attention-title">
            Needs attention ({attentionCount})
          </h3>
          <ul
            class="review-unresolved-list"
            aria-labelledby="plan-review-attention-title"
          >
            {#each invalidBuilds as { site, index, reported } (site.site_id)}
              <li>
                <button
                  type="button"
                  data-review-kind="invalid-build"
                  disabled={!canNavigate}
                  data-site-id={site.site_id}
                  onclick={() => onstep(site.site_id)}
                  >Invalid build: {name(site.site_id)} (step {index +
                    1})</button
                >
                {#each reported as issue, issueIndex (issueIndex)}
                  <small>{issue.message} ({issue.code})</small>
                {/each}
              </li>
            {/each}
            {#each attention as item, itemIndex (item.key)}
              {@const messageId = `plan-review-attention-${itemIndex}`}
              <li
                class="review-attention"
                class:stale={stale && item.from_check}
                data-review-attention={item.key}
              >
                <span id={messageId}>{item.message}</span>
                {#if item.rule_ids.length}<small
                    >{item.rule_ids.join(', ')}</small
                  >{/if}
                {#if item.pills.length}<span class="review-pills">
                    {#each item.pills as pill (pill.kind === 'site' ? pill.site_id : pill.body_ref)}
                      {#if pill.kind === 'site'}<button
                          type="button"
                          class="review-pill"
                          data-review-kind="build"
                          data-site-id={pill.site_id}
                          disabled={!canNavigate}
                          aria-describedby={messageId}
                          onclick={() => onstep(pill.site_id)}
                          ><span class="plan-sr-only">Step</span>
                          <span class="pill-step">{pill.step}</span><span
                            class="plan-sr-only">:</span
                          >
                          <span>{pill.name}</span
                          >{#if pill.short !== undefined}<span
                              class="plan-sr-only">,</span
                            >
                            <span class="pill-short"
                              ><span class="plan-sr-only">needs</span>
                              {pill.short} more</span
                            >{/if}</button
                        >{:else}<span class="review-body"
                          ><button
                            type="button"
                            class="review-pill"
                            data-review-kind="body"
                            data-body-ref={pill.body_ref}
                            title={pill.title}
                            disabled={!canNavigate}
                            aria-describedby={messageId}
                            onclick={() => onbody(pill.body_ref)}
                            >{pill.name}</button
                          >
                          {#if pill.waiting?.length}<small class="pill-waiting"
                              >{waitingWords(pill)}</small
                            >{/if}</span
                        >{/if}
                    {/each}
                  </span>{/if}
              </li>
            {/each}
            {#if !attentionCount && bodies}<li>
                Nothing needs attention.
              </li>{/if}
          </ul>
        </section>
        <section aria-labelledby="plan-review-notes-title">
          <h3 id="plan-review-notes-title">
            Notes about the data ({notesCount})
          </h3>
          <ul
            class="review-unresolved-list"
            aria-labelledby="plan-review-notes-title"
          >
            {#each slots as { location, kind } (`${location.body_ref}:${kind}`)}
              <li>
                <button
                  type="button"
                  data-review-kind="unknown-slot"
                  disabled={!canNavigate}
                  data-body-ref={location.body_ref}
                  data-slot-kind={kind}
                  onclick={() => onbody(location.body_ref, kind)}
                  >Unknown {kind} slots: {location.name}</button
                >
              </li>
            {/each}
            <!-- One line for all of them: a fact that is not known is a note,
                 not a problem, and most systems have many. -->
            {#if missingBodies.length}<li>
                <details data-review-missing bind:open={missingOpen}>
                  <summary
                    >{plural(
                      missingBodies.length,
                      'body has facts',
                      'bodies have facts',
                    )} that are not known</summary
                  >
                  <p class="plan-muted">
                    The figures are worked out without them.
                  </p>
                  <ul class="review-missing">
                    {#each missingBodies as { location, notes } (location.body_ref)}
                      {@const reason = location.body?.prediction_reason
                        ? predictionReasonWords(location.body.prediction_reason)
                        : null}
                      {@const unknown = notKnown(
                        location.body?.missing_inputs ?? [],
                        notes.map((note) => note.message),
                      )}
                      <li>
                        <button
                          type="button"
                          data-review-kind="missing-data"
                          disabled={!canNavigate}
                          data-body-ref={location.body_ref}
                          title={location.name}
                          onclick={() => onbody(location.body_ref)}
                          >{placeName(location, systemName)}</button
                        >
                        <span class:stale
                          >{#if unknown.names.length}Not known: {unknown.names.join(
                              ', ',
                            )}.{/if}
                          {unknown.others.join(' ')}
                          {reason ?? ''}</span
                        >
                      </li>
                    {/each}
                  </ul>
                </details>
              </li>{/if}
            {#each predictions as location (location.body_ref)}
              <li>
                <button
                  type="button"
                  data-review-kind="prediction"
                  disabled={!canNavigate}
                  data-body-ref={location.body_ref}
                  data-slot-kind="surface"
                  onclick={() => onbody(location.body_ref, 'surface')}
                  >Prediction-only surface slots: {location.name}</button
                >
                <small
                  >{`Source: predicted${location.body?.prediction_version ? ` · ${location.body.prediction_version}` : ''}. Verify in Architect Mode.`}</small
                >
              </li>
            {/each}
            {#if !notesCount && bodies}<li>
                Nothing about the data is missing.
              </li>{/if}
          </ul>
        </section>
      </div>
    </div>
  </div>
  <div
    id="plan-review-panel-build-order"
    role="tabpanel"
    aria-labelledby="plan-review-tab-build-order"
    hidden={tab !== 'build-order'}
    inert={tab !== 'build-order'}
  >
    <h3>Build order</h3>
    {#if buildRows.length}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll the table sideways on narrow screens.) -->
      <div
        class="review-table-wrap"
        class:stale={stale && !!evaluation}
        role="region"
        aria-label="Planned builds table"
        tabindex="0"
      >
        <table class="review-build-table">
          <caption class="plan-sr-only">
            Planned builds in order, with their location, status and check
            result
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Build</th>
              <th scope="col">Location</th>
              <th scope="col">Status</th>
              <th scope="col">Check</th>
            </tr>
          </thead>
          <tbody>
            {#each buildRows as { site, index, step } (site.site_id)}
              <tr>
                <td>{index + 1}</td>
                <th scope="row">{name(site.site_id)}</th>
                <td
                  >{locationLabel(
                    site.body_ref,
                    locations,
                    bodies,
                    systemName,
                  )}</td
                >
                <td class="review-status"
                  ><PlanIcon kind={site.status} />
                  {STATUS_LABELS[site.status]}</td
                >
                <td
                  >{#if !step}Not evaluated{:else if restatesStatus(site.status, step.result)}<span
                      aria-hidden="true">-</span
                    ><span class="plan-sr-only">{resultLabel[step.result]}</span
                    >{:else}<PlanIcon kind={step.result} />
                    {resultLabel[step.result]}{/if}</td
                >
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <p class="plan-empty">No builds are in this plan yet.</p>
    {/if}
  </div>
  <div
    id="plan-review-panel-export"
    role="tabpanel"
    aria-labelledby="plan-review-tab-export"
    hidden={tab !== 'export'}
    inert={tab !== 'export'}
  >
    <h3>Before you export</h3>
    <ul class="review-notes">
      <li>
        {planAccount.onAccount
          ? 'Your plan stays on your account.'
          : 'Your plan stays in this browser.'} Exporting saves a separate copy as
        a file.
      </li>
      <li>
        The file holds the system ID64, your planned builds in order with their
        status, and the slot counts you have entered. Slot counts you have not
        entered stay unknown.
      </li>
      <li>
        The file leaves out the catalogue facts, the points on the Overview and
        the lists of what needs attention.
      </li>
      <li>
        It is saved as <code>colony-plan-DRAFT-{model.system_id64}.json</code>
        and can be brought back with Import plan, in the More menu at the top.
      </li>
    </ul>
  </div>
  <div class="review-footer">
    {#if evaluation}<p class="plan-muted rulebook">
        Rulebook: {evaluation.rulebook_release}
      </p>{/if}
    <!-- The same words as the More menu's export (PlanWorkspace). -->
    <button
      type="button"
      class="primary-button"
      aria-label="Export plan (draft)"
      onclick={onexport}>Export plan (draft)</button
    >
  </div>
</InspectPopout>

<style>
  /* The points, large, as the Summary has them. */
  .plan-totals {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    margin: 0.3rem 0 0.7rem;
  }
  .plan-totals > div {
    padding: 0.5rem 0.75rem 0.6rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius);
    background: var(--number-face);
    box-shadow: var(--shadow-well);
  }
  .plan-totals dt {
    color: var(--heading);
    font-family: var(--font-hud);
    font-weight: 700;
  }
  .plan-totals dd {
    margin: 0;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 2.6rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  .plan-totals .negative {
    --number: var(--danger);
    --number-glow: none;
    text-decoration: none;
  }
  .plan-totals small {
    display: block;
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 400;
  }
  .next-port {
    margin: 0;
    font-size: 0.85rem;
  }
  .next-port > div {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.3rem 0;
    border-bottom: 1px solid var(--line);
  }
  .next-port dt {
    color: var(--text-muted);
  }
  .next-port dd {
    margin: 0;
    font-weight: 600;
  }
  .summary-results {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1.25rem;
    margin: 0.7rem 0;
    font-size: 0.85rem;
  }
  .review-unresolved-list summary {
    cursor: pointer;
  }
  .review-missing {
    display: grid;
    gap: 0.35rem;
    margin: 0.5rem 0 0;
    padding: 0;
    list-style: none;
  }
  .review-unresolved-list .review-missing li {
    display: grid;
    grid-template-columns: 4.5rem minmax(0, 1fr);
    align-items: baseline;
    gap: 0.6rem;
    padding: 0;
    border: 0;
    background: none;
  }
  /* Each step or body a line is about, as a small button, as in the
     Summary's "Needs attention". */
  .review-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin-top: 0.4rem;
  }
  .review-pill {
    display: inline-flex;
    align-items: baseline;
    gap: 0.3rem;
    width: auto;
    min-height: 1.75rem;
    padding: 0.15rem 0.55rem;
    border-radius: var(--radius-pill);
    font-size: 0.8rem;
    line-height: 1.2;
  }
  /* A body with the steps that wait for it has a line of its own. */
  .review-body {
    display: flex;
    gap: 0.4rem;
    align-items: baseline;
    min-width: 0;
  }
  .review-body:has(.pill-waiting) {
    flex: 1 0 100%;
  }
  .review-body > .review-pill {
    flex: none;
  }
  .pill-waiting {
    flex: 1;
    overflow-wrap: anywhere;
    color: var(--text-muted);
  }
  .pill-step,
  .pill-short {
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
</style>
