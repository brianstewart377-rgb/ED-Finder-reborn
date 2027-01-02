<script lang="ts">
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import InspectPopout from '$lib/components/InspectPopout.svelte';
  import type { PlannerModel } from './model';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import EconomyBar from './EconomyBar.svelte';
  import type { GoodsTable } from './goods';
  import { midPlace, placeName } from './locations';
  import SystemSells from './SystemSells.svelte';
  import {
    ECONOMY_CHANGE_THRESHOLD,
    economyTotal,
    groupEconomyNotes,
    OWN_STRENGTH,
    type EconomyWhySelection,
  } from './economy-presentation';
  import { facilityName, stepOnBody } from './facility-names';
  import { PLAN_WORDS } from './presentation';

  type Props = {
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    bodies: PlanBodiesV1;
    evaluation: PlanEvaluationV1 | null;
    stale?: boolean;
    /** Built so far or Whole plan built, for the whole system's goods. */
    view?: 'now' | 'after_plan';
    /** Which economy each building good comes with, from the catalogue. */
    goods?: GoodsTable | null;
    systemName?: string;
    onwhy: (selection: EconomyWhySelection) => void;
  };
  let {
    model,
    facilities,
    bodies,
    evaluation,
    stale = false,
    view = 'after_plan',
    goods = null,
    systemName = '',
    onwhy,
  }: Props = $props();
  const id = $props.id();
  let explaining = $state(false);
  let howButton = $state<HTMLButtonElement>();
  const portIds = $derived(
    new Set(
      facilities
        .filter((facility) => facility.is_port)
        .map((facility) => facility.id),
    ),
  );
  const ports = $derived(
    model.sites.filter((site) => portIds.has(site.facility_id)),
  );
  const siteNames = $derived(
    Object.fromEntries(
      model.sites.map((site) => {
        const facility = facilities.find(
          (item) => item.id === site.facility_id,
        );
        return [
          site.site_id,
          site.name ||
            (facility ? facilityName(facility, facilities) : site.site_id),
        ];
      }),
    ),
  );
  const currentEvaluation = $derived(
    evaluation?.system_id64 === model.system_id64 ? evaluation : null,
  );
  /** Each port by itself, or the whole system as one shop. */
  let shown = $state<'ports' | 'system'>('ports');
  const portGoods = $derived(
    goods && ports.length && bodies.economy_facts_generation_id != null
      ? currentEvaluation?.goods?.[view]
      : undefined,
  );
  /** "Coriolis at 5 a": ports of one kind are told apart by their body. */
  function portName(siteId: string): string {
    const site = model.sites.find((one) => one.site_id === siteId);
    if (!site) return siteId;
    const body = bodies.bodies.find((item) => item.body_id === site.body_ref);
    return stepOnBody(
      site,
      facilities.find((item) => item.id === site.facility_id),
      facilities,
      body ? midPlace(placeName({ name: body.name, body }, systemName)) : null,
      'at',
    );
  }
  const grouped = $derived(
    currentEvaluation
      ? groupEconomyNotes(currentEvaluation.economies.notes)
      : null,
  );
  /** Ports of the same name often carry the same note: said once, with how many. */
  const noteLines = $derived.by(() => {
    const lines: { who: string; message: string; count: number }[] = [];
    for (const note of grouped?.listed ?? []) {
      const who = note.site_id ? siteNames[note.site_id] || note.site_id : '';
      const line = lines.find(
        (one) => one.who === who && one.message === note.message,
      );
      if (line) line.count += 1;
      else lines.push({ who, message: note.message, count: 1 });
    }
    return lines;
  });
</script>

<section
  class="plan-pane economy-bars"
  data-plan-economies
  aria-label="Port economies"
>
  {#if portGoods}
    <Switch
      label="Port economies as"
      options={[
        { value: 'ports', text: 'Each port' },
        { value: 'system', text: 'What the system sells' },
      ]}
      value={shown}
      onchange={(value) => (shown = value)}
    />
  {/if}
  {#if stale && currentEvaluation}
    <p class="muted" role="status">
      Showing the economies from before your last change. They may not match the
      plan now.
    </p>
  {/if}
  {#if bodies.economy_facts_generation_id == null}
    <p class="muted">This system's economy data is not available yet.</p>
  {:else if !currentEvaluation}
    <p class="muted">
      Economy bars show here once the plan has a port and is worked out.
    </p>
  {:else if ports.length === 0}
    <p class="muted">Add a port to see its economies.</p>
  {:else if goods && portGoods && shown === 'system'}
    <p class="muted">
      {view === 'now' ? PLAN_WORDS.now : PLAN_WORDS.afterThePlan}
    </p>
    <SystemSells ports={portGoods} table={goods} {portName} />
  {:else}
    <!-- The bars are explained once for all the ports. -->
    <p class="muted">
      Each colour is one economy. Press a colour to see why.
      <button
        type="button"
        class="how-button"
        aria-haspopup="dialog"
        aria-expanded={explaining}
        aria-controls={explaining ? `${id}-how` : undefined}
        bind:this={howButton}
        onclick={() => (explaining = !explaining)}>How to read the bars</button
      >
    </p>
    <InspectPopout
      id={`${id}-how`}
      title="How to read the bars"
      kind="guide"
      open={explaining}
      trigger={howButton}
      onclose={() => (explaining = false)}
    >
      <ul class="how">
        <li>{OWN_STRENGTH}</li>
        <li>A port's two bars use the same scale, so you can compare them.</li>
        <li>
          An underlined change is an economy that appears, disappears, or goes
          up or down by more than {ECONOMY_CHANGE_THRESHOLD} (as from 40% to 46%).
        </li>
        <li>
          Point at a colour, or move to it with the Tab key, to see where its
          strength comes from.
        </li>
      </ul>
    </InspectPopout>
    <div class="economy-ports">
      {#each ports as site (site.site_id)}
        {@const now =
          currentEvaluation.economies.now.find(
            (port) => port.site_id === site.site_id,
          )?.economies ?? []}
        {@const after =
          currentEvaluation.economies.after_plan.find(
            (port) => port.site_id === site.site_id,
          )?.economies ?? []}
        {@const scale = Math.max(1, economyTotal(now), economyTotal(after))}
        <article
          class="economy-port"
          data-economy-port={site.site_id}
          aria-labelledby={`${id}-${site.site_id}`}
        >
          <h3 id={`${id}-${site.site_id}`}>
            {siteNames[site.site_id]}
            {#if model.sites[0]?.site_id === site.site_id}<Badge
                >Primary Port</Badge
              >{/if}
          </h3>
          <div class="economy-views">
            <EconomyBar
              siteId={site.site_id}
              view="now"
              {now}
              {after}
              {scale}
              {siteNames}
              {onwhy}
            />
            <EconomyBar
              siteId={site.site_id}
              view="after_plan"
              {now}
              {after}
              {scale}
              {siteNames}
              {onwhy}
            />
          </div>
        </article>
      {/each}
    </div>
  {/if}
  {#if grouped && noteLines.length > 0 && !(portGoods && shown === 'system')}
    <details class="economy-notes-box" data-economy-notes>
      <summary>
        Notes on how these figures are worked out ({grouped.listed.length})
      </summary>
      <ul class="economy-notes" aria-label="Economy notes">
        {#each noteLines as line (`${line.who}|${line.message}`)}
          <li>
            {#if line.who}<strong>{`${line.who}: `}</strong>{/if}{line.message}
            {#if line.count > 1}<span class="muted">({line.count} sites)</span
              >{/if}
          </li>
        {/each}
      </ul>
    </details>
  {/if}
  <!-- Last: what is not known is no help in reading the bars. -->
  {#if currentEvaluation && grouped}
    {#if grouped.unknown.length > 0}
      <details class="economy-unknowns" data-economy-unknowns>
        <summary>
          Some facts about this system's bodies are not known ({grouped.unknownTotal}
          {grouped.unknownTotal === 1 ? 'note' : 'notes'})
        </summary>
        <p class="muted">The figures are worked out without them.</p>
        <ul aria-label="Facts not known">
          {#each grouped.unknown as line (line.message)}
            <li>
              {line.message}
              {#if line.count > 1}<span class="muted"
                  >({line.count} bodies)</span
                >{/if}
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  {/if}
</section>

<style>
  h3 {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin: 0 0 0.5rem;
    font-size: 1.05rem;
  }
  .muted {
    color: var(--text-muted, var(--muted));
    font-size: 0.8rem;
    line-height: 1.5;
  }
  .how-button {
    min-height: 24px;
    padding: 0.1rem 0.5rem;
    font-size: inherit;
  }
  .how {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding-left: 1.1rem;
  }
  .economy-ports {
    display: grid;
    margin-top: 0.75rem;
    gap: 0.75rem;
  }
  .economy-port {
    min-width: 0;
    padding: 0.7rem 0.8rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  .economy-views {
    display: grid;
    gap: 1rem;
  }
  .economy-notes {
    padding-left: 1.25rem;
    font-size: 0.85rem;
    line-height: 1.6;
  }
  .economy-unknowns,
  .economy-notes-box {
    margin: 0.5rem 0;
    font-size: 0.85rem;
    line-height: 1.6;
  }
  .economy-notes-box {
    margin-top: 1rem;
    padding-top: 0.75rem;
    border-top: 1px solid var(--line);
  }
  .economy-unknowns summary,
  .economy-notes-box summary {
    cursor: pointer;
  }
  .economy-unknowns ul {
    padding-left: 1.25rem;
  }
</style>
